/**
 * Browser-side configuration validation entry.
 *
 * The page component receives only `view`/`form` owner props, not the plugin
 * context, so `apply` installs the active validator here after the Remote
 * namespace is mounted. Leaving no validator installed makes validation fail
 * with a visible error rather than letting the local page accept the value.
 * @module dsh-session-commits/client/validation
 */

import type { ConfigFieldKey, ConfigValidationResult } from '../shared/config'
import { VALIDATION_UNAVAILABLE_TEXT } from './config-model'

/** A validator callable backed by the mounted Host Remote. */
export type ConfigFieldValidator = (field: ConfigFieldKey, value: string) => Promise<unknown>

let activeValidator: ConfigFieldValidator | undefined

/** Narrow an unknown value to a plain object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Extract a non-empty error message from a message string or Remote failure. */
function errorText(value: unknown): string {
  if (isRecord(value)) {
    if (typeof value.message === 'string' && value.message.length > 0) return value.message
    if (typeof value.error === 'string' && value.error.length > 0) return value.error
  }
  return VALIDATION_UNAVAILABLE_TEXT
}

/**
 * Normalize either a direct `{ error?: string }` result or a `RemoteResult`.
 * @param result - raw value returned by the Remote namespace or a test double.
 * @returns validation outcome with an error only for rejected values.
 */
export function normalizeConfigValidationResult(result: unknown): ConfigValidationResult {
  if (isRecord(result) && typeof result.ok === 'boolean') {
    if (result.ok) return normalizeConfigValidationResult(result.value)
    return { error: errorText(result.error) }
  }
  if (isRecord(result) && typeof result.error === 'string' && result.error.length > 0) {
    return { error: result.error }
  }
  return {}
}

/**
 * Install the active validator and return a release function that clears only
 * its own registration.
 * @param validator - validator backed by the mounted Remote, or undefined to clear.
 * @returns cleanup callback safe to call after another validator was installed.
 */
export function setConfigValidator(validator: ConfigFieldValidator | undefined): () => void {
  activeValidator = validator
  return () => {
    if (activeValidator === validator) activeValidator = undefined
  }
}

/**
 * Validate one field through the installed validator.
 *
 * Missing validators, rejected transport calls, and malformed failures all
 * produce an error result so the caller will not persist the value.
 * @param field - configuration field key.
 * @param value - candidate raw value.
 * @returns normalized validation outcome.
 */
export async function validateConfigField(field: ConfigFieldKey, value: string): Promise<ConfigValidationResult> {
  const validator = activeValidator
  if (validator === undefined) return { error: VALIDATION_UNAVAILABLE_TEXT }
  try {
    return normalizeConfigValidationResult(await validator(field, value))
  } catch {
    return { error: VALIDATION_UNAVAILABLE_TEXT }
  }
}
