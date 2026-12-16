/**
 * Browser half of `dsh-session-commits`: the self-built plugin-row
 * configuration page and the validation Remote it uses.
 *
 * The page receives only `view`/`form` owner props, so this module resolves the
 * mounted Remote namespace and installs a module-level validator for the
 * component. Dispose clears both the validator and the Remote mount.
 * @module dsh-session-commits/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import {
  CONFIG_REMOTE_NAMESPACE,
  CONFIG_VIEW_KEY,
  type ConfigFieldKey,
} from '../shared/config'
import { ConfigView } from './config-view'
import { CONTRIBUTION } from './contribution'
import { setConfigValidator } from './validation'

/** Browser services required by this half. */
export const inject = ['slots', 'remote']

/** Narrow Client face of the mounted validation namespace. */
interface ConfigRemoteNamespace {
  validate(field: ConfigFieldKey, value: string): Promise<unknown>
}

/** Narrow slot-registry face used by this plugin. */
interface ClientSlots {
  inject(name: string, callback: () => () => void): () => void
  register(
    options: { readonly name: 'plugins.row.config'; readonly key: string },
    component: typeof ConfigView,
  ): () => void
}

/**
 * Resolve the mounted namespace service or fail with a readable message.
 * @param ctx - Client root context.
 * @returns the mounted validation namespace.
 * @throws when the namespace service is unavailable or malformed.
 */
function requireNamespace(ctx: ClientContext): ConfigRemoteNamespace {
  const get = ctx.get as unknown as (name: string) => unknown
  const serviceKey = `remote.${CONFIG_REMOTE_NAMESPACE}`
  const namespace = get(serviceKey)
  if (namespace === null || typeof namespace !== 'object') {
    throw new Error(`session-commits: remote namespace ${serviceKey} unavailable`)
  }
  const validate = (namespace as { validate?: unknown }).validate
  if (typeof validate !== 'function') {
    throw new Error(`session-commits: remote namespace ${serviceKey}.validate unavailable`)
  }
  return namespace as ConfigRemoteNamespace
}

/**
 * Mount the validation Remote, install the page's validator, and register the
 * self-built configuration view in the keyed plugin-row slot.
 * @param ctx - Client context carrying `slots` and `remote`.
 */
export function apply(ctx: ClientContext): void {
  const slots = (ctx as unknown as { slots: ClientSlots }).slots
  const mounted = ctx.remote.$mount(CONTRIBUTION)

  ctx.effect(() => {
    let disposed = false
    let releaseValidator: (() => void) | undefined

    void mounted.then(
      () => {
        if (disposed) return
        releaseValidator = setConfigValidator(async (field, value) => {
          return requireNamespace(ctx).validate(field, value)
        })
      },
      () => undefined,
    )

    return () => {
      disposed = true
      releaseValidator?.()
      releaseValidator = undefined
      void mounted.then((dispose) => dispose(), () => undefined)
    }
  }, 'session-commits: configuration validation remote')

  ctx.effect(() => slots.inject('plugins.row.config', () => slots.register(
    { name: 'plugins.row.config', key: CONFIG_VIEW_KEY },
    ConfigView,
  )), 'session-commits: configuration page')
}
