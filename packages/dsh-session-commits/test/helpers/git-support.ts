import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import type { GitCommandOptions, GitCommandResult, GitExecutor } from '../../src/host/git-executor'

let cachedGit: string | undefined

/** Locate Git on the test process's PATH without a shell. */
export function gitOnPath(): string {
  if (cachedGit !== undefined) return cachedGit
  const pathValue = process.env.PATH ?? process.env.Path ?? ''
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
    : ['']
  for (const rawDirectory of pathValue.split(delimiter)) {
    const directory = rawDirectory.replace(/^"|"$/g, '').trim()
    if (directory.length === 0) continue
    for (const extension of extensions) {
      const candidate = join(directory, `git${extension}`)
      if (existsSync(candidate)) {
        cachedGit = candidate
        return candidate
      }
    }
  }
  // Let the OS resolve the bare command; a missing Git will fail the probe.
  cachedGit = 'git'
  return cachedGit
}

function childEnvironment(overrides?: Readonly<Record<string, string | undefined>>): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env }
  if (overrides !== undefined) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete environment[key]
      else environment[key] = value
    }
  }
  return environment
}

/** Real Node child-process executor used by tests; no shell is involved. */
export class TestGitExecutor implements GitExecutor {
  constructor(private readonly options: { readonly pathGit?: string | null } = {}) {}

  async resolvePathGit(): Promise<string | undefined> {
    if (this.options.pathGit === null) return undefined
    return this.options.pathGit ?? gitOnPath()
  }

  async run(
    program: string,
    args: readonly string[],
    options: GitCommandOptions,
  ): Promise<GitCommandResult> {
    return await new Promise<GitCommandResult>((resolve) => {
      let settled = false
      const finish = (result: GitCommandResult): void => {
        if (settled) return
        settled = true
        resolve(result)
      }

      let child
      try {
        child = spawn(program, [...args], {
          cwd: options.cwd,
          env: childEnvironment(options.env),
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          signal: options.signal,
        })
      } catch (error) {
        finish({
          code: -1,
          stdout: '',
          stderr: String(error),
          stdoutTruncated: false,
          stderrTruncated: false,
        })
        return
      }

      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => { stdout += chunk })
      child.stderr.on('data', (chunk: string) => { stderr += chunk })
      child.on('error', (error) => {
        finish({
          code: -1,
          stdout,
          stderr: stderr.length > 0 ? `${stderr} ${String(error)}` : String(error),
          stdoutTruncated: false,
          stderrTruncated: false,
        })
      })
      child.on('close', (code) => {
        finish({
          code: code ?? -1,
          stdout,
          stderr,
          stdoutTruncated: false,
          stderrTruncated: false,
        })
      })

      if (options.input === undefined) child.stdin.end()
      else child.stdin.end(options.input)
    })
  }
}

/** Create a unique temporary directory. */
export async function makeTempDir(prefix = 'dsh-session-commits-test-'): Promise<string> {
  return await mkdtemp(join(tmpdir(), prefix))
}

/** Run one Git command directly, asserting success. */
export async function gitOk(
  executor: GitExecutor,
  cwd: string,
  args: readonly string[],
  options: Omit<GitCommandOptions, 'cwd' | 'env'> & { env?: Record<string, string | undefined> } = {},
): Promise<GitCommandResult> {
  const result = await executor.run(gitOnPath(), args, {
    cwd,
    ...(options.input === undefined ? {} : { input: options.input }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
  })
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${result.code}): ${result.stderr || result.stdout}`)
  }
  return result
}

/** Run one Git command and return its raw result without asserting exit code. */
export async function gitRaw(
  executor: GitExecutor,
  cwd: string,
  args: readonly string[],
  options: { readonly env?: Record<string, string | undefined>; readonly input?: string } = {},
): Promise<GitCommandResult> {
  return await executor.run(gitOnPath(), args, {
    cwd,
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.input === undefined ? {} : { input: options.input }),
  })
}

/** Initialize a repository with local test identity and signing disabled. */
export async function initRepo(executor: GitExecutor, directory: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  await gitOk(executor, directory, ['init', '-b', 'main', '-q', '.'])
  await gitOk(executor, directory, ['config', 'user.name', 'Test User'])
  await gitOk(executor, directory, ['config', 'user.email', 'test@example.com'])
  await gitOk(executor, directory, ['config', 'commit.gpgsign', 'false'])
}

/** Write a repository-relative file, creating parent directories. */
export async function writeRepoFile(directory: string, relativePath: string, content: string | Buffer): Promise<void> {
  const target = join(directory, relativePath)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, content)
}

/** Stage all changes and create a commit, returning its hash. */
export async function commitAll(executor: GitExecutor, directory: string, message: string): Promise<string> {
  await gitOk(executor, directory, ['add', '-A'])
  await gitOk(executor, directory, ['commit', '-q', '-m', message])
  return (await gitOk(executor, directory, ['rev-parse', 'HEAD'])).stdout.trim()
}

/** Read a trimmed single-line Git output. */
export async function gitLine(executor: GitExecutor, cwd: string, args: readonly string[]): Promise<string> {
  return (await gitOk(executor, cwd, args)).stdout.trim()
}
