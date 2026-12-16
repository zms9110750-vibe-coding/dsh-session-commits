import { describe, expect, it } from 'vitest'
import {
  CONFIG_FIELD_DESCRIPTIONS,
  CONFIG_FIELD_KEYS,
  CONFIG_FIELD_LABELS,
  CONFIG_REMOTE_METHOD,
  CONFIG_REMOTE_NAMESPACE,
  CONFIG_VIEW_KEY,
  PLACEHOLDERS,
  TEMPLATE_VARIABLES,
} from '../src/shared/config'

describe('configuration scaffold', () => {
  it('pins the four fields and their order', () => {
    expect(CONFIG_FIELD_KEYS).toEqual(['authorName', 'authorEmail', 'commitMessage', 'gitPath'])
  })

  it('pins placeholders, variables, slot key, and Remote contract', () => {
    expect(PLACEHOLDERS).toEqual({
      authorName: 'dsh-session-commits',
      authorEmail: 'dsh-session-commits@localhost',
      commitMessage: 'dsh-session-commits: {sessionId} turn {turn}',
      gitPath: '',
    })
    expect(TEMPLATE_VARIABLES).toEqual(['sessionId', 'turn', 'branch'])
    expect(CONFIG_VIEW_KEY).toBe('dsh-session-commits#session-commits')
    expect(CONFIG_REMOTE_NAMESPACE).toBe('sessionCommitsConfig')
    expect(CONFIG_REMOTE_METHOD).toBe('validate')
  })

  it('gives every field a label and a short description', () => {
    for (const field of CONFIG_FIELD_KEYS) {
      expect(CONFIG_FIELD_LABELS[field].length).toBeGreaterThan(0)
      expect(CONFIG_FIELD_DESCRIPTIONS[field].endsWith('。')).toBe(true)
    }
  })
})
