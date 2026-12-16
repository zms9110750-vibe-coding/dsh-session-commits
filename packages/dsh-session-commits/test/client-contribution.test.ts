import { describe, expect, it } from 'vitest'
import { CONFIG_REMOTE_METHOD, CONFIG_REMOTE_NAMESPACE } from '../src/shared/config'
import { CONTRIBUTION, PACKAGE_ID } from '../src/client/contribution'

interface CodecShape {
  readonly mode: string
  readonly typeSymbol: string
  readonly create: () => { readonly parse: (value: unknown) => unknown }
}

describe('client Remote contribution', () => {
  it('describes the Host validate endpoint with two string parameters', () => {
    expect(PACKAGE_ID).toBe('dsh-session-commits')
    expect(CONTRIBUTION.package).toBe(PACKAGE_ID)
    expect(CONTRIBUTION.descriptors).toHaveLength(1)

    const descriptor = CONTRIBUTION.descriptors[0]
    if (descriptor === undefined) throw new Error('missing descriptor')
    expect(descriptor.id).toBe(`${PACKAGE_ID}#${CONFIG_REMOTE_NAMESPACE}/${CONFIG_REMOTE_METHOD}`)
    expect(descriptor.service).toBe(CONFIG_REMOTE_NAMESPACE)
    expect(descriptor.namespace).toBe(CONFIG_REMOTE_NAMESPACE)
    expect(descriptor.method).toBe(CONFIG_REMOTE_METHOD)
    expect(descriptor.invocation).toEqual({ kind: 'direct' })
    expect(descriptor.parameters.map(({ name, wire, source }) => ({ name, wire, source }))).toEqual([
      { name: 'field', wire: 'field', source: 'json' },
      { name: 'value', wire: 'value', source: 'json' },
    ])

    for (const parameter of descriptor.parameters) {
      const codec = parameter.codec as unknown as CodecShape
      expect(codec.mode).toBe('strict')
      expect(codec.typeSymbol).toBe(`${PACKAGE_ID}#${parameter.name}`)
      expect(codec.create().parse('value')).toBe('value')
    }
  })

  it('uses a passthrough strict codec for the validation result', () => {
    const descriptor = CONTRIBUTION.descriptors[0]
    if (descriptor === undefined) throw new Error('missing descriptor')
    const codec = descriptor.result as unknown as CodecShape
    expect(codec.mode).toBe('strict')
    expect(codec.typeSymbol).toBe(`${PACKAGE_ID}#ConfigValidationResult`)
    expect(codec.create().parse({ error: 'bad value' })).toEqual({ error: 'bad value' })
    expect(codec.create().parse({})).toEqual({})
  })
})
