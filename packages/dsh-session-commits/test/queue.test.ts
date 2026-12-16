import { describe, expect, it } from 'vitest'
import { RepoQueue } from '../src/host/queue'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe('RepoQueue', () => {
  it('serializes tasks for the same repository', async () => {
    const queue = new RepoQueue()
    const events: string[] = []
    const gate = deferred()
    const started = deferred()
    const first = queue.enqueue('repo-a', async () => {
      events.push('first:start')
      started.resolve()
      await gate.promise
      events.push('first:end')
      return 1
    })
    await started.promise
    const second = queue.enqueue('repo-a', async () => {
      events.push('second:start')
      return 2
    })
    await Promise.resolve()
    expect(events).toEqual(['first:start'])
    gate.resolve()
    await expect(first).resolves.toBe(1)
    await expect(second).resolves.toBe(2)
    expect(events).toEqual(['first:start', 'first:end', 'second:start'])
  })

  it('lets different repositories run independently', async () => {
    const queue = new RepoQueue()
    const gate = deferred()
    const events: string[] = []
    const a = queue.enqueue('repo-a', async () => {
      events.push('a:start')
      await gate.promise
      events.push('a:end')
    })
    await Promise.resolve()
    const b = queue.enqueue('repo-b', async () => {
      events.push('b:run')
    })
    await expect(b).resolves.toBeUndefined()
    expect(events).toEqual(['a:start', 'b:run'])
    gate.resolve()
    await a
  })

  it('continues with the next task after a failure', async () => {
    const queue = new RepoQueue()
    const first = queue.enqueue('repo', () => Promise.reject(new Error('boom')))
    const second = queue.enqueue('repo', async () => 'after')
    await expect(first).rejects.toThrow('boom')
    await expect(second).resolves.toBe('after')
  })
})
