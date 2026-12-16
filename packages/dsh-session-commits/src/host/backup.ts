/**
 * Per-repository orphan backup commits.
 *
 * The user's HEAD, current branch, index, and working tree are never modified.
 * Change checks and snapshot creation use temporary indexes outside the
 * repository. The snapshot tree takes its base from the current branch at
 * commit time, then overlays the workspace range; the backup branch is a
 * separate parent chain rooted at its own first commit.
 * @module dsh-session-commits/host/backup
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RuntimeCommitConfig } from './config-validation'
import { expandCommitMessage } from './config-validation'
import type { RepositoryTarget } from './discovery'
import { describeGitFailure } from './errors'
import type { GitCommandOptions, GitCommandResult, GitExecutor } from './git-executor'
import { gitEnv } from './git-executor'
import type { GitProgram } from './git-program'

/** Threshold at which a successful backup also gets a size notice. */
export const VOLUME_LIMIT_BYTES = 5 * 1024 * 1024

/** Output cap for tree diffs and object-size listings. */
const MAX_TREE_OUTPUT_BYTES = 32 * 1024 * 1024

/** Outcome of one repository backup. */
export type BackupOutcome =
  | {
    readonly status: 'committed'
    /** New backup commit. */
    readonly commit: string
    /** Commit whose tree was the current-branch base. */
    readonly baseCommit: string
    /** Previous backup commit, omitted for the first commit on the branch. */
    readonly previousCommit?: string
  }
  | { readonly status: 'unchanged' }

/** Inputs for one repository backup. */
export interface BackupRepositoryOptions {
  readonly executor: GitExecutor
  readonly program: GitProgram
  readonly target: RepositoryTarget
  /** Session id, also used verbatim as the backup branch name. */
  readonly sessionId: string
  /** Turn number used by the message template. */
  readonly turn: number
  /** Resolved identity and message template. */
  readonly config: RuntimeCommitConfig
  readonly signal?: AbortSignal
}

/**
 * Whether a measured increment is over the configured limit.
 * @param bytes - measured added-object bytes.
 * @param limit - threshold; equality does not notify.
 * @returns true only when the increment is strictly greater than the limit.
 */
export function exceedsVolumeLimit(bytes: number, limit: number = VOLUME_LIMIT_BYTES): boolean {
  return bytes > limit
}

/** Run one required command and throw a readable failure on a non-zero exit. */
async function runRequired(
  executor: GitExecutor,
  program: GitProgram,
  action: string,
  args: readonly string[],
  options: GitCommandOptions,
): Promise<GitCommandResult> {
  const result = await executor.run(program.executable, args, options)
  if (result.code !== 0) throw new Error(describeGitFailure(action, result))
  return result
}

/** Remove only Git's line terminator from a ref or hash. */
function trimRefOutput(text: string): string {
  return text.replace(/[\r\n]+$/, '')
}

/**
 * Read the current tip of the session's backup branch.
 * @returns the commit, or undefined when the branch does not exist yet.
 */
async function readPreviousBackup(
  executor: GitExecutor,
  program: GitProgram,
  cwd: string,
  ref: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const result = await executor.run(program.executable, ['rev-parse', '--verify', '--quiet', ref], {
    cwd,
    env: gitEnv(),
    signal,
  })
  if (result.code === 0) {
    const commit = result.stdout.trim()
    if (commit.length === 0) throw new Error(describeGitFailure('读取备份分支', result))
    return commit
  }
  if (result.code === 1) return undefined
  throw new Error(describeGitFailure('读取备份分支', result))
}

/**
 * Perform one read-only change check against a previous backup commit.
 * @returns true when the workspace range differs from the previous tree.
 */
