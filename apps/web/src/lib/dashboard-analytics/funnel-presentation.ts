import type { TranslationKey } from '@/i18n/types'

interface FunnelCopy {
  key: string
  label: string
  copySource?: string
}

const STAGE_KEYS: Record<string, { label: TranslationKey; definition: TranslationKey }> = {
  discovered: { label: 'dashboard.funnelStageDiscovered', definition: 'dashboard.funnelDefinitionDiscovered' },
  verified: { label: 'dashboard.funnelStageVerified', definition: 'dashboard.funnelDefinitionVerified' },
  reached: { label: 'dashboard.funnelStageReached', definition: 'dashboard.funnelDefinitionReached' },
  opened: { label: 'dashboard.funnelStageOpened', definition: 'dashboard.funnelDefinitionOpened' },
  replied: { label: 'dashboard.funnelStageReplied', definition: 'dashboard.funnelDefinitionReplied' },
  inquiry: { label: 'dashboard.funnelStageInquiry', definition: 'dashboard.funnelDefinitionInquiry' },
  deal: { label: 'dashboard.funnelStageDeal', definition: 'dashboard.funnelDefinitionDeal' },
}

// Only the fixed-label producers mark these records. A known key or matching
// Chinese text alone does not make a caller's label app-authored UI copy.
export function funnelStageLabel(stage: FunnelCopy, t: (key: TranslationKey) => string): string {
  const standard = stage.copySource === 'dashboard_funnel' || stage.copySource === 'analytics_funnel'
  return standard && Object.hasOwn(STAGE_KEYS, stage.key) ? t(STAGE_KEYS[stage.key].label) : stage.label
}

export function dashboardFunnelDefinition(stage: FunnelCopy & { definition: string }, t: (key: TranslationKey) => string): string {
  return stage.copySource === 'dashboard_funnel' && Object.hasOwn(STAGE_KEYS, stage.key)
    ? t(STAGE_KEYS[stage.key].definition)
    : stage.definition
}
