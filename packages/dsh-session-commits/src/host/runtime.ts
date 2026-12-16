/**
 * Host runtime for per-turn session backups.
 *
 * A turn captures its cwd and starts repository discovery without awaiting the
 * scan. On normal turn close, the captured scan result is consumed, each
 * repository is committed through its own serial queue, and notices are queued
 * for the next model step. No exception from this runtime is allowed to turn
 * into a turn failure.
 * @module dsh-session-commits/host/runtime
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { backupRepository, exceedsVolumeLimit, measureIncrementBytes, VOLUME_LIMIT_BYTES } from './backup'
import type { RawConfigValues, RuntimeCommitConfig } from './config-validation'
import { resolveRuntimeConfig } from './config-validation'
import type { RepositoryTarget } from './discovery'
import { discoverRepositories, repositoryQueueKey } from './discovery'
import { errorMessage } from './errors'
import type { GitExecutor } from './git-executor'
import type { GitProgram, GitResolver } from './git-program'
import type { FailureNoticeEntry, VolumeNoticeEntry } from './messages'
import {
  createSessionCommitsMessage,
  failureNoticeSummary,
  parentNoticeSummary,
  renderFailureNotice,
  renderParentFailureNotice,
  renderVolumeNotice,
  volumeNoticeSummary,
} from './messages'
import { RepoQueue } from './queue'
import { TurnRegistry } from './turns'

/** Minimal logger surface used by the runtime. */
export interface SessionCommitsLogger {
  debug(message: string): void
}

/** Dependencies of the host runtime. */
export interface SessionCommitsRuntimeOptions {
  readonly executor: GitExecutor
  readonly resolver: GitResolver
  /** Read the current volatile configuration when a turn closes. */
  readonly readConfig: () => RawConfigValues
  /** Resolve a live agent for a parent session id. */
  readonly lookupAgent: (id: SessionId) => Agent | undefined
  readonly log: SessionCommitsLogger
  /** Override only for tests; production uses the documented 5 MiB threshold. */
  readonly maxVolumeBytes?: number
}

/** Per-turn capture and backup coordinator. */
export class SessionCommitsRuntime {
  private readonly turns = new TurnRegistry()
  private readonly queue = new RepoQueue()
  private readonly maxVolumeBytes: number
  private disposed = false

  /**
   * @param options - command runner, Git resolver, config reader, agent lookup, and log.
   */
  constructor(private readonly options: SessionCommitsRuntimeOptions) {
    this.maxVolumeBytes = options.maxVolumeBytes ?? VOLUME_LIMIT_BYTES
  }

  /**
   * Start one turn's asynchronous repository discovery.
   * @param sessionId - session id.
   * @param turn - turn number.
   * @param cwd - working directory captured from the turn-start event.
   * @returns resolves when discovery settles; production never awaits it inline.
   */
  async beginTurn(sessionId: string, turn: number, cwd: string): Promise<void> {
    if (this.disposed || cwd.length === 0) return
    await this.turns.start(sessionId, turn, cwd, () => this.scanTurn(cwd))
  }

  /**
   * Handle the session event feed and start work on `turn/start`.
   * @param session - session whose event was recorded.
   * @param event - committed session event.
   */
  handleSessionEvent(session: Session, event: SessionEvent): void {
    if (event.type !== 'turn/start') return
    const cwd = session.header.cwd
    if (cwd === undefined || cwd.length === 0) return
    void this.beginTurn(String(session.id), event.data.turn, cwd).catch((error: unknown) => {
      this.debug(`session-commits: turn-start scan failed: ${errorMessage(error)}`)
    })
  }

