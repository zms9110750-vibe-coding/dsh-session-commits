/**
 * Failure-message helpers shared by the Host git operations.
 * @module dsh-session-commits/host/errors
 */

/** Minimal command outcome needed to explain a failed Git invocation. */
export interface GitFailureOutcome {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * Render an arbitrary thrown value for a debug log or a model notice.
 * @param error - thrown value.
 * @returns a single readable string.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error)
}

/**
 * Keep a failure detail short and on one line.
 * @param detail - raw stderr or reason.
 * @param maxLength - maximum retained characters.
 * @returns the normalized detail.
 */
export function compactDetail(detail: string, maxLength = 600): string {
  const compact = detail.replace(/\s+/g, ' ').trim()
  return compact.length > maxLength ? `${compact.slice(0, maxLength)}...` : compact
}

/**
 * Describe one failed Git command without exposing environment values.
 * @param action - short Chinese description of what the command was doing.
 * @param outcome - exit code and captured output.
 * @returns a reason suitable for a model-facing failure notice.
 */
export function describeGitFailure(action: string, outcome: GitFailureOutcome): string {
  const detail = compactDetail(outcome.stderr || outcome.stdout)
  const cause = outcome.code < 0 ? 'Git 程序无法启动' : `退出码 ${outcome.code}`
  return `Git ${action}失败（${cause}）${detail.length > 0 ? `：${detail}` : ''}`
}
