/**
 * Client-side descriptor for the Host `sessionCommitsConfig.validate` Remote.
 *
 * The descriptor shape follows working hand-written bundle contributions: the
 * Gateway mounts one namespace service whose methods return the carried result.
 * Parameters and result are plain JSON, so the peer codec is a strict
 * passthrough.
 * @module dsh-session-commits/client/contribution
 */

import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { CONFIG_REMOTE_METHOD, CONFIG_REMOTE_NAMESPACE } from '../shared/config'

/** npm package that owns the Remote namespace. */
export const PACKAGE_ID = 'dsh-session-commits'

/** Passthrough codec for one generated type symbol. */
function codec(typeSymbol: string): {
  readonly mode: 'strict'
  readonly typeSymbol: string
  readonly create: () => { readonly parse: (value: unknown) => unknown }
} {
  return { mode: 'strict', typeSymbol, create: () => ({ parse: (value: unknown) => value }) }
}

/** One string parameter named the same on the wire as on the Host method. */
function stringParameter(name: string): {
  readonly name: string
  readonly wire: string
  readonly source: 'json'
  readonly codec: ReturnType<typeof codec>
} {
  return { name, wire: name, source: 'json', codec: codec(`${PACKAGE_ID}#${name}`) }
}

/** The contribution mounted with `ctx.remote.$mount`. */
export const CONTRIBUTION: TypertRemoteContribution = {
  package: PACKAGE_ID,
  descriptors: [
    {
      id: `${PACKAGE_ID}#${CONFIG_REMOTE_NAMESPACE}/${CONFIG_REMOTE_METHOD}`,
      service: CONFIG_REMOTE_NAMESPACE,
      namespace: CONFIG_REMOTE_NAMESPACE,
      method: CONFIG_REMOTE_METHOD,
      invocation: { kind: 'direct' },
      parameters: [
        stringParameter('field'),
        stringParameter('value'),
      ],
      result: codec(`${PACKAGE_ID}#ConfigValidationResult`),
    },
  ],
}
