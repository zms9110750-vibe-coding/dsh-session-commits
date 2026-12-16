/**
 * Self-built configuration page for `dsh-session-commits`.
 *
 * Rendered into the plugin row's own `plugins.row.config` seat. The page uses
 * the Host-backed form for values and writes, validates on blur/Enter before
 * every write, keeps the local draft when validation or the Host rejects it,
 * and renders empty fields with the shared placeholders instead of writing
 * those placeholders into the configuration.
 * @module dsh-session-commits/client/config-view
 */

import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  CONFIG_FIELD_DESCRIPTIONS,
  CONFIG_FIELD_KEYS,
  CONFIG_FIELD_LABELS,
  type ConfigFieldKey,
} from '../shared/config'
import {
  commitConfigField,
  placeholderFor,
  readConfigValues,
  setOperation,
  WRITE_FAILED_TEXT,
  type ConfigValues,
} from './config-model'
import { validateConfigField } from './validation'

/** The row's one-line summary shown in the Plugins list. */
const SUMMARY_TEXT = '每轮结束时自动备份工作区到会话分支。'

/** One row's error message, if any. */
type FieldErrors = Partial<Record<ConfigFieldKey, string>>

/** Host-backed form shape handed to the configuration page. */
type ConfigForm = NonNullable<PluginConfigViewProps['form']>

/** Fresh edit-version map; every field starts at version zero. */
function initialVersions(): Record<ConfigFieldKey, number> {
  const versions = {} as Record<ConfigFieldKey, number>
  for (const field of CONFIG_FIELD_KEYS) versions[field] = 0
  return versions
}

/**
 * The configuration page.
 * @param props - view selector and Host-backed form supplied by the row page.
 * @returns the one-line summary, the page, or an unavailable notice.
 */
export function ConfigView(props: PluginConfigViewProps): JSX.Element {
  if (props.view === 'summary') return <span>{SUMMARY_TEXT}</span>
  const form = props.form
  if (form === undefined) {
    return <div style={noticeStyle}>配置不可用：宿主没有提供本插件的设置命名空间。</div>
  }
  return <ConfigViewBody form={form} />
}

/**
 * The four-field configuration form.
 * @param props - Host-backed form.
 * @returns the page body.
 */
