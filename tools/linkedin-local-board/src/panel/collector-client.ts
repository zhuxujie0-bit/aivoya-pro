import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 面板与 service worker 调度器之间的通信客户端。
 *
 * 面板每秒轮询一次 AIVOYA_GET_STATE：简单可靠，并且顺带把被休眠的
 * MV3 service worker 唤醒，让中断的采集任务能接回去。
 * 这里只发消息和渲染，不操作宿主页面、不读取任何凭据。
 */

export type CollectorStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'BLOCKED' | 'COMPLETED' | 'STOPPED'

export interface CollectorCounts {
  readonly target: number
  readonly completed: number
  readonly failed: number
  readonly blocked: number
}

export interface SearchIntentState {
  readonly original: string
  readonly degraded: boolean
  readonly reason: string | null
  readonly activeSources: readonly string[]
  readonly activeSourceCount: number
}

export interface SearchRoundState {
  readonly query: string
  readonly lang: string
  readonly kind: string
  readonly cardsRead: number
  readonly collected: number
}

export interface CollectorRecord {
  readonly profileUrl: string
  readonly fullName?: string | null
  readonly headline?: string | null
  readonly currentTitle?: string | null
  readonly currentCompany?: string | null
  readonly location?: string | null
  readonly presentConfirmed?: boolean
  readonly collectedAt?: string | null
}

export interface CollectorLogEntry {
  readonly at: string
  readonly step: string | null
  readonly status: string | null
  readonly note: string | null
}

export interface CollectorState {
  readonly status: CollectorStatus
  readonly currentStep: string | null
  readonly currentStepLabel: string | null
  readonly currentProfileUrl: string | null
  readonly counts: CollectorCounts
  readonly visitedProfiles: number
  readonly searchIntent: SearchIntentState | null
  readonly searchVariants: readonly SearchRoundState[]
  readonly searchRounds: readonly SearchRoundState[]
  readonly searchHitCounts: Readonly<Record<string, number>>
  readonly blockedReason: string | null
  readonly blockedLabel: string | null
  /** 配额截断、疑似限流等需要让用户看见的说明。 */
  readonly notice: string | null
  readonly quota: { readonly used: number; readonly limit: number }
  readonly records: readonly CollectorRecord[]
  readonly log: readonly CollectorLogEntry[]
}

export const IDLE_COLLECTOR_STATE: CollectorState = {
  status: 'IDLE',
  currentStep: null,
  currentStepLabel: null,
  currentProfileUrl: null,
  counts: { target: 0, completed: 0, failed: 0, blocked: 0 },
  visitedProfiles: 0,
  searchIntent: null,
  searchVariants: [],
  searchRounds: [],
  searchHitCounts: {},
  blockedReason: null,
  blockedLabel: null,
  notice: null,
  quota: { used: 0, limit: 0 },
  records: [],
  log: [],
}

export type CollectorTransport = (message: Record<string, unknown>) => Promise<unknown>

/** 取扩展运行时的消息通道；不在扩展里（例如单测或桌面壳）时返回 null。 */
export function chromeTransport(scope: typeof globalThis = globalThis): CollectorTransport | null {
  const runtime = (scope as { chrome?: { runtime?: { sendMessage?: (message: unknown) => Promise<unknown> } } }).chrome?.runtime
  if (!runtime || typeof runtime.sendMessage !== 'function') return null
  return (message) => runtime.sendMessage!(message)
}

