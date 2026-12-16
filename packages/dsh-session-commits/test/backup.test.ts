import { afterEach, describe, expect, it } from 'vitest'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { backupRepository, type BackupOutcome } from '../src/host/backup'
import {
  TestGitExecutor,
  commitAll,
  gitLine,
  gitOk,
  gitOnPath,
  gitRaw,
  initRepo,
  makeTempDir,
  writeRepoFile,
} from './helpers/git-support'

const executor = new TestGitExecutor()
const program = { executable: gitOnPath(), source: 'path' as const }
const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.map(directory => rm(directory, { recursive: true, force: true })))
  directories.length = 0
})

async function tempDir(): Promise<string> {
  const directory = await makeTempDir('dsh-session-commits-backup-')
  directories.push(directory)
  return directory
}

const config = {
  authorName: 'Snapshot Author',
  authorEmail: 'snapshot@example.com',
  commitMessage: 'backup {sessionId} turn {turn} branch {branch} {unknown}',
}

interface UserState {
  readonly head: string
  readonly branch: string
  readonly index: Buffer
  readonly status: string
}

async function userState(repo: string): Promise<UserState> {
  // Refresh status before reading the index bytes: the test helper's own status
  // call may update stat data and must not be mistaken for the feature's write.
  const status = (await gitOk(executor, repo, ['status', '--porcelain=v1'])).stdout
  return {
    status,
    head: await gitLine(executor, repo, ['rev-parse', 'HEAD']),
    branch: await gitLine(executor, repo, ['symbolic-ref', '--short', 'HEAD']),
    index: await readFile(join(repo, '.git', 'index')),
  }
}

function expectSameUserState(before: UserState, after: UserState): void {
  expect(after.head).toBe(before.head)
  expect(after.branch).toBe(before.branch)
  expect(after.status).toBe(before.status)
  expect(after.index.equals(before.index)).toBe(true)
}

function committed(outcome: BackupOutcome): Extract<BackupOutcome, { status: 'committed' }> {
  expect(outcome.status).toBe('committed')
  if (outcome.status !== 'committed') throw new Error('backup did not commit')
  return outcome
}

async function parents(repo: string, commit: string): Promise<string[]> {
  const line = await gitLine(executor, repo, ['rev-list', '--parents', '-n', '1', commit])
  return line.split(/\s+/).filter(part => part.length > 0)
}

async function refsHeads(repo: string): Promise<string[]> {
  const output = (await gitOk(executor, repo, [
    'for-each-ref', '--format=%(refname)', 'refs/heads',
  ])).stdout.trim()
  return output.length === 0 ? [] : output.split(/\r?\n/)
}

