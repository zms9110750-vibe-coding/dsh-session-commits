/**
 * Configuration contract shared by the Host plugin and the browser half.
 *
 * This module is the single source of truth for field keys, display labels and
 * descriptions, placeholder values, commit-message template variables, the
 * row-page slot key, and the configuration-validation Remote contract.
 * @module dsh-session-commits/shared/config
 */

/** Ordered configuration fields. */
export const CONFIG_FIELD_KEYS = [
  'authorName',
  'authorEmail',
  'commitMessage',
  'gitPath',
] as const

/** One configuration field key. */
export type ConfigFieldKey = typeof CONFIG_FIELD_KEYS[number]

/** Short Chinese labels shown as the field names on the configuration page. */
export const CONFIG_FIELD_LABELS = {
  authorName: '作者名',
  authorEmail: '作者邮箱',
  commitMessage: '预设提交信息',
  gitPath: 'Git 程序路径',
} as const satisfies Record<ConfigFieldKey, string>

/** Short Chinese descriptions shown under the configuration fields. */
export const CONFIG_FIELD_DESCRIPTIONS = {
  authorName: 'Git 提交使用的作者名；留空时使用默认占位值。',
  authorEmail: 'Git 提交使用的作者邮箱；留空时使用默认占位值。',
  commitMessage: '备份提交信息；支持 {sessionId}、{turn}、{branch} 变量。',
  gitPath: 'Git 程序路径；留空时使用环境变量中的 git。',
} as const satisfies Record<ConfigFieldKey, string>

/**
 * Text shown when a field is empty and used as the runtime fallback when a
 * stored author, email, or message is invalid. Empty strings are schema
 * defaults, not these placeholders.
 */
export const PLACEHOLDERS = {
  authorName: 'dsh-session-commits',
  authorEmail: 'dsh-session-commits@localhost',
  commitMessage: 'dsh-session-commits: {sessionId} turn {turn}',
  gitPath: '',
} as const satisfies Record<ConfigFieldKey, string>

/** Variables recognized in the preset commit-message template. */
export const TEMPLATE_VARIABLES = ['sessionId', 'turn', 'branch'] as const

/** One recognized commit-message template variable. */
export type TemplateVariable = typeof TEMPLATE_VARIABLES[number]

/** Slot key for the plugin row's configuration page. */
export const CONFIG_VIEW_KEY = 'dsh-session-commits#session-commits'

/** Remote namespace that validates configuration values on the Host. */
export const CONFIG_REMOTE_NAMESPACE = 'sessionCommitsConfig'

/** Remote method that validates one configuration field. */
export const CONFIG_REMOTE_METHOD = 'validate'

/** One validation request, identifying the field and the candidate value. */
export interface ConfigValidationRequest {
  /** Configuration field being validated. */
  readonly field: ConfigFieldKey
  /** Candidate raw value from the configuration page. */
  readonly value: string
}

/** Validation outcome; `error` is present only for a rejected value. */
export interface ConfigValidationResult {
  /** User-facing reason when the value is invalid; omitted when accepted. */
  readonly error?: string
}

/** The Host Remote face used by the configuration page. */
export interface ConfigValidationRemote {
  /**
   * Validate one configuration field.
   * @param field - configuration field being validated.
   * @param value - candidate raw value.
   * @returns validation outcome.
   */
  validate(field: ConfigFieldKey, value: string): Promise<ConfigValidationResult>
}