export function normalizeCollectorState(value: unknown): CollectorState {
  if (!isRecord(value)) return IDLE_COLLECTOR_STATE
  const counts = isRecord(value.counts) ? value.counts : {}
  const status = typeof value.status === 'string' ? value.status : 'IDLE'
  return {
    status: (['IDLE', 'RUNNING', 'PAUSED', 'BLOCKED', 'COMPLETED', 'STOPPED'].includes(status) ? status : 'IDLE') as CollectorStatus,
    currentStep: str(value.currentStep),
    currentStepLabel: str(value.currentStepLabel),
    currentProfileUrl: str(value.currentProfileUrl),
    counts: {
      target: num(counts.target),
      completed: num(counts.completed),
      failed: num(counts.failed),
      blocked: num(counts.blocked),
    },
    visitedProfiles: num(value.visitedProfiles),
    searchIntent: isRecord(value.searchIntent) ? {
      original: str(value.searchIntent.original) ?? '',
      degraded: value.searchIntent.degraded === true,
      reason: str(value.searchIntent.reason),
      activeSources: (Array.isArray(value.searchIntent.activeSources) ? value.searchIntent.activeSources : []).filter((item): item is string => typeof item === 'string'),
      activeSourceCount: num(value.searchIntent.activeSourceCount),
    } : null,
    searchVariants: (Array.isArray(value.searchVariants) ? value.searchVariants : []).filter(isRecord).map((item) => ({
      query: str(item.query) ?? '',
      lang: str(item.lang) ?? '',
      kind: str(item.kind) ?? '',
      cardsRead: num(item.cardsRead),
      collected: num(item.collected),
    })),
    searchRounds: (Array.isArray(value.searchRounds) ? value.searchRounds : []).filter(isRecord).map((item) => ({
      query: str(item.query) ?? '',
      lang: str(item.lang) ?? '',
      kind: str(item.kind) ?? '',
      cardsRead: num(item.cardsRead),
      collected: num(item.collected),
    })),
    searchHitCounts: isRecord(value.searchHitCounts)
      ? Object.fromEntries(Object.entries(value.searchHitCounts).filter(([, count]) => typeof count === 'number' && Number.isFinite(count) && count >= 0))
      : {},
    blockedReason: str(value.blockedReason),
    blockedLabel: str(value.blockedLabel),
    notice: str(value.notice),
    quota: {
      used: num(isRecord(value.quota) ? value.quota.used : 0),
      limit: num(isRecord(value.quota) ? value.quota.limit : 0),
    },
    records: (Array.isArray(value.records) ? value.records : []).filter(isRecord).map((item) => ({
      profileUrl: str(item.profileUrl) ?? '',
      fullName: str(item.fullName),
      headline: str(item.headline),
      currentTitle: str(item.currentTitle),
      currentCompany: str(item.currentCompany),
      location: str(item.location),
      presentConfirmed: item.presentConfirmed === true,
      collectedAt: str(item.collectedAt),
    })),
    log: (Array.isArray(value.log) ? value.log : []).filter(isRecord).map((item) => ({
      at: str(item.at) ?? '',
      step: str(item.step),
      status: str(item.status),
      note: str(item.note),
    })),
  }
}

export interface CollectorClient {
  getState(): Promise<CollectorState>
  /**
   * keyword 非空时，service worker 会先把目标 LinkedIn 标签页导航到搜索结果页
   * 再开始采集（见 service-worker.js 的 AIVOYA_TASK_START 处理）；留空则不带
   * 这个字段，维持「采集当前页面」的原有行为。
   */
  start(targetCount: number, keyword?: string): Promise<CollectorState>
  pause(): Promise<CollectorState>
  resume(): Promise<CollectorState>
  stop(): Promise<CollectorState>
}

export function createCollectorClient(transport: CollectorTransport): CollectorClient {
  const call = async (message: Record<string, unknown>) => {
    try { return normalizeCollectorState(await transport(message)) } catch { return IDLE_COLLECTOR_STATE }
  }
  return {
    getState: () => call({ type: 'AIVOYA_GET_STATE' }),
    start: (targetCount, keyword) => call({ type: 'AIVOYA_TASK_START', input: { targetCount, ...(keyword ? { keyword } : {}) } }),
    pause: () => call({ type: 'AIVOYA_TASK_PAUSE' }),
    resume: () => call({ type: 'AIVOYA_TASK_RESUME' }),
    stop: () => call({ type: 'AIVOYA_TASK_STOP' }),
  }
}

/** 每秒轮询调度器状态。client 为 null 时保持 IDLE，不假装有数据。 */
export function useCollectorState(client: CollectorClient | null, intervalMs = 1_000) {
  const [state, setState] = useState<CollectorState>(IDLE_COLLECTOR_STATE)
  const alive = useRef(true)

  const apply = useCallback((next: CollectorState) => { if (alive.current) setState(next) }, [])

  useEffect(() => {
    alive.current = true
    if (!client) return () => { alive.current = false }
    void client.getState().then(apply)
    const timer = setInterval(() => { void client.getState().then(apply) }, intervalMs)
    return () => { alive.current = false; clearInterval(timer) }
  }, [client, intervalMs, apply])

  return { state, apply }
}

