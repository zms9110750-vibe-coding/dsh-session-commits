/**
 * Configuration validation and runtime fallback.
 *
 * Git itself decides whether an author name, author email, or Git executable
 * is usable. No email or name pattern is implemented here. When Git is not
 * available, identity strings are accepted without fabricating a rule.
 * @module dsh-session-commits/host/config-validation
 */

import { tmpdir } from 'node:os'
import type { ConfigFieldKey, ConfigValidationResult, TemplateVariable } from '../shared/config'
import { CONFIG_FIELD_KEYS, PLACEHOLDERS, TEMPLATE_VARIABLES } from '../shared/config'
import type { GitExecutor } from './git-executor'
import { gitEnv } from './git-executor'
import type { GitProgram } from './git-program'
import { probeGitProgram } from './git-program'

/** Raw values read from the four volatile configuration fields. */
export interface RawConfigValues {
  readonly authorName: string
  readonly authorEmail: string
  readonly commitMessage: string
  readonly gitPath: string
}

/** Resolved commit identity and message template used for backup commits. */
export interface RuntimeCommitConfig {
  readonly authorName: string
  readonly authorEmail: string
  readonly commitMessage: string
}

/** Result of asking Git whether an identity value is acceptable. */
export type IdentityStatus = 'valid' | 'invalid' | 'unavailable'

/** Variables substituted into the configured commit-message template. */
export interface CommitMessageVariables {
  readonly sessionId: string
  readonly turn: number
  readonly branch: string
}

/** Arguments to the configuration-field validator. */
export interface ValidateConfigValueOptions {
  /** Field being validated. */
  readonly field: ConfigFieldKey
  /** Candidate value from the configuration page. */
  readonly value: string
  /** Command runner. */
  readonly executor: GitExecutor
  /** Resolve the currently usable Git program; undefined when none exists. */
  readonly resolveGit: () => Promise<GitProgram | undefined>
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal
}

/** Validation copy. */
const IDENT_ERRORS: Record<'authorName' | 'authorEmail', string> = {
  authorName: '作者名不符合 Git 的 ident 规则，请修改或留空。',
  authorEmail: '作者邮箱不符合 Git 的 ident 规则，请修改或留空。',
}

/** Probe cwd; identity checks do not need to sit inside the user's repository. */
const IDENTITY_PROBE_CWD = tmpdir()

/** Build the complete candidate identity environment. */
function identityEnv(name: string, email: string): Readonly<Record<string, string>> {
  return {
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  }
}

/**
 * Ask Git's `var GIT_AUTHOR_IDENT` whether one name/email pair is acceptable.
 * A non-zero exit from a Git process that ran is a rejection; a process that
 * could not be started is reported separately as unavailable.
 * @param executor - command runner.
 * @param executable - verified Git executable.
 * @param name - candidate author name.
 * @param email - candidate author email.
 * @param signal - optional cancellation signal.
 * @returns the identity status.
 */
export async function checkIdentityWithGit(
  executor: GitExecutor,
  executable: string,
  name: string,
  email: string,
  signal?: AbortSignal,
): Promise<IdentityStatus> {
  try {
    const result = await executor.run(executable, ['var', 'GIT_AUTHOR_IDENT'], {
      cwd: IDENTITY_PROBE_CWD,
      env: gitEnv(identityEnv(name, email)),
      signal,
      maxOutputBytes: 64 * 1024,
    })
    if (result.code === 0) return 'valid'
    if (result.code < 0) return 'unavailable'
    return 'invalid'
  } catch {
    return 'unavailable'
  }
}

/**
 * Check one author field while keeping the other half at its known placeholders.
 * @param executor - command runner.
 * @param executable - verified Git executable.
 * @param field - author name or email.
 * @param value - non-empty candidate.
 * @param signal - optional cancellation signal.
 * @returns whether Git accepts the candidate.
 */
export async function validateIdentityField(
  executor: GitExecutor,
  executable: string,
  field: 'authorName' | 'authorEmail',
  value: string,
  signal?: AbortSignal,
): Promise<IdentityStatus> {
  return field === 'authorName'
    ? checkIdentityWithGit(executor, executable, value, PLACEHOLDERS.authorEmail, signal)
    : checkIdentityWithGit(executor, executable, PLACEHOLDERS.authorName, value, signal)
}

/**
 * Validate one configuration field for the Host Remote.
 * @param options - field, candidate, Git resolution, and cancellation.
 * @returns `{}` for valid values or a Chinese rejection reason.
 */
export async function validateConfigValue(
  options: ValidateConfigValueOptions,
): Promise<ConfigValidationResult> {
  const { field, value, executor, resolveGit, signal } = options

  if (!(CONFIG_FIELD_KEYS as readonly string[]).includes(field)) return { error: '未知的配置字段。' }
  if (field === 'commitMessage') return {}
  if (field === 'gitPath') {
    if (value.length === 0) return {}
    const usable = await probeGitProgram(executor, value, { signal })
    return usable ? {} : { error: '该路径不能作为 Git 程序使用，请检查路径。' }
  }
  if (value.length === 0) return {}

  let git: GitProgram | undefined
  try {
    git = await resolveGit()
  } catch {
    git = undefined
  }
  if (git === undefined) return {}

  const status = await validateIdentityField(executor, git.executable, field, value, signal)
  return status === 'invalid' ? { error: IDENT_ERRORS[field] } : {}
}

/**
 * Resolve the runtime identity and message template, falling back to the shared
 * placeholders for empty or Git-rejected values.
 * @param executor - command runner.
 * @param program - verified Git executable for this turn.
 * @param raw - current raw configuration values.
 * @param signal - optional cancellation signal.
 * @returns the values to use for every backup commit of the turn.
 */
export async function resolveRuntimeConfig(
  executor: GitExecutor,
  program: GitProgram,
  raw: RawConfigValues,
  signal?: AbortSignal,
): Promise<RuntimeCommitConfig> {
  let authorName = raw.authorName
  if (authorName.length === 0) {
    authorName = PLACEHOLDERS.authorName
  } else if (await validateIdentityField(executor, program.executable, 'authorName', authorName, signal) === 'invalid') {
    authorName = PLACEHOLDERS.authorName
  }

  let authorEmail = raw.authorEmail
  if (authorEmail.length === 0) {
    authorEmail = PLACEHOLDERS.authorEmail
  } else if (await validateIdentityField(executor, program.executable, 'authorEmail', authorEmail, signal) === 'invalid') {
    authorEmail = PLACEHOLDERS.authorEmail
  }

  const commitMessage = raw.commitMessage.length === 0 ? PLACEHOLDERS.commitMessage : raw.commitMessage
  return { authorName, authorEmail, commitMessage }
}

/** Pattern matching only the documented template variables. */
const TEMPLATE_PATTERN = new RegExp(`\\{(${TEMPLATE_VARIABLES.join('|')})\\}`, 'g')

/**
 * Replace known commit-message variables in one pass; unknown variables stay
 * verbatim and values introduced by a variable are not re-expanded.
 * @param template - configured message template.
 * @param variables - current session, turn, and branch values.
 * @returns the commit message.
 */
export function expandCommitMessage(template: string, variables: CommitMessageVariables): string {
  const values: Record<TemplateVariable, string> = {
    sessionId: variables.sessionId,
    turn: String(variables.turn),
    branch: variables.branch,
  }
  return template.replace(TEMPLATE_PATTERN, (match, name: string) => {
    return Object.prototype.hasOwnProperty.call(values, name) ? values[name as TemplateVariable] : match
  })
}
