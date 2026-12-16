import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONFIG_VIEW_KEY } from '../src/shared/config'
import { VALIDATION_UNAVAILABLE_TEXT } from '../src/client/config-model'
import { CONTRIBUTION } from '../src/client/contribution'
import { apply, inject } from '../src/client/index'
import { setConfigValidator, validateConfigField } from '../src/client/validation'

afterEach(() => {
  setConfigValidator(undefined)
})

describe('client plugin apply', () => {
  it('mounts the validation Remote, registers the row page, and cleans both up', async () => {
    const validate = vi.fn(async () => ({ ok: true, value: {} }))
    const namespace = { validate }
    let resolveMount: (dispose: () => Promise<void>) => void = () => undefined
    const mountPromise = new Promise<() => Promise<void>>((resolve) => {
      resolveMount = resolve
    })
    const disposeMount = vi.fn(async () => undefined)
    const slotDisposer = vi.fn()
    const register = vi.fn(() => slotDisposer)
    const injectSlot = vi.fn((_name: string, callback: () => () => void) => callback())
    const slots = { inject: injectSlot, register }
    const cleanups: Array<() => void> = []
    const effect = vi.fn((callback: () => () => void, _label: string) => {
      const cleanup = callback()
      cleanups.push(cleanup)
      return cleanup
    })
    const get = vi.fn((name: string) => {
      return name === 'remote.sessionCommitsConfig' ? namespace : undefined
    })
    const context = {
      remote: { $mount: vi.fn(() => mountPromise) },
      slots,
      get,
      effect,
    }

    apply(context as unknown as Parameters<typeof apply>[0])

    expect(inject).toEqual(['slots', 'remote'])
    expect(context.remote.$mount).toHaveBeenCalledWith(CONTRIBUTION)
    expect(injectSlot).toHaveBeenCalledWith('plugins.row.config', expect.any(Function))
    expect(register).toHaveBeenCalledWith(
      { name: 'plugins.row.config', key: CONFIG_VIEW_KEY },
      expect.any(Function),
    )
    expect(effect).toHaveBeenCalledTimes(2)

    // Until the mount settles, validation fails closed instead of passing.
    expect(await validateConfigField('authorName', '')).toEqual({ error: VALIDATION_UNAVAILABLE_TEXT })

    resolveMount(disposeMount)
    await mountPromise
    await Promise.resolve()
    expect(await validateConfigField('authorName', '')).toEqual({})
    expect(validate).toHaveBeenCalledWith('authorName', '')

    for (const cleanup of cleanups) cleanup()
    await Promise.resolve()
    await Promise.resolve()

    expect(slotDisposer).toHaveBeenCalledTimes(1)
    expect(disposeMount).toHaveBeenCalledTimes(1)
    expect(await validateConfigField('authorName', '')).toEqual({ error: VALIDATION_UNAVAILABLE_TEXT })
    expect(validate).toHaveBeenCalledTimes(1)
  })
})