async function hasWorkspaceChanges(
  executor: GitExecutor,
  program: GitProgram,
  cwd: string,
  scope: string,
  previousCommit: string,
  indexFile: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const env = gitEnv({ GIT_INDEX_FILE: indexFile })
  await runRequired(executor, program, '读取上一备份树', ['read-tree', previousCommit], { cwd, env, signal })

  // read-tree writes no stat data. Refresh the temporary index first so
  // diff-files compares content instead of treating every entry as touched;
  // exit code 1 from refresh merely means some entries still need update.
  const refresh = await executor.run(program.executable, ['update-index', '--refresh'], { cwd, env, signal })
  if (refresh.code !== 0 && refresh.code !== 1) {
    throw new Error(describeGitFailure('刷新临时索引', refresh))
  }

  const diff = await executor.run(program.executable, ['diff-files', '--quiet', '--', scope], {
    cwd,
    env,
    signal,
  })
  if (diff.code === 1) return true
  if (diff.code !== 0) throw new Error(describeGitFailure('检查已跟踪文件变化', diff))

  const untracked = await runRequired(
    executor,
    program,
    '检查未跟踪文件变化',
    ['ls-files', '--others', '--exclude-standard', '--', scope],
    { cwd, env, signal },
  )
  return untracked.stdout.length > 0
}

/**
 * Build and commit one snapshot for one repository.
 * @param options - repository range, session/turn identity, and resolved config.
 * @returns the new commit or a no-change result.
 */
export async function backupRepository(options: BackupRepositoryOptions): Promise<BackupOutcome> {
  const { executor, program, target, sessionId, turn, config, signal } = options
  const cwd = target.root
  const ref = `refs/heads/${sessionId}`
  const previousCommit = await readPreviousBackup(executor, program, cwd, ref, signal)

  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'dsh-session-commits-'))
  try {
    if (previousCommit !== undefined) {
      const changed = await hasWorkspaceChanges(
        executor,
        program,
        cwd,
        target.scope,
        previousCommit,
        join(temporaryDirectory, 'check-index'),
        signal,
      )
      if (!changed) return { status: 'unchanged' }
    }

    const head = await runRequired(
      executor,
      program,
      '读取当前分支最新提交',
      ['rev-parse', '--verify', 'HEAD^{commit}'],
      { cwd, env: gitEnv(), signal },
    )
    const baseCommit = head.stdout.trim()
    if (baseCommit.length === 0) throw new Error(describeGitFailure('读取当前分支最新提交', head))

    const branchResult = await executor.run(program.executable, ['symbolic-ref', '--short', 'HEAD'], {
      cwd,
      env: gitEnv(),
      signal,
    })
    const branch = branchResult.code === 0 ? trimRefOutput(branchResult.stdout) : ''

    const commitIndex = join(temporaryDirectory, 'commit-index')
    const indexEnv = gitEnv({ GIT_INDEX_FILE: commitIndex })
    await runRequired(executor, program, '读取当前分支树', ['read-tree', baseCommit], {
      cwd,
      env: indexEnv,
      signal,
    })
    await runRequired(executor, program, '叠加快照范围', ['add', '-A', '--', target.scope], {
      cwd,
      env: indexEnv,
      signal,
    })
    const treeResult = await runRequired(executor, program, '写入快照树', ['write-tree'], {
      cwd,
      env: indexEnv,
      signal,
    })
    const tree = treeResult.stdout.trim()
    if (tree.length === 0) throw new Error(describeGitFailure('写入快照树', treeResult))

    const message = expandCommitMessage(config.commitMessage, { sessionId, turn, branch })
    const identityEnv = gitEnv({
      GIT_AUTHOR_NAME: config.authorName,
      GIT_AUTHOR_EMAIL: config.authorEmail,
      GIT_COMMITTER_NAME: config.authorName,
      GIT_COMMITTER_EMAIL: config.authorEmail,
    })
    const commitArgs = ['commit-tree', tree]
    if (previousCommit !== undefined) commitArgs.push('-p', previousCommit)
    commitArgs.push('-m', message)
    const commitResult = await runRequired(executor, program, '生成备份提交', commitArgs, {
      cwd,
      env: identityEnv,
      signal,
    })
    const commit = commitResult.stdout.trim()
    if (commit.length === 0) throw new Error(describeGitFailure('生成备份提交', commitResult))

    const updateArgs = ['update-ref', ref, commit]
    if (previousCommit !== undefined) updateArgs.push(previousCommit)
    await runRequired(executor, program, '更新备份分支', updateArgs, {
      cwd,
      env: gitEnv(),
      signal,
    })

    return {
      status: 'committed',
      commit,
      baseCommit,
      ...(previousCommit === undefined ? {} : { previousCommit }),
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
}

/**
 * Parse the raw NUL-delimited diff-tree output and collect new object ids whose
 * content differs from the corresponding old entry.
 * @param raw - stdout of `git diff-tree -r -M -z --raw`.
 * @returns unique new object ids, excluding deletions and unchanged/blobs.
 */
export function addedObjectIdsFromDiff(raw: string): string[] {
  const tokens = raw.split('\u0000')
  const ids = new Set<string>()
  let index = 0
  while (index < tokens.length) {
    const header = tokens[index]
    if (header === undefined || header.length === 0) {
      index += 1
      continue
    }
    const match = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) ([A-Z]\d*)$/.exec(header)
    if (match === null) throw new Error('无法解析 git diff-tree 的原始输出')
    const oldOid = match[3]
    const newOid = match[4]
    const status = match[5]
    if (oldOid === undefined || newOid === undefined || status === undefined) {
      throw new Error('无法解析 git diff-tree 的原始输出')
    }
    const pathCount = status[0] === 'R' || status[0] === 'C' ? 2 : 1
    if (index + pathCount >= tokens.length) throw new Error('git diff-tree 输出缺少路径')
    if (status[0] !== 'D' && !/^0+$/.test(newOid) && newOid !== oldOid) ids.add(newOid)
    index += 1 + pathCount
  }
  return [...ids]
}

