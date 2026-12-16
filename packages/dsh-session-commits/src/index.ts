/**
 * Host plugin entry for `dsh-session-commits`.
 *
 * The Host registers the row's Config, the `sessionCommitsConfig` validation
 * Remote, and the turn lifecycle. Repository discovery, orphan backup commits,
 * volume measurement, and model notices live under `src/host/`.
 * @module dsh-session-commits
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Config as PluginConfig } from './config'
import { SessionCommitsConfigRemote } from './host/config-remote'
import { validateConfigValue } from './host/config-validation'
import { createSubprocessGitExecutor } from './host/git-executor'
import { GitResolver } from './host/git-program'
import { SessionCommitsRuntime } from './host/runtime'

export { Config } from './config'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'session-commits'

/** Core services the Host feature cannot run without. */
export const inject = ['agents', 'subprocess']

/**
 * Compose the Host half.
 * @param ctx - plugin context; every registration below is owned by it.
 * @param config - resolved plugin config; volatile fields are read on use.
 */
export function apply(ctx: Context, config: PluginConfig): void {
  const executor = createSubprocessGitExecutor(ctx.subprocess)
  const resolver = new GitResolver(executor, () => config.gitPath.get())
  const runtime = new SessionCommitsRuntime({
    executor,
    resolver,
    readConfig: () => ({
      authorName: config.authorName.get(),
      authorEmail: config.authorEmail.get(),
      commitMessage: config.commitMessage.get(),
      gitPath: config.gitPath.get(),
    }),
    lookupAgent: id => ctx.agents.get(id),
    log: { debug: message => { ctx.logger.debug(message) } },
  })

  // Constructing the Remote registers the namespace on this plugin's fiber. It
  // stays available even when no Git program is currently resolvable.
  new SessionCommitsConfigRemote(ctx, {
    validate: (field, value) => validateConfigValue({
      field,
      value,
      executor,
      resolveGit: () => resolver.resolve(),
    }),
  })

  ctx.effect(() => {
    const offSession = ctx.on('session/event', (session, event) => {
      runtime.handleSessionEvent(session, event)
    })
    const offTurn = ctx.on('agent/turn-stopping', async ({ agent, turn, signal }) => {
      await runtime.endTurn(agent, turn, signal)
    })
    return () => {
      offSession()
      offTurn()
      runtime.dispose()
    }
  }, 'session-commits host lifecycle')
}
