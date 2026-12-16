/**
 * Plugin configuration schema.
 *
 * The four fields are volatile so a configuration-page edit takes effect without
 * restarting the plugin. Empty strings are the schema defaults; the visible
 * placeholders and runtime fallbacks live in `src/shared/config.ts` and are not
 * materialized into the config.
 * @module dsh-session-commits/config
 */

import Schema from '@deepseek-ai/schemastery'
import { CONFIG_FIELD_DESCRIPTIONS } from './shared/config'

/** Plugin config schema, in configuration-page order. */
export const Config = Schema.object({
  authorName: Schema.string()
    .default('')
    .description(CONFIG_FIELD_DESCRIPTIONS.authorName)
    .volatile(),
  authorEmail: Schema.string()
    .default('')
    .description(CONFIG_FIELD_DESCRIPTIONS.authorEmail)
    .volatile(),
  commitMessage: Schema.string()
    .default('')
    .description(CONFIG_FIELD_DESCRIPTIONS.commitMessage)
    .volatile(),
  gitPath: Schema.string()
    .default('')
    .description(CONFIG_FIELD_DESCRIPTIONS.gitPath)
    .volatile(),
})

/**
 * Resolved configuration type, derived from the schema so the volatile
 * reference types come from one place instead of being restated by hand.
 */
export type Config = ReturnType<typeof Config>