const STATUS_LABELS: Record<CollectorStatus, string> = {
  IDLE: '等待开始', RUNNING: '正在采集', PAUSED: '已暂停',
  BLOCKED: '需要人工处理', COMPLETED: '已完成', STOPPED: '已停止',
}

export function collectorStatusLabel(status: CollectorStatus): string {
  return STATUS_LABELS[status] ?? status
}

/**
 * 把调度器状态并进 runtime 快照，让既有的 buildWorkbenchView 直接吃到真实数据。
 * 没有任务时返回空补丁，保持面板原来的诚实空状态。
 */
export function collectorRuntimePatch(state: CollectorState): Record<string, unknown> {
  if (state.status === 'IDLE' && state.records.length === 0) return {}
  return {
    status: state.status === 'STOPPED' ? 'CANCELLED' : state.status,
    taskId: state.status === 'IDLE' ? null : 'extension-task',
    counts: {
      target: state.counts.target,
      discovered: state.counts.completed + state.counts.failed,
      completed: state.counts.completed,
      failed: state.counts.failed,
      blocked: state.counts.blocked,
      visitedProfiles: state.visitedProfiles,
    },
    ...(state.searchIntent ? { searchIntent: state.searchIntent } : {}),
    ...(state.searchVariants.length > 0 ? { searchVariants: state.searchVariants } : {}),
    ...(state.searchRounds.length > 0 ? { searchRounds: state.searchRounds } : {}),
    ...(Object.keys(state.searchHitCounts).length > 0 ? { searchHitCounts: state.searchHitCounts } : {}),
    // 任务跑完后 currentStepLabel 会被清空；「等待下一步」是进行时用语，
    // 结束态还挂着会和下面「已结束」的收尾文案对不上，换成明确的收尾态。
    currentOperatorLabel: state.currentStepLabel
      ?? ((state.status === 'COMPLETED' || state.status === 'STOPPED') ? '任务已结束' : '等待下一步'),
    blockedReason: [state.blockedLabel, state.notice].filter(Boolean).join(' · ') || null,
    currentContact: state.currentProfileUrl ? { fullName: latestName(state) ?? state.currentProfileUrl } : null,
    currentRecord: state.records.length > 0 ? recordToRuntime(state.records[0]) : null,
    recentResults: state.records.map(recordToRecent),
    // COMPLETED/STOPPED（面板侧显示为 CANCELLED）不能落回 'START'：那会让已经跑完的
    // 任务重新显示「下一步：填写条件并开始」，和进度条 100%、计数已完成互相矛盾。
    // RESULTS_CONTEXT 是 view-model.ts 里已有的「查看采集结果」文案，直接复用。
    safeNextStep: state.status === 'BLOCKED'
      ? 'USER_REVIEW'
      : state.status === 'RUNNING'
        ? 'CONTINUE'
        : (state.status === 'COMPLETED' || state.status === 'STOPPED')
          ? 'RESULTS_CONTEXT'
          : 'START',
  }
}

function latestName(state: CollectorState): string | null {
  const match = state.records.find((record) => record.profileUrl === state.currentProfileUrl)
  return match?.fullName ?? null
}

function recordToRuntime(record: CollectorRecord): Record<string, unknown> {
  return {
    fullName: record.fullName ?? null,
    title: record.currentTitle ?? null,
    companyName: record.currentCompany ?? null,
    linkedinUrl: record.profileUrl,
    sourceUrl: record.profileUrl,
    collectedAt: record.collectedAt ?? null,
  }
}

function recordToRecent(record: CollectorRecord): Record<string, unknown> {
  return {
    recordId: record.profileUrl,
    fullName: record.fullName ?? null,
    title: record.currentTitle ?? null,
    companyName: record.currentCompany ?? null,
    linkedinUrl: record.profileUrl,
    sourceUrl: record.profileUrl,
    collectedAt: record.collectedAt ?? null,
    status: record.presentConfirmed ? '在职已确认' : '已保存',
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}
