/**
 * Pure configuration-page model shared by the browser component and tests.
 *
 * Values arrive from the Host-backed form as untyped JSON. Empty strings are
 * real configured values meaning "use the runtime fallback"; the visible
 * placeholders are never copied into the draft or persisted in their place.
 * @module dsh-session-commits/client/config-model
 */

import {
  CONFIG_FIELD_KEYS,
  PLACEHOLDERS,
  type ConfigFieldKey,
  type ConfigValidationResult,
} from '../shared/config'

/** Raw string values for all four fields, as stored or drafted. */
export type ConfigValues = Record<ConfigFieldKey, string>

/** One configuration write operation accepted by `ConfigPageForm.mutate`. */
export interface SetConfigOperation {
  readonly op: 'set'
  readonly path: readonly [ConfigFieldKey]
  readonly value: string
}

/** Error shown when the Host refuses a configuration write. */
export const WRITE_FAILED_TEXT = '保存失败：宿主拒绝了这次修改，请稍后重试。'

/** Error shown when no usable validator is installed or validation cannot run. */
export const VALIDATION_UNAVAILABLE_TEXT = '配置校验暂不可用，请稍后重试。'

/** Narrow an unknown JSON value to a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Read raw field values from a Host form snapshot.
 *
 * Missing and malformed fields become empty strings. Values are not replaced
 * with placeholders: an empty draft remains empty and displays the shared
 * placeholder through the input's `placeholder` attribute.
 * @param value - the section value supplied by the Host form.
 * @returns complete raw field values.
 */
export function readConfigValues(value: unknown): ConfigValues {
  const source = isRecord(value) ? value : {}
  const result = {} as ConfigValues
  for (const field of CONFIG_FIELD_KEYS) {
    const raw = source[field]
    result[field] = typeof raw === 'string' ? raw : ''
  }
  return result
}

/**
 * Placeholder for one field, or undefined when the field has no visible
 * placeholder (Git program path).
 * @param field - configuration field key.
 * @returns shared placeholder text when non-empty.
 */
export function placeholderFor(field: ConfigFieldKey): string | undefined {
  const placeholder = PLACEHOLDERS[field]
  return placeholder.length > 0 ? placeholder : undefined
}

/**
 * Build the single-field `set` operation for `form.mutate`.
 * @param field - configuration field key.
 * @param value - raw candidate value, including an empty string.
 * @returns operation with the shared field key as its path.
 */
export function setOperation(field: ConfigFieldKey, value: string): SetConfigOperation {
  return { op: 'set', path: [field], value }
}

/** Dependencies of one field commit, injectable so the flow can be tested. */
export interface CommitConfigFieldOptions {
  readonly field: ConfigFieldKey
  readonly value: string
  /** Whether the draft still matches the value captured before validation. */
  readonly isCurrent: () => boolean
  /** Validate the candidate value, returning an error message when rejected. */
  readonly validate: (field: ConfigFieldKey, value: string) => Promise<ConfigValidationResult>
  /** Persist the candidate value; resolves false when the Host rejects it. */
  readonly mutate: (field: ConfigFieldKey, value: string) => Promise<boolean>
}

/** Outcome of one field commit. */
export type CommitConfigFieldResult =
  | { readonly status: 'saved' }
  | { readonly status: 'stale' }
  | { readonly status: 'validation-failed'; readonly error: string }
  | { readonly status: 'write-failed'; readonly error: string }

/**
 * Validate then persist one field, preserving the draft on any rejection.
 *
 * Validation always runs first, including for an empty string. A rejected
 * value never calls `mutate`. If the draft changed while validation was in
 * flight, the stale result is discarded instead of writing an old value.
 * @param options - field value, current-draft probe, validator, and writer.
 * @returns the commit outcome.
 */
export async function commitConfigField(options: CommitConfigFieldOptions): Promise<CommitConfigFieldResult> {
  const { field, value, isCurrent, validate, mutate } = options
  let validation: ConfigValidationResult
  try {
    validation = await validate(field, value)
  } catch {
    if (!isCurrent()) return { status: 'stale' }
    return { status: 'validation-failed', error: VALIDATION_UNAVAILABLE_TEXT }
  }

  if (!isCurrent()) return { status: 'stale' }
  if (validation.error !== undefined && validation.error.length > 0) {
    return { status: 'validation-failed', error: validation.error }
  }

  let accepted = false
  try {
    accepted = await mutate(field, value)
  } catch {
    accepted = false
  }

  if (!accepted) {
    if (!isCurrent()) return { status: 'stale' }
    return { status: 'write-failed', error: WRITE_FAILED_TEXT }
  }
  return { status: 'saved' }
}
