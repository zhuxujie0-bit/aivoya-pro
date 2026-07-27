import {
  createBuyerCampaignHandoff,
  estimateBuyerSearchUsage,
  generateBuyerEnrichmentPack,
  generateBuyerOutreach,
  loadBuyerTradeProfile,
  type BuyerCampaignHandoffPayload,
  type BuyerEnrichmentPackClientResult,
  type BuyerIntelligenceClientConfig,
  type BuyerOutreachClientResult,
  type BuyerSearchUsageEstimateResult,
  type BuyerTradeProfileClientResult,
} from '@/lib/buyer-intelligence'

export type BuyerConnectedWorkflowMode = 'backend_api' | 'local_demo'
export type { BuyerSearchUsageEstimateResult } from '@/lib/buyer-intelligence'

export interface BuyerConnectedWorkflowResult {
  mode: BuyerConnectedWorkflowMode
}

export type BuyerLeadVerificationResult =
  | {
    mode: 'backend_api'
    tradeProfile: BuyerTradeProfileClientResult['tradeProfile']
    enrichmentPack: BuyerEnrichmentPackClientResult['enrichmentPack']
  }
  | {
    mode: 'local_demo'
    tradeProfile?: undefined
    enrichmentPack?: undefined
  }

export type BuyerCampaignDraftResult =
  | {
    mode: 'backend_api'
    outreach: BuyerOutreachClientResult['outreach']
    campaignHandoff: BuyerCampaignHandoffPayload
  }
  | {
    mode: 'local_demo'
    outreach?: undefined
    campaignHandoff?: undefined
  }

export function resolveConnectedBuyerApiBaseUrl(value: string | undefined): string {
  return value?.trim().replace(/\/+$/, '') ?? ''
}

export async function estimateSearchBeforeExecution(input: {
  query: string
  maxResults: number
  searchJobId: string
  config: BuyerIntelligenceClientConfig
}): Promise<BuyerSearchUsageEstimateResult | null> {
  if (!resolveConnectedBuyerApiBaseUrl(input.config.apiBaseUrl)) return null
  return estimateBuyerSearchUsage({
    query: input.query,
    maxResults: input.maxResults,
    searchJobId: input.searchJobId,
  }, input.config)
}

export async function prepareBuyerLeadVerification(input: {
  buyerId: string
  config: BuyerIntelligenceClientConfig
  onLocalSave: () => void
}): Promise<BuyerLeadVerificationResult> {
  if (!resolveConnectedBuyerApiBaseUrl(input.config.apiBaseUrl)) {
    input.onLocalSave()
    return { mode: 'local_demo' }
  }

  const [tradeProfileResult, enrichmentResult] = await Promise.all([
    loadBuyerTradeProfile({
      buyerId: input.buyerId,
      idempotencyKey: `trade-profile-${input.buyerId}`,
    }, input.config),
    generateBuyerEnrichmentPack({
      buyerId: input.buyerId,
      idempotencyKey: `enrichment-pack-${input.buyerId}`,
    }, input.config),
  ])
  input.onLocalSave()

  return {
    mode: 'backend_api',
    tradeProfile: tradeProfileResult.tradeProfile,
    enrichmentPack: enrichmentResult.enrichmentPack,
  }
}

export async function prepareBuyerCampaignDraft(input: {
  buyerId: string
  config: BuyerIntelligenceClientConfig
  onLocalSave: () => void
}): Promise<BuyerCampaignDraftResult> {
  if (!resolveConnectedBuyerApiBaseUrl(input.config.apiBaseUrl)) {
    input.onLocalSave()
    return { mode: 'local_demo' }
  }

  const [outreachResult, handoffResult] = await Promise.all([
    generateBuyerOutreach({
      buyerId: input.buyerId,
      idempotencyKey: `outreach-${input.buyerId}`,
    }, input.config),
    createBuyerCampaignHandoff({
      buyerId: input.buyerId,
      idempotencyKey: `campaign-handoff-${input.buyerId}`,
    }, input.config),
  ])
  input.onLocalSave()

  return {
    mode: 'backend_api',
    outreach: outreachResult.outreach,
    campaignHandoff: handoffResult.handoff,
  }
}
