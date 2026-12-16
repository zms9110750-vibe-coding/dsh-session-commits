/**
 * The narrow host-side Git command boundary.
 *
 * Production uses the installed `ctx.subprocess` service; tests substitute a
 * real-Git executor. Commands are always argv arrays, never shell strings.
 * @module dsh-session-commits/host/git-executor
 */

import type { SubprocessHandle, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { errorMessage } from './errors'

/** Default cap for captured stdout from one Git command. */
const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/** Cap for captured stderr from one Git command. */
const MAX_STDERR_BYTES = 1024 * 1024

/** Grace period requested from the subprocess provider. */
const PROCESS_GRACE_MS = 5000

/**
 * Environment tombstones that stop an ambient Git directory or index from
 * redirecting the repository selected by the operation's cwd.
 */
export const GIT_ENV_CLEANUP: Readonly<Record<string, undefined>> = {
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
}

/**
 * Build an explicit child environment starting from the repository isolation
 * tombstones.
 * @param extra - operation-specific overrides.
 * @returns the merged environment.
 */
export function gitEnv(
  extra: Readonly<Record<string, string | undefined>> = {},
): Readonly<Record<string, string | undefined>> {
  return { ...GIT_ENV_CLEANUP, ...extra }
}

/** Options for one direct Git invocation. */
export interface GitCommandOptions {
  /** Working directory for Git; for Git commands this is the repository root. */
  readonly cwd: string
  /** Explicit environment overrides; `undefined` removes an ambient entry. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Data written to stdin, when the command reads it. */
  readonly input?: string
  /** Cancellation signal for the managed process. */
  readonly signal?: AbortSignal
  /** Maximum captured stdout bytes. */
  readonly maxOutputBytes?: number
}

/** Outcome of one direct Git invocation. */
export interface GitCommandResult {
  /** Process exit code, or a negative value when Git could not be started. */
  readonly code: number
  /** Captured stdout text. */
  readonly stdout: string
  /** Captured stderr text. */
  readonly stderr: string
  /** Whether stdout exceeded the capture cap and lost its head. */
  readonly stdoutTruncated: boolean
  /** Whether stderr exceeded the capture cap and lost its head. */
  readonly stderrTruncated: boolean
}

/** Git invocation boundary used by the feature code. */
export interface GitExecutor {
  /**
   * Resolve `git` from the process environment's PATH.
   * @param signal - optional cancellation signal.
   * @returns the resolved executable, or undefined when not found.
   */
  resolvePathGit(signal?: AbortSignal): Promise<string | undefined>
  /**
   * Run one executable with argv directly.
   * @param program - executable path or command name.
   * @param args - arguments, never shell-interpreted.
   * @param options - cwd, environment, stdin, cap, and cancellation.
   * @returns the completed command outcome.
   */
  run(program: string, args: readonly string[], options: GitCommandOptions): Promise<GitCommandResult>
}

/**
 * Adapt the installed subprocess service to the Git executor used by this
 * plugin. The provider owns process lifetime and output collection.
 * @param service - mounted `ctx.subprocess` service.
 * @returns a Git executor backed by that service.
 */
export function createSubprocessGitExecutor(service: SubprocessRuntime): GitExecutor {
  return {
    async resolvePathGit(signal) {
      try {
        const executable = await service.resolveExecutable('git', undefined, signal)
        return executable.length === 0 ? undefined : executable
      } catch {
        return undefined
      }
    },

    async run(program, args, options) {
      const maxBytes = Math.max(1, Math.floor(options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES))
      let handle: SubprocessHandle
      try {
        handle = service.spawn({
          argv: [program, ...args],
          cwd: options.cwd,
          stdio: {
            stdin: options.input === undefined ? 'ignore' : { data: options.input },
            stdout: { maxBytes },
            stderr: { maxBytes: Math.min(maxBytes, MAX_STDERR_BYTES) },
          },
          graceMs: PROCESS_GRACE_MS,
          signal: options.signal,
          env: options.env as NodeJS.ProcessEnv | undefined,
        })
      } catch (error) {
        return {
          code: -1,
          stdout: '',
          stderr: errorMessage(error),
          stdoutTruncated: false,
          stderrTruncated: false,
        }
      }

      try {
        const outcome = await handle.done
        const stdout = handle.collected.stdout?.readFrom(0)
        const stderr = handle.collected.stderr?.readFrom(0)
        return {
          code: outcome.exitCode ?? -1,
          stdout: stdout?.text ?? '',
          stderr: stderr?.text ?? '',
          stdoutTruncated: stdout?.lossy ?? false,
          stderrTruncated: stderr?.lossy ?? false,
        }
      } catch (error) {
        try { handle.terminate() } catch { /* already gone */ }
        return {
          code: -1,
          stdout: '',
          stderr: errorMessage(error),
          stdoutTruncated: false,
          stderrTruncated: false,
        }
      }
    },
  }
}
