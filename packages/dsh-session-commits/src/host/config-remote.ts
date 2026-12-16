/**
 * Host Remote that validates configuration-page fields.
 *
 * The service is registered even when no Git program is currently usable:
 * identity validation simply has no Git rule to apply in that case, and the
 * Git-path field validates its own candidate directly.
 * @module dsh-session-commits/host/config-remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ConfigFieldKey, ConfigValidationRemote, ConfigValidationResult } from '../shared/config'
import { CONFIG_REMOTE_NAMESPACE } from '../shared/config'

/** Validation callback injected into the Remote service. */
export interface ConfigRemoteDependencies {
  /**
   * Validate one field value.
   * @param field - configuration field key.
   * @param value - candidate raw value.
   * @returns `{}` when valid, or a Chinese error reason.
   */
  validate(field: ConfigFieldKey, value: string): Promise<ConfigValidationResult>
}

/** `sessionCommitsConfig` Remote namespace. */
export class SessionCommitsConfigRemote extends TypertRemoteService implements ConfigValidationRemote {
  /**
   * @param ctx - owning plugin context.
   * @param deps - validation implementation.
   */
  constructor(ctx: Context, private readonly deps: ConfigRemoteDependencies) {
    super(ctx, CONFIG_REMOTE_NAMESPACE)
  }

  /**
   * Validate one field value on behalf of the configuration page.
   * @param field - configuration field key.
   * @param value - candidate raw value.
   * @returns validation outcome.
   */
  @Remote
  async validate(field: ConfigFieldKey, value: string): Promise<ConfigValidationResult> {
    return this.deps.validate(field, value)
  }
}
