/**
 * Aivoya 共享业务组件统一导出（design.md §7）。
 * 页面代理一律从这里引入，不要重复造轮子。
 */
export { StatCard } from './StatCard'
export { VerificationBadge } from './VerificationBadge'
export { ScoreTrio } from './ScoreTrio'
export type { TrioScores } from './ScoreTrio'
export { EvidenceChip, DEFAULT_EVIDENCE } from './EvidenceChip'
export type { EvidenceItem } from './EvidenceChip'
export { AgentAvatar } from './AgentAvatar'
export type { AgentStatus } from './AgentAvatar'
export { FunnelChart } from './FunnelChart'
export { WorldMapPanel } from './WorldMapPanel'
export { PageHeader } from './PageHeader'
export { FilterBar } from './FilterBar'
export type { FilterChip } from './FilterBar'
export { EmptyState } from './EmptyState'
export { ChannelIcon } from './ChannelIcon'
export { ScoreBar } from './ScoreBar'
export { scoreColor } from './score-color'
export { SectionCard } from './SectionCard'
export { useCountUp } from './useCountUp'
export { DemoBadge } from './DemoBadge'