function ConfigViewBody({ form }: { readonly form: ConfigForm }): JSX.Element {
  const [drafts, setDrafts] = useState<ConfigValues>(() => readConfigValues(form.state.value))
  const draftsRef = useRef<ConfigValues>(drafts)
  const persistedRef = useRef<ConfigValues>(drafts)
  const editVersionRef = useRef<Record<ConfigFieldKey, number>>(initialVersions())
  const activeVersionRef = useRef<Partial<Record<ConfigFieldKey, number>>>({})
  const completedVersionRef = useRef<Partial<Record<ConfigFieldKey, number>>>({})
  const inFlightRef = useRef<Partial<Record<ConfigFieldKey, boolean>>>({})
  const queuedRef = useRef<Partial<Record<ConfigFieldKey, boolean>>>({})
  const formRef = useRef<ConfigForm>(form)
  const liveRef = useRef(true)
  const [errors, setErrors] = useState<FieldErrors>({})

  formRef.current = form

  // A remounted page is live again; async results from an unmounted one are dropped.
  useEffect(() => {
    liveRef.current = true
    return () => {
      liveRef.current = false
    }
  }, [])

  // Keep drafts in step with persisted Host values, without overwriting local edits.
  useEffect(() => {
    const incoming = readConfigValues(form.state.value)
    const currentDrafts = draftsRef.current
    const currentPersisted = persistedRef.current
    const nextDrafts = { ...currentDrafts }
    const nextPersisted = { ...currentPersisted }
    let draftsChanged = false

    for (const field of CONFIG_FIELD_KEYS) {
      const incomingValue = incoming[field]
      const previousPersisted = currentPersisted[field]
      if (incomingValue === previousPersisted) continue

      const locallyEdited = currentDrafts[field] !== previousPersisted
      nextPersisted[field] = incomingValue
      if (!locallyEdited) {
        nextDrafts[field] = incomingValue
        draftsChanged = true
      }
    }

    persistedRef.current = nextPersisted
    if (draftsChanged) {
      draftsRef.current = nextDrafts
      setDrafts(nextDrafts)
    }
  }, [form.state.value])

  /** Update one field's error line, clearing it with undefined. */
  const setFieldError = (field: ConfigFieldKey, message: string | undefined): void => {
    setErrors((previous) => {
      if (message === undefined) {
        if (previous[field] === undefined) return previous
        const next = { ...previous }
        delete next[field]
        return next
      }
      if (previous[field] === message) return previous
      return { ...previous, [field]: message }
    })
  }

  /**
   * Validate and persist the field's current draft.
   *
   * A field has at most one validation/write in flight: keyboard and blur
   * events for the same draft collapse, while a newer draft is queued behind
   * the active operation. Results whose edit version is stale never set an
   * error or touch the draft.
   */
  function requestCommit(field: ConfigFieldKey): void {
    if (!liveRef.current) return
    const version = editVersionRef.current[field]
    if (completedVersionRef.current[field] === version) return

    if (inFlightRef.current[field] === true) {
      if (activeVersionRef.current[field] !== version) queuedRef.current[field] = true
      return
    }

    const value = draftsRef.current[field]
    inFlightRef.current[field] = true
    activeVersionRef.current[field] = version

    void (async () => {
      try {
        const result = await commitConfigField({
          field,
          value,
          isCurrent: () => editVersionRef.current[field] === version,
          validate: validateConfigField,
          mutate: (candidateField, candidateValue) =>
            formRef.current.mutate([setOperation(candidateField, candidateValue)]),
        })

        if (!liveRef.current || editVersionRef.current[field] !== version) return
        if (result.status === 'saved') {
          completedVersionRef.current[field] = version
          setFieldError(field, undefined)
        } else if (result.status === 'validation-failed' || result.status === 'write-failed') {
          completedVersionRef.current[field] = version
          setFieldError(field, result.error)
        }
      } catch {
        if (liveRef.current && editVersionRef.current[field] === version) {
          completedVersionRef.current[field] = version
          setFieldError(field, WRITE_FAILED_TEXT)
        }
      } finally {
        inFlightRef.current[field] = false
        activeVersionRef.current[field] = undefined
        if (queuedRef.current[field] === true) {
          queuedRef.current[field] = false
          if (liveRef.current) requestCommit(field)
        }
      }
    })()
  }

  /** Edit one field and advance its version so older async results are stale. */
  const handleChange = (field: ConfigFieldKey, value: string): void => {
    editVersionRef.current[field] += 1
    const next = { ...draftsRef.current, [field]: value }
    draftsRef.current = next
    setDrafts(next)
  }

  return (
    <div style={pageStyle}>
      {CONFIG_FIELD_KEYS.map((field) => {
        const error = errors[field]
        const placeholder = placeholderFor(field)
        return (
          <div key={field} style={fieldStyle}>
            <label htmlFor={`session-commits-config-${field}`} style={labelStyle}>
              {CONFIG_FIELD_LABELS[field]}
            </label>
            <div style={descriptionStyle}>{CONFIG_FIELD_DESCRIPTIONS[field]}</div>
            <input
              id={`session-commits-config-${field}`}
              type="text"
              value={drafts[field]}
              placeholder={placeholder}
              spellCheck={false}
              onChange={(event) => { handleChange(field, event.target.value) }}
              onBlur={() => { requestCommit(field) }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  requestCommit(field)
                }
              }}
              aria-label={CONFIG_FIELD_LABELS[field]}
              aria-invalid={error !== undefined ? true : undefined}
              style={error !== undefined ? invalidInputStyle : inputStyle}
            />
            {error === undefined ? null : <div role="alert" style={errorStyle}>{error}</div>}
          </div>
        )
      })}
    </div>
  )
}

/** Page stack. */
const pageStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 14, padding: '4px 0' }
/** One field, its description, input, and error line. */
const fieldStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 }
/** Field label. */
const labelStyle: CSSProperties = { fontSize: 13, fontWeight: 500 }
/** Gray description under the label. */
const descriptionStyle: CSSProperties = { fontSize: 11, opacity: 0.7 }
/** Text input. */
const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '6px 8px',
  borderRadius: 4,
  border: '1px solid rgba(128, 128, 128, 0.4)',
  background: 'transparent',
  color: 'inherit',
  fontSize: 13,
  lineHeight: 1.4,
}
/** Invalid input: red border. */
const invalidInputStyle: CSSProperties = { ...inputStyle, border: '1px solid #d64545' }
/** Red error line. */
const errorStyle: CSSProperties = { fontSize: 11, color: '#d64545' }
/** Fallback line when the Host supplies no form for this row. */
const noticeStyle: CSSProperties = { fontSize: 12, opacity: 0.7 }
