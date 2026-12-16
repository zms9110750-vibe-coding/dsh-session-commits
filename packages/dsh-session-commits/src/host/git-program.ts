/**
 * Git executable selection.
 *
 * Each resolution tries the usable `git` on PATH first, then the configured
 * path. A candidate counts only after it actually runs and reports a Git
 * version; probing never relies on path existence alone.
 * @module dsh-session-commits/host/git-program
 */

import { tmpdir } from 'node:os'
import type { GitExecutor } from './git-executor'

/** A verified Git executable. */
export interface GitProgram {
  /** Executable path or command name passed as argv[0]. */
  readonly executable: string
  /** Which source supplied it. */
  readonly source: 'path' | 'configured'
}

/** Optional context for a Git probe. */
export interface GitProbeOptions {
  /** Safe working directory for the probe; defaults to the OS temp directory. */
  readonly cwd?: string
  /** Cancellation signal. */
  readonly signal?: AbortSignal
}

/**
 * Run `--version` against a candidate and require Git's own version banner.
 * @param executor - command runner.
 * @param executable - candidate executable.
 * @param options - probe cwd and cancellation.
 * @returns whether the candidate is a usable Git program.
 */
export async function probeGitProgram(
  executor: GitExecutor,
  executable: string,
  options: GitProbeOptions = {},
): Promise<boolean> {
  if (executable.length === 0) return false
  try {
    const result = await executor.run(executable, ['--version'], {
      cwd: options.cwd ?? tmpdir(),
      signal: options.signal,
      maxOutputBytes: 64 * 1024,
    })
    return result.code === 0 && /^git version(?:\s|$)/i.test(result.stdout.trimStart())
  } catch {
    return false
  }
}

/**
 * Resolve the Git program fresh on each call: PATH first, then the configured
 * path when the environment has no usable Git.
 */
export class GitResolver {
  private readonly probeCwd: string

  /**
   * @param executor - command runner.
   * @param configuredPath - live reader of the configured `gitPath`.
   * @param probeCwd - safe existing directory for `--version` probes.
   */
  constructor(
    private readonly executor: GitExecutor,
    private readonly configuredPath: () => string,
    probeCwd = tmpdir(),
  ) {
    this.probeCwd = probeCwd
  }

  /**
   * Select the first candidate that passes the Git probe.
   * @param signal - optional cancellation signal.
   * @returns the verified program, or undefined when neither source works.
   */
  async resolve(signal?: AbortSignal): Promise<GitProgram | undefined> {
    let fromPath: string | undefined
    try {
      fromPath = await this.executor.resolvePathGit(signal)
    } catch {
      fromPath = undefined
    }
    if (fromPath !== undefined && await probeGitProgram(this.executor, fromPath, { cwd: this.probeCwd, signal })) {
      return { executable: fromPath, source: 'path' }
    }

    let configured = ''
    try {
      configured = this.configuredPath()
    } catch {
      configured = ''
    }
    if (configured.length > 0 && await probeGitProgram(this.executor, configured, { cwd: this.probeCwd, signal })) {
      return { executable: configured, source: 'configured' }
    }
    return undefined
  }
}
