/**
 * The browser bundle's factory body.
 *
 * `scripts/wrap-client.mjs` embeds this module's CommonJS bundle inside
 * `window.__ModuleLoader__.load({ id, factory })`; what this module exports is
 * exactly what the factory returns.
 * @module dsh-session-commits/client-entry
 */

export { apply, inject } from './index'
