export type SearchJobProgressPhase =
  | 'analyzing'
  | 'planning'
  | 'discovering'
  | 'verifying'
  | 'deduplicating'
  | 'scoring'
  | 'completed'
  | 'failed'

export interface SearchJobProgressSnapshot {
  phase: SearchJobProgressPhase
  discovered: number
  unique: number
  processed: number
  target: number
  estimatedRemainingSeconds: number
  updatedAt: string
  providers: readonly {
    providerId: string
    status: 'running' | 'completed' | 'failed'
    raw: number
    unique: number
  }[]
}

export interface LiveSearchProgressView {
  activeStep: number
  primary: string
  secondary: string
  detail: string
}

const PHASE_VIEWS: Record<SearchJobProgressPhase, { activeStep: number; label: string }> = {
  analyzing: { activeStep: 0, label: '正在解析搜索需求' },
  planning: { activeStep: 1, label: '正在生成检索式' },
  discovering: { activeStep: 2, label: '正在并行搜索数据源' },
  verifying: { activeStep: 3, label: '正在核验公司资料与联系人' },
  deduplicating: { activeStep: 3, label: '正在去重与补全公司画像' },
  scoring: { activeStep: 4, label: '正在计算匹配度' },
  completed: { activeStep: 4, label: '搜索已完成' },
  failed: { activeStep: 4, label: '搜索未完成' },
}

const PROVIDER_NAMES: Record<string, string> = {
  outscraper: 'Outscraper',
  apollo: 'Apollo',
  importyeti: 'ImportYeti',
}

export function liveSearchProgressView(
  progress: SearchJobProgressSnapshot,
  now: Date = new Date(),
): LiveSearchProgressView {
  const phase = PHASE_VIEWS[progress.phase]
  const remaining = remainingSeconds(progress, now)
  const providerSummary = progress.providers
    .filter((provider) => provider.raw > 0 || provider.status === 'running')
    .map((provider) => providerLabel(provider))
    .join(' · ')
  const detail = providerSummary ? `${phase.label} · ${providerSummary}` : phase.label
  const waitingProvider = progress.providers.find((provider) => provider.status === 'running')

  return {
    activeStep: phase.activeStep,
    primary: `已发现 ${progress.discovered} · 已去重 ${progress.unique}`,
    secondary: progress.phase === 'completed'
      ? '搜索完成'
      : progress.phase === 'failed'
        ? '搜索未完成'
        : remaining === 0
          ? `正在等待 ${PROVIDER_NAMES[waitingProvider?.providerId ?? ''] ?? '当前数据源'} 返回`
        : `预计剩余 ~${formatSeconds(remaining)}`,
    detail,
  }
}

function providerLabel(provider: SearchJobProgressSnapshot['providers'][number]): string {
  const name = PROVIDER_NAMES[provider.providerId] ?? provider.providerId
  if (provider.status === 'running') return `${name} 搜索中`
  if (provider.status === 'failed') return `${name} 未响应`
  return `${name} ${provider.raw}`
}

function remainingSeconds(progress: SearchJobProgressSnapshot, now: Date): number {
  if (progress.phase === 'completed' || progress.phase === 'failed') return 0
  const updatedAt = new Date(progress.updatedAt).getTime()
  const elapsed = Number.isFinite(updatedAt)
    ? Math.max(0, Math.floor((now.getTime() - updatedAt) / 1000))
    : 0
  return Math.max(0, progress.estimatedRemainingSeconds - elapsed)
}

function formatSeconds(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}
