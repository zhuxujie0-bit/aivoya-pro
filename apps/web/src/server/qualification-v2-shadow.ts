import { createHash } from 'node:crypto'

import { evaluateQualificationV2 } from '@aivoya/buyer-qualification'
import {
  qualificationV2ShadowComparisonSchema,
  type QualificationV2Evidence,
  type QualificationV2Input,
  type QualificationV2ShadowComparison,
} from '@aivoya/contracts'

import type { BuyerOpportunityScoreResult } from '../lib/buyer-intelligence/scoring'
import type { LeadScoreResult } from './crm/lead-scoring'
import type { LeadScores } from './search-leads-api'

export interface QualificationV2ShadowInput {
  qualificationInput: QualificationV2Input
  buyerIntelligence?: BuyerOpportunityScoreResult
  searchLead?: LeadScores
  crm?: LeadScoreResult
}

export function compareQualificationV2Shadow(
  input: QualificationV2ShadowInput,
): QualificationV2ShadowComparison {
  const qualificationV2 = evaluateQualificationV2(input.qualificationInput)
  const buyerIntelligence = input.buyerIntelligence
    ? {
        modelVersion: input.buyerIntelligence.modelVersion,
        opportunityScore: input.buyerIntelligence.opportunityScore,
        confidenceScore: input.buyerIntelligence.confidenceScore,
        recommendedAction: input.buyerIntelligence.recommendedAction,
      }
    : null
  const searchLead = input.searchLead
    ? {
        credibility: input.searchLead.credibility,
        maturity: input.searchLead.maturity,
        priority: input.searchLead.priority,
        reasons: [...input.searchLead.reasons],
      }
    : null
  const crm = input.crm
    ? {
        ruleVersion: input.crm.ruleVersion,
        credibility: input.crm.credibility,
        maturity: input.crm.maturity,
        priority: input.crm.priority,
      }
    : null

  return qualificationV2ShadowComparisonSchema.parse({
    mode: 'READ_ONLY_SHADOW',
    legacy: { buyerIntelligence, searchLead, crm },
    qualificationV2,
    differences: {
      buyerIntelligenceOverallDelta: buyerIntelligence
        ? round(qualificationV2.overall - buyerIntelligence.opportunityScore)
        : null,
      searchLeadPriorityDelta: searchLead
        ? round(qualificationV2.overall - searchLead.priority)
        : null,
      crmPriorityDelta: crm?.priority === null || crm?.priority === undefined
        ? null
        : round(qualificationV2.overall - crm.priority),
      decisionSummary: [
        ...(buyerIntelligence
          ? [`buyer_intelligence:${buyerIntelligence.recommendedAction} -> qualification_v2:${qualificationV2.decision}`]
          : []),
        ...(searchLead
          ? [`search_lead:priority=${searchLead.priority} -> qualification_v2:overall=${qualificationV2.overall}`]
          : []),
        ...(crm?.priority === null || crm?.priority === undefined
          ? []
          : [`crm:priority=${crm.priority} -> qualification_v2:overall=${qualificationV2.overall}`]),
      ],
    },
    missingEvidenceWarnings: qualificationV2.warnings.filter((warning) =>
      warning === 'contact_evidence_missing'
      || warning.startsWith('evidence_references_missing:')
      || warning.startsWith('evidence_expired:')),
  })
}

export interface LegacyLeadEvidenceInput {
  id?: string
  providerId: string
  sourceId: string
  claim: string
  capturedAt: string
  observedAt?: string
  expiresAt?: string
  confidence: number
  critical?: boolean
}

/**
 * Creates read-only evidence references for repository-scoped legacy rows.
 * A generated legacy-scoped ID is explicitly non-canonical and must not be
 * persisted as a replacement for a future PostgreSQL evidence identifier.
 */
export function adaptLegacyLeadEvidence(input: {
  tenantId: string
  evidence: readonly LegacyLeadEvidenceInput[]
}): QualificationV2Evidence[] {
  return input.evidence.map((legacy) => ({
    id: legacy.id?.trim() || legacyScopedId(input.tenantId, legacy),
    tenantId: input.tenantId,
    referenceKind: legacy.id?.trim() ? 'canonical' : 'legacy_scoped',
    sourceType: sourceTypeForProvider(legacy.providerId),
    sourceId: legacy.sourceId,
    claim: legacy.claim,
    capturedAt: legacy.capturedAt,
    ...(legacy.observedAt === undefined ? {} : { observedAt: legacy.observedAt }),
    ...(legacy.expiresAt === undefined ? {} : { expiresAt: legacy.expiresAt }),
    confidence: legacy.confidence,
    critical: legacy.critical ?? false,
  }))
}

function sourceTypeForProvider(providerId: string): QualificationV2Evidence['sourceType'] {
  const provider = providerId.trim().toLowerCase()
  if (provider === 'importyeti') return 'trade'
  if (provider === 'outscraper' || provider === 'google' || provider === 'google-maps') return 'public_business'
  if (provider === 'apollo' || provider === 'linkedin') return 'contact_provider'
  if (provider === 'zerobounce' || provider === 'email-verifier') return 'email_verifier'
  if (provider === 'manual' || provider === 'human') return 'human'
  return 'public_web'
}

function legacyScopedId(tenantId: string, evidence: LegacyLeadEvidenceInput): string {
  const fingerprint = JSON.stringify({
    tenantId,
    providerId: evidence.providerId,
    sourceId: evidence.sourceId,
    claim: evidence.claim,
    capturedAt: evidence.capturedAt,
  })
  return `legacy-scoped:${createHash('sha256').update(fingerprint).digest('hex')}`
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}
