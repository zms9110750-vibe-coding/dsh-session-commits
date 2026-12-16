/**
 * In-memory turn records.
 *
 * A turn's directory and repository scan are captured at `turn/start`; the
 * closing event consumes that exact record. If the scan has not settled by
 * then, the turn does nothing.
 * @module dsh-session-commits/host/turns
 */

import type { RepositoryTarget } from './discovery'

/** State captured for one open turn. */
export interface TurnSnapshot {
  /** Directory captured at turn start. */
  readonly cwd: string
  /** Whether the asynchronous scan has settled. */
  readonly ready: boolean
  /** Discovered repositories when ready. */
  readonly repositories: readonly RepositoryTarget[]
  /** Scan failure, when the scan settled with an error. */
  readonly error?: unknown
}

interface MutableTurn {
  cwd: string
  ready: boolean
  repositories: RepositoryTarget[]
  error?: unknown
}

/** Map of session + turn to its captured scan. */
export class TurnRegistry {
  private readonly states = new Map<string, MutableTurn>()

  /**
   * Record a turn and start its scan without waiting for it.
   * @param sessionId - session id.
   * @param turn - turn number.
   * @param cwd - captured working directory.
   * @param scan - asynchronous repository discovery.
   * @returns a promise that resolves when the scan settles, including failure.
   */
  start(
    sessionId: string,
    turn: number,
    cwd: string,
    scan: () => Promise<RepositoryTarget[]>,
  ): Promise<void> {
    const key = this.key(sessionId, turn)
    const state: MutableTurn = { cwd, ready: false, repositories: [] }
    this.states.set(key, state)
    return (async () => {
      try {
        state.repositories = await scan()
        state.ready = true
      } catch (error) {
        state.error = error
        state.ready = true
      }
    })()
  }

  /**
   * Consume one turn record. A pending scan is dropped without waiting.
   * @param sessionId - session id.
   * @param turn - turn number.
   * @returns the consumed snapshot, or undefined when no scan was started.
   */
  take(sessionId: string, turn: number): TurnSnapshot | undefined {
    const key = this.key(sessionId, turn)
    const state = this.states.get(key)
    if (state === undefined) return undefined
    this.states.delete(key)
    return {
      cwd: state.cwd,
      ready: state.ready,
      repositories: state.repositories,
      ...(state.error === undefined ? {} : { error: state.error }),
    }
  }

  /** Drop all pending turn records. */
  dispose(): void {
    this.states.clear()
  }

  private key(sessionId: string, turn: number): string {
    return `${sessionId}\u0000${turn}`
  }
}
