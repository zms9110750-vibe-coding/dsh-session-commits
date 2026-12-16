/**
 * Host plugin entry for `dsh-session-commits`.
 *
 * This is the package scaffold only: it exports the plugin identity, the
 * Config schema, and an empty apply hook. The Host task replaces `apply` with
 * revision scanning, snapshot commits, and failure injection.
 * @module dsh-session-commits
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Config as PluginConfig } from './config'

export { Config } from './config'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'session-commits'

/**
 * Minimal apply hook; no runtime behavior yet.
 * @param _ctx - plugin context.
 * @param _config - resolved plugin config.
 */
export function apply(_ctx: Context, _config: PluginConfig): void {}
