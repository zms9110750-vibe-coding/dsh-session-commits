import { afterEach, describe, expect, it, vi } from 'vitest'
import { PLACEHOLDERS } from '../src/shared/config'
import {
  commitConfigField,
  placeholderFor,
  readConfigValues,
  setOperation,
  VALIDATION_UNAVAILABLE_TEXT,
  WRITE_FAILED_TEXT,
} from '../src/client/config-model'
import {
  normalizeConfigValidationResult,
  setConfigValidator,
  validateConfigField,
} from '../src/client/validation'

afterEach(() => {
  setConfigValidator(undefined)
})

describe('configuration page model', () => {
  it('reads raw values without substituting placeholders for empty or missing fields', () => {
    expect(readConfigValues({
      authorName: 'Alice',
      authorEmail: 42,
      commitMessage: '',
      gitPath: 'C:\\Git\\bin\\git.exe',
      extra: 'ignored',
    })).toEqual({
      authorName: 'Alice',
      authorEmail: '',
      commitMessage: '',
      gitPath: 'C:\\Git\\bin\\git.exe',
    })
    expect(readConfigValues(undefined)).toEqual({
      authorName: '',
      authorEmail: '',
      commitMessage: '',
      gitPath: '',
    })
    expect(placeholderFor('authorName')).toBe(PLACEHOLDERS.authorName)
    expect(placeholderFor('authorEmail')).toBe(PLACEHOLDERS.authorEmail)
    expect(placeholderFor('commitMessage')).toBe(PLACEHOLDERS.commitMessage)
    expect(placeholderFor('gitPath')).toBeUndefined()
  })

  it('builds a single-field set operation with an empty value allowed', () => {
    expect(setOperation('commitMessage', '')).toEqual({
      op: 'set',
      path: ['commitMessage'],
      value: '',
    })
  })

  it('validates and persists an empty value instead of the placeholder', async () => {
    const validate = vi.fn(async () => ({}))
    const mutate = vi.fn(async () => true)
    const result = await commitConfigField({
      field: 'authorName',
      value: '',
      isCurrent: () => true,
      validate,
      mutate,
    })

    expect(result).toEqual({ status: 'saved' })
    expect(validate).toHaveBeenCalledWith('authorName', '')
    expect(mutate).toHaveBeenCalledWith('authorName', '')
  })

  it('does not call mutate when validation reports an error', async () => {
    const mutate = vi.fn(async () => true)
    const result = await commitConfigField({
      field: 'authorEmail',
      value: 'not-an-email',
      isCurrent: () => true,
      validate: async () => ({ error: '邮箱非法' }),
      mutate,
    })

    expect(result).toEqual({ status: 'validation-failed', error: '邮箱非法' })
    expect(mutate).not.toHaveBeenCalled()
  })

  it('reports a rejected Host write without claiming success', async () => {
    const result = await commitConfigField({
      field: 'commitMessage',
      value: 'subject',
      isCurrent: () => true,
      validate: async () => ({}),
      mutate: async () => false,
    })

    expect(result).toEqual({ status: 'write-failed', error: WRITE_FAILED_TEXT })
  })

  it('drops a stale validation instead of writing the old draft', async () => {
    let current = true
    const mutate = vi.fn(async () => true)
    const result = await commitConfigField({
      field: 'gitPath',
      value: 'old',
      isCurrent: () => current,
      validate: async () => {
        current = false
        return {}
      },
      mutate,
    })

    expect(result).toEqual({ status: 'stale' })
    expect(mutate).not.toHaveBeenCalled()
  })

  it('fails closed when no validator is installed', async () => {
    const result = await validateConfigField('authorName', '')
    expect(result).toEqual({ error: VALIDATION_UNAVAILABLE_TEXT })
  })

  it('normalizes direct and RemoteResult validation results', () => {
    expect(normalizeConfigValidationResult({})).toEqual({})
    expect(normalizeConfigValidationResult({ error: 'bad name' })).toEqual({ error: 'bad name' })
    expect(normalizeConfigValidationResult({ error: '' })).toEqual({})
    expect(normalizeConfigValidationResult({ ok: true, value: {} })).toEqual({})
    expect(normalizeConfigValidationResult({ ok: true, value: { error: 'bad' } })).toEqual({ error: 'bad' })
    expect(normalizeConfigValidationResult({ ok: false, error: { message: 'offline' } }))
      .toEqual({ error: 'offline' })
    expect(normalizeConfigValidationResult({ ok: false, error: {} }))
      .toEqual({ error: VALIDATION_UNAVAILABLE_TEXT })
  })

  it('routes validation through the installed validator and rejects transport throws', async () => {
    const validator = vi.fn(async () => ({ ok: true, value: { error: 'from host' } }))
    const release = setConfigValidator(validator)
    expect(await validateConfigField('commitMessage', 'x')).toEqual({ error: 'from host' })
    expect(validator).toHaveBeenCalledWith('commitMessage', 'x')
    release()

    setConfigValidator(async () => {
      throw new Error('offline')
    })
    expect(await validateConfigField('gitPath', 'git')).toEqual({ error: VALIDATION_UNAVAILABLE_TEXT })
  })

  it('releases only its own validator registration', async () => {
    const releaseFirst = setConfigValidator(async () => ({ error: 'first' }))
    const releaseSecond = setConfigValidator(async () => ({ error: 'second' }))
    releaseFirst()
    expect(await validateConfigField('authorName', 'x')).toEqual({ error: 'second' })
    releaseSecond()
    expect(await validateConfigField('authorName', 'x')).toEqual({ error: VALIDATION_UNAVAILABLE_TEXT })
  })
})
