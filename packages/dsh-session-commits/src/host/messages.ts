/**
 * Model-facing notices for backup failures and large increments.
 *
 * All messages are user-role messages with the `session-commits` source. They
 * are queued through `agent.inject`; nothing here shows UI to a human.
 * @module dsh-session-commits/host/messages
 */

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { compactDetail } from './errors'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** A warning or failure notice from dsh-session-commits. */
    'session-commits': {
      kind: 'session-commits'
      form: 'notice'
      summary: string
    }
  }
}

/** One failed repository or workspace operation. */
export interface FailureNoticeEntry {
  /** Repository root; a workspace directory for a scan failure. */
  readonly repository: string
  /** What failed. */
  readonly reason: string
}

/** One repository whose increment exceeded the threshold. */
export interface VolumeNoticeEntry {
  /** Repository root. */
  readonly repository: string
  /** Measured added-object bytes. */
  readonly bytes: number
}

/** Maximum summary length carried by the notice source. */
const SUMMARY_LIMIT = 120

/** Build one model-facing user message with the plugin source. */
export function createSessionCommitsMessage(text: string, summary: string): UserMessage {
  const clipped = summary.length > SUMMARY_LIMIT ? summary.slice(0, SUMMARY_LIMIT) : summary
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'session-commits', form: 'notice', summary: clipped },
  })
}

/** Sort report entries by repository for deterministic messages. */
function sortedEntries<T extends { readonly repository: string }>(entries: readonly T[]): T[] {
  return [...entries].sort((left, right) => {
    if (left.repository < right.repository) return -1
    if (left.repository > right.repository) return 1
    return 0
  })
}

/** Format one repository failure line. */
function failureLine(entry: FailureNoticeEntry): string {
  return `- ${entry.repository}: ${compactDetail(entry.reason)}`
}

/**
 * Summary text for one session's failure notice.
 * @param count - number of failed repositories or workspace entries.
 * @returns the short summary.
 */
export function failureNoticeSummary(count: number): string {
  return `会话提交备份失败（${count} 项）`
}

/**
 * Render the one failure notice for a session.
 * @param entries - failed repositories and reasons.
 * @returns complete model-facing failure text.
 */
export function renderFailureNotice(entries: readonly FailureNoticeEntry[]): string {
  const rows = sortedEntries(entries).map(failureLine)
  return [
    '会话提交（dsh-session-commits）本轮备份失败：',
    ...rows,
    '',
    '每次失败都会提示；能解决就解决，解决不了，请关闭 dsh-session-commits 插件以停止提示。',
  ].join('\n')
}

/**
 * Summary text for a child-to-parent failure notification.
 * @param childSessionId - failing child session id.
 * @returns the short summary.
 */
export function parentNoticeSummary(childSessionId: string): string {
  return `子会话 ${childSessionId} 备份失败`
}

/**
 * Render the independent notification sent to a child's parent agent.
 * @param childSessionId - failing child session id.
 * @param entries - failed repositories and reasons.
 * @returns complete parent-facing model text.
 */
export function renderParentFailureNotice(
  childSessionId: string,
  entries: readonly FailureNoticeEntry[],
): string {
  const rows = sortedEntries(entries).map(failureLine)
  return [
    `会话提交（dsh-session-commits）：子会话 ${childSessionId} 的备份失败。`,
    ...rows,
    '',
    '子会话已收到它自己的失败提示。每次失败都会提示；能解决就解决，解决不了，请关闭 dsh-session-commits 插件以停止提示。',
  ].join('\n')
}

/**
 * Summary text for one session's volume notice.
 * @param count - number of repositories over the threshold.
 * @returns the short summary.
 */
export function volumeNoticeSummary(count: number): string {
  return `会话提交增量提示（${count} 个仓库）`
}

/**
 * Render a human-readable size using the same 1024-based units as the threshold.
 * @param bytes - size in bytes.
 * @returns compact size text.
 */
export function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const value = (bytes / (1024 * 1024)).toFixed(1)
    return `${value.endsWith('.0') ? value.slice(0, -2) : value} MB`
  }
  if (bytes >= 1024) {
    const value = (bytes / 1024).toFixed(1)
    return `${value.endsWith('.0') ? value.slice(0, -2) : value} KB`
  }
  return `${bytes} B`
}

/**
 * Render the one combined volume notice for a session's turn.
 * @param entries - repositories over the threshold.
 * @param thresholdBytes - configured threshold.
 * @returns complete model-facing volume text.
 */
export function renderVolumeNotice(
  entries: readonly VolumeNoticeEntry[],
  thresholdBytes: number,
): string {
  const rows = sortedEntries(entries).map(
    entry => `- ${entry.repository}: +${formatByteSize(entry.bytes)}`,
  )
  return [
    `会话提交（dsh-session-commits）本轮备份增量超过 ${formatByteSize(thresholdBytes)}，备份已照常完成：`,
    ...rows,
    '',
    '体积提示只用于说明备份增量，不阻止备份。',
  ].join('\n')
}
