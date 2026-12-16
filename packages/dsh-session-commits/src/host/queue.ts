/**
 * Per-repository serialization for snapshot writes.
 *
 * Different repositories use different keys and may proceed in parallel.
 * Work queued for one repository starts only after the previous task for that
 * repository settles, including when that task failed.
 * @module dsh-session-commits/host/queue
 */
export class RepoQueue {
  private readonly tails = new Map<string, Promise<void>>()

  /**
   * Queue one task behind the current tail for its repository.
   * @param key - canonical repository key.
   * @param task - work to run when the queue head reaches it.
   * @returns the task's own result or rejection.
   */
  enqueue<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    const run = previous.then(task)
    const tail = run.then(() => undefined, () => undefined)
    this.tails.set(key, tail)
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key)
    })
    return run
  }
}