describe('backupRepository', () => {
  it('commits the first backup as a root and never changes user HEAD, index, or worktree', async () => {
    const repo = await tempDir()
    await initRepo(executor, repo)
    await writeRepoFile(repo, 'tracked.txt', 'base')
    await writeRepoFile(repo, 'old.txt', 'old file')
    const initialHead = await commitAll(executor, repo, 'base')

    // User index and worktree differ deliberately.
    await writeRepoFile(repo, 'tracked.txt', 'staged content')
    await gitOk(executor, repo, ['add', '--', 'tracked.txt'])
    await writeRepoFile(repo, 'tracked.txt', 'worktree content')
    await writeRepoFile(repo, 'new.txt', 'new content')
    await writeRepoFile(repo, '.gitignore', 'ignored.txt\n')
    await writeRepoFile(repo, 'ignored.txt', 'must not enter the snapshot')

    const before = await userState(repo)
    const beforeRefs = await refsHeads(repo)
    const outcome = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-first',
      turn: 1,
      config,
    }))

    expect(outcome.previousCommit).toBeUndefined()
    expect(outcome.baseCommit).toBe(initialHead)
    const ref = 'refs/heads/sess-first'
    expect(await gitLine(executor, repo, ['rev-parse', ref])).toBe(outcome.commit)
    expect(await parents(repo, outcome.commit)).toEqual([outcome.commit])
    expect(await gitLine(executor, repo, ['show', '-s', '--format=%s', ref]))
      .toBe('backup sess-first turn 1 branch main {unknown}')
    expect(await gitLine(executor, repo, ['show', '-s', '--format=%an <%ae>|%cn <%ce>', ref]))
      .toBe('Snapshot Author <snapshot@example.com>|Snapshot Author <snapshot@example.com>')

    expect((await gitOk(executor, repo, ['show', `${ref}:tracked.txt`])).stdout).toBe('worktree content')
    expect((await gitOk(executor, repo, ['show', `${ref}:new.txt`])).stdout).toBe('new content')
    expect((await gitOk(executor, repo, ['show', `${ref}:.gitignore`])).stdout).toContain('ignored.txt')
    expect((await gitRaw(executor, repo, ['show', `${ref}:ignored.txt`])).code).not.toBe(0)
    expect((await gitOk(executor, repo, ['ls-tree', '-r', '--name-only', ref])).stdout)
      .toContain('new.txt')

    expect((await gitOk(executor, repo, ['show', ':tracked.txt'])).stdout).toBe('staged content')
    expect(await refsHeads(repo)).toEqual([...beforeRefs, ref].sort())
    expectSameUserState(before, await userState(repo))
    expect(await readFile(join(repo, 'tracked.txt'), 'utf8')).toBe('worktree content')
    expect(await readFile(join(repo, 'new.txt'), 'utf8')).toBe('new content')
  })

  it('commits the first backup even when the worktree is clean', async () => {
    const repo = await tempDir()
    await initRepo(executor, repo)
    await writeRepoFile(repo, 'clean.txt', 'same')
    await commitAll(executor, repo, 'base')
    const headTree = await gitLine(executor, repo, ['rev-parse', 'HEAD^{tree}'])

    const outcome = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-clean-first',
      turn: 1,
      config,
    }))

    expect(outcome.previousCommit).toBeUndefined()
    expect(await parents(repo, outcome.commit)).toEqual([outcome.commit])
    expect(await gitLine(executor, repo, ['rev-parse', `${outcome.commit}^{tree}`])).toBe(headTree)
  })

  it('skips an unchanged second backup, then commits untracked, modified, and deleted files', async () => {
    const repo = await tempDir()
    await initRepo(executor, repo)
    await writeRepoFile(repo, 'tracked.txt', 'base')
    await writeRepoFile(repo, 'old.txt', 'old file')
    await commitAll(executor, repo, 'base')

    const first = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-chain',
      turn: 1,
      config,
    }))
    const ref = 'refs/heads/sess-chain'

    const unchanged = await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-chain',
      turn: 2,
      config,
    })
    expect(unchanged).toEqual({ status: 'unchanged' })
    expect(await gitLine(executor, repo, ['rev-parse', ref])).toBe(first.commit)

    await writeRepoFile(repo, 'new-only.txt', 'only untracked')
    const beforeUntracked = await userState(repo)
    const second = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-chain',
      turn: 2,
      config,
    }))
    expect(second.previousCommit).toBe(first.commit)
    expect(await parents(repo, second.commit)).toEqual([second.commit, first.commit])
    expect((await gitOk(executor, repo, ['show', `${ref}:new-only.txt`])).stdout).toBe('only untracked')
    expectSameUserState(beforeUntracked, await userState(repo))

    await writeRepoFile(repo, 'tracked.txt', 'modified')
    await rm(join(repo, 'old.txt'))
    const third = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: '.', full: true },
      sessionId: 'sess-chain',
      turn: 3,
      config,
    }))
    expect(third.previousCommit).toBe(second.commit)
    expect(await gitLine(executor, repo, ['show', `${ref}:tracked.txt`])).toBe('modified')
    expect((await gitRaw(executor, repo, ['show', `${ref}:old.txt`])).code).not.toBe(0)
    expect(await gitLine(executor, repo, ['show', `${first.commit}:old.txt`])).toBe('old file')
  })

  it('uses the current branch tree as the base for a subtree snapshot', async () => {
    const repo = await tempDir()
    await initRepo(executor, repo)
    await writeRepoFile(repo, 'sub/inside.txt', 'inside-1')
    await writeRepoFile(repo, 'outside.txt', 'outside-1')
    await commitAll(executor, repo, 'base')

    await writeRepoFile(repo, 'sub/inside.txt', 'inside-2')
    const first = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: 'sub', full: false },
      sessionId: 'sess-sub',
      turn: 1,
      config,
    }))
    const ref = 'refs/heads/sess-sub'
    expect(await gitLine(executor, repo, ['show', `${ref}:outside.txt`])).toBe('outside-1')
    expect(await gitLine(executor, repo, ['show', `${ref}:sub/inside.txt`])).toBe('inside-2')

    // The branch moves outside the workspace scope; sub itself is unchanged.
    await writeRepoFile(repo, 'outside.txt', 'outside-2')
    await gitOk(executor, repo, ['add', '--', 'outside.txt'])
    await gitOk(executor, repo, ['commit', '-q', '-m', 'outside only'])

    const unchanged = await backupRepository({
      executor,
      program,
      target: { root: repo, scope: 'sub', full: false },
      sessionId: 'sess-sub',
      turn: 2,
      config,
    })
    expect(unchanged).toEqual({ status: 'unchanged' })

    await writeRepoFile(repo, 'sub/inside.txt', 'inside-3')
    const second = committed(await backupRepository({
      executor,
      program,
      target: { root: repo, scope: 'sub', full: false },
      sessionId: 'sess-sub',
      turn: 3,
      config,
    }))
    expect(second.previousCommit).toBe(first.commit)
    expect(await parents(repo, second.commit)).toEqual([second.commit, first.commit])
    expect(await gitLine(executor, repo, ['show', `${ref}:outside.txt`])).toBe('outside-2')
    expect(await gitLine(executor, repo, ['show', `${ref}:sub/inside.txt`])).toBe('inside-3')
    expect(await gitLine(executor, repo, ['show', `${first.commit}:outside.txt`])).toBe('outside-1')
  })
})
