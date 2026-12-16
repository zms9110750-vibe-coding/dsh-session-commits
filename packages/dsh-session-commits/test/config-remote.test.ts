import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { remoteMethods } from '@deepseek-ai/dsh-typert-protocol'
import { CONFIG_REMOTE_NAMESPACE } from '../src/shared/config'
import { SessionCommitsConfigRemote } from '../src/host/config-remote'

describe('SessionCommitsConfigRemote', () => {
  it('registers the sessionCommitsConfig namespace and marks validate as a Remote method', async () => {
    const ctx = new Context()
    try {
      const remote = new SessionCommitsConfigRemote(ctx, {
        validate: async () => ({ error: 'rejected' }),
      })
      const markers = remoteMethods(remote)
      expect(markers).toContainEqual(expect.objectContaining({
        method: 'validate',
        invocation: { kind: 'direct' },
      }))
      await expect(remote.validate('authorName', 'Candidate')).resolves.toEqual({ error: 'rejected' })
      const registered = (ctx as unknown as {
        get(name: string): { validate(field: string, value: string): Promise<unknown> } | undefined
      }).get(CONFIG_REMOTE_NAMESPACE)
      expect(registered).toBeDefined()
      if (registered === undefined) throw new Error('registered Remote is unavailable')
      await expect(registered.validate('authorName', 'Candidate')).resolves.toEqual({ error: 'rejected' })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
