import { describe, expect, it } from 'vitest'
import { TurnRegistry } from '../src/host/turns'

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

describe('TurnRegistry', () => {
  it('captures cwd and scan results per session and turn', async () => {
    const registry = new TurnRegistry()
    const scan = deferred<{ root: string; scope: string; full: boolean }[]>()
    const start = registry.start('s1', 3, '/captured', async () => await scan.promise)

    scan.resolve([{ root: '/captured/repo', scope: '.', full: true }])
    await start
    expect(registry.take('s1', 3)).toMatchObject({
      cwd: '/captured',
      ready: true,
      repositories: [{ root: '/captured/repo', scope: '.', full: true }],
    })
    expect(registry.take('s1', 3)).toBeUndefined()
  })

  it('records a scan failure as a ready snapshot', async () => {
    const registry = new TurnRegistry()
    await registry.start('s1', 4, '/captured', async () => {
      throw new Error('scan failed')
    })
    const snapshot = registry.take('s1', 4)
    expect(snapshot?.ready).toBe(true)
    expect(snapshot?.error).toBeInstanceOf(Error)
    expect(String(snapshot?.error)).toContain('scan failed')
  })

  it('leaves records untouched when no scan was started', () => {
    const registry = new TurnRegistry()
    expect(registry.take('unknown', 1)).toBeUndefined()
  })
})