/**
 * Measure on-disk size of new Git blob objects introduced by one backup commit
 * relative to its base commit. Object ids are deduplicated and only blobs count.
 * @param options - executor, program, repository, base and new commit, signal.
 * @returns total bytes of new blob objects.
 */
export async function measureIncrementBytes(options: {
  readonly executor: GitExecutor
  readonly program: GitProgram
  readonly repositoryRoot: string
  readonly baseCommit: string
  readonly newCommit: string
  readonly signal?: AbortSignal
}): Promise<number> {
  const { executor, program, repositoryRoot, baseCommit, newCommit, signal } = options
  const diff = await runRequired(
    executor,
    program,
    '计算备份增量',
    ['diff-tree', '-r', '-M', '-z', '--raw', '--no-commit-id', baseCommit, newCommit],
    {
      cwd: repositoryRoot,
      env: gitEnv(),
      signal,
      maxOutputBytes: MAX_TREE_OUTPUT_BYTES,
    },
  )
  if (diff.stdoutTruncated) throw new Error('git diff-tree 输出被截断，无法可靠计算备份增量')

  const ids = addedObjectIdsFromDiff(diff.stdout)
  if (ids.length === 0) return 0

  const sizes = await runRequired(
    executor,
    program,
    '读取新增对象大小',
    ['cat-file', '--batch-check=%(objecttype) %(objectname) %(objectsize:disk)'],
    {
      cwd: repositoryRoot,
      env: gitEnv(),
      input: `${ids.join('\n')}\n`,
      signal,
      maxOutputBytes: MAX_TREE_OUTPUT_BYTES,
    },
  )
  if (sizes.stdoutTruncated) throw new Error('git cat-file 输出被截断，无法可靠计算备份增量')

  let total = 0
  for (const line of sizes.stdout.split(/\r?\n/)) {
    if (line.length === 0) continue
    const [type, , sizeText] = line.split(' ')
    if (type !== 'blob') continue
    const size = Number(sizeText)
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('无法解析 Git 对象大小')
    total += size
  }
  return total
}
