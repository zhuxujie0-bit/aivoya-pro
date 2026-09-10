import type { AgentRunRecentResponse, AgentRunSummaryResponse } from '@aivoya/contracts/agent-runs'
import { AGENTS, type AgentKey } from '@/data/mock'
import { originalText, type TranslationKey } from '@/i18n/types'

export type AgentKindSummary = AgentRunSummaryResponse['byKind'][number]
export type AgentRecentRunItem = AgentRunRecentResponse['items'][number]
export type AgentTaskStatus = AgentRecentRunItem['status']

export interface AgentTaskLogItem {
  readonly id: string
  readonly agentKey: string
  readonly status: AgentTaskStatus
  readonly summary: string | null
  readonly startedAt: string | null
  readonly finishedAt: string | null
}

/** Adapt canonical agent-run rows without inventing a second run identity or status. */
export function toTaskLogItems(recent: readonly AgentRecentRunItem[]): readonly AgentTaskLogItem[] {
  return recent.map((run) => ({
    id: run.id,
    agentKey: run.kind,
    status: run.status,
    summary: run.summary,
    startedAt: run.createdAt,
    finishedAt: run.status === 'RUNNING' ? null : run.updatedAt,
  }))
}

export const RUN_STATUS_LABEL: Record<AgentRecentRunItem['status'], string> = {
  RUNNING: originalText('运行中'),
  SUCCEEDED: originalText('成功'),
  FAILED: originalText('失败'),
  CANCELLED: originalText('已取消'),
  BLOCKED: originalText('待处理'),
  ABORTED: originalText('已中止'),
}

export const RUN_STATUS_LABEL_KEY: Record<AgentRecentRunItem['status'], TranslationKey> = {
  RUNNING: 'agents.statusRunning',
  SUCCEEDED: 'agents.statusSucceeded',
  FAILED: 'agents.statusFailed',
  CANCELLED: 'agents.statusCancelled',
  BLOCKED: 'agents.statusBlocked',
  ABORTED: 'agents.statusAborted',
}

const EMPTY_KIND_SUMMARY: Omit<AgentKindSummary, 'kind'> = {
  running: 0,
  succeededLast24Hours: 0,
  failedLast24Hours: 0,
  todayExecutionCount: 0,
  todaySuccessRate: null,
  todayAverageDurationMs: null,
}

export function formatAgentSuccessRate(rate: number | null | undefined): string {
  return typeof rate === 'number' && Number.isFinite(rate) ? `${Math.round(rate * 100)}%` : '—'
}

export function formatAgentDuration(durationMs: number | null | undefined): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) return '—'
  if (durationMs < 1_000) return `${Math.round(durationMs)}ms`
  if (durationMs < 60_000) return `${(durationMs / 1_000).toFixed(1)}s`
  return `${(durationMs / 60_000).toFixed(1)}${originalText('分钟')}`
}

export function formatAgentDurationLocalized(
  durationMs: number | null | undefined,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 60_000) {
    return formatAgentDuration(durationMs)
  }
  return t('agents.durationMinutes', { value: (durationMs / 60_000).toFixed(1) })
}

/**
 * 按 AgentKey 补零：/agent-runs/summary 的 byKind 只包含有历史记录的 kind，
 * 其余 8 类 Agent 中未出现的 kind 在此显式补 0（真实的「无记录」，不是编造）。
 */
export function toKindSummaryMap(
  byKind: readonly AgentKindSummary[],
): Record<AgentKey, Omit<AgentKindSummary, 'kind'>> {
  const map = Object.fromEntries(
    AGENTS.map((a) => [a.key, EMPTY_KIND_SUMMARY]),
  ) as Record<AgentKey, Omit<AgentKindSummary, 'kind'>>
  for (const entry of byKind) {
    if (entry.kind in map) map[entry.kind as AgentKey] = entry
  }
  return map
}

/** 每个 Agent 最近一次运行（按 updatedAt 倒序取首条）；用于卡片「当前状态」摘要，无记录时为 undefined。 */
export function toLatestRunByKind(
  recent: readonly AgentRecentRunItem[],
): Partial<Record<AgentKey, AgentRecentRunItem>> {
  const sorted = [...recent].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const map: Partial<Record<AgentKey, AgentRecentRunItem>> = {}
  for (const item of sorted) {
    if (!(item.kind in map)) map[item.kind as AgentKey] = item
  }
  return map
}