  /**
   * Consume one closing turn and create repository snapshots.
   * @param agent - live agent whose turn is closing.
   * @param turn - turn number.
   * @param signal - turn cancellation signal.
   */
  async endTurn(agent: Agent, turn: number, signal?: AbortSignal): Promise<void> {
    if (this.disposed) return
    try {
      const sessionId = String(agent.session.id)
      const state = this.turns.take(sessionId, turn)
      if (state === undefined || !state.ready) return

      let program
      try {
        program = await this.options.resolver.resolve(signal)
      } catch (error) {
        this.debug(`session-commits: Git resolution failed: ${errorMessage(error)}`)
        return
      }
      if (program === undefined) return

      const failures: FailureNoticeEntry[] = []
      const volumes: VolumeNoticeEntry[] = []

      if (state.error !== undefined) {
        const reason = errorMessage(state.error)
        this.debug(`session-commits: repository scan failed for "${state.cwd}": ${reason}`)
        failures.push({ repository: state.cwd, reason: `工作区扫描失败：${reason}` })
      }

      if (state.repositories.length > 0) {
        let config: RuntimeCommitConfig | undefined
        try {
          config = await resolveRuntimeConfig(
            this.options.executor,
            program,
            this.options.readConfig(),
            signal,
          )
        } catch (error) {
          const reason = errorMessage(error)
          this.debug(`session-commits: configuration resolution failed: ${reason}`)
          failures.push({ repository: state.cwd, reason: `读取提交配置失败：${reason}` })
        }

        if (config !== undefined) {
          await Promise.all(state.repositories.map(async (target) => {
            await this.backupTarget(target, agent, sessionId, turn, program, config, signal, failures, volumes)
          }))
        }
      }

      if (failures.length > 0) {
        this.inject(agent, renderFailureNotice(failures), failureNoticeSummary(failures.length))
        this.notifyParent(agent, failures)
      }
      if (volumes.length > 0) {
        this.inject(
          agent,
          renderVolumeNotice(volumes, this.maxVolumeBytes),
          volumeNoticeSummary(volumes.length),
        )
      }
    } catch (error) {
      this.debug(`session-commits: turn close failed: ${errorMessage(error)}`)
    }
  }

  /** Drop all pending turn records. */
  dispose(): void {
    this.disposed = true
    this.turns.dispose()
  }

  /** Scan one captured directory with a freshly resolved Git program. */
  private async scanTurn(cwd: string): Promise<RepositoryTarget[]> {
    try {
      const program = await this.options.resolver.resolve()
      if (program === undefined) return []
      return await discoverRepositories({ executor: this.options.executor, program, cwd })
    } catch (error) {
      this.debug(`session-commits: repository discovery failed: ${errorMessage(error)}`)
      throw error
    }
  }

  /**
   * Run one repository through the repository queue, collecting failure and
   * volume entries without letting one repository block the others.
   */
  private async backupTarget(
    target: RepositoryTarget,
    agent: Agent,
    sessionId: string,
    turn: number,
    program: GitProgram,
    config: RuntimeCommitConfig,
    signal: AbortSignal | undefined,
    failures: FailureNoticeEntry[],
    volumes: VolumeNoticeEntry[],
  ): Promise<void> {
    try {
      const outcome = await this.queue.enqueue(repositoryQueueKey(target.root), () =>
        backupRepository({
          executor: this.options.executor,
          program,
          target,
          sessionId,
          turn,
          config,
          signal,
        }))
      if (outcome.status !== 'committed') return

      try {
        const bytes = await measureIncrementBytes({
          executor: this.options.executor,
          program,
          repositoryRoot: target.root,
          baseCommit: outcome.previousCommit ?? outcome.baseCommit,
          newCommit: outcome.commit,
          signal,
        })
        if (exceedsVolumeLimit(bytes, this.maxVolumeBytes)) {
          volumes.push({ repository: target.root, bytes })
        }
      } catch (error) {
        // Volume measurement is advisory; the backup commit already succeeded.
        this.debug(`session-commits: volume measurement failed for "${target.root}": ${errorMessage(error)}`)
      }
    } catch (error) {
      const reason = errorMessage(error)
      this.debug(`session-commits: backup failed for "${target.root}": ${reason}`)
      failures.push({ repository: target.root, reason })
    }
  }

  /** Queue one notice for an agent without letting delivery failure escape. */
  private inject(agent: Agent, text: string, summary: string): void {
    try {
      agent.inject(createSessionCommitsMessage(text, summary))
    } catch (error) {
      this.debug(`session-commits: context injection failed: ${errorMessage(error)}`)
    }
  }

  /**
   * Notify a live parent agent about one failing subagent turn. This is always a
   * separate message and never merged with the parent's own failures.
   */
  private notifyParent(agent: Agent, failures: readonly FailureNoticeEntry[]): void {
    const header = agent.session.header
    if (header.origin !== 'subagent') return
    const parentId = header.parentSession
    if (parentId === undefined) return

    let parent: Agent | undefined
    try {
      parent = this.options.lookupAgent(parentId)
    } catch (error) {
      this.debug(`session-commits: parent lookup failed: ${errorMessage(error)}`)
      return
    }
    if (parent === undefined) return

    const childId = String(agent.session.id)
    this.inject(
      parent,
      renderParentFailureNotice(childId, failures),
      parentNoticeSummary(childId),
    )
  }

  private debug(message: string): void {
    try {
      this.options.log.debug(message)
    } catch {
      // Diagnostics must never become turn failures.
    }
  }
}
