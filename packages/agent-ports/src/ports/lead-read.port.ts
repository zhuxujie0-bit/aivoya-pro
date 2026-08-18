import { z } from 'zod'

import { PortError, definePort } from '../port-contract.js'

/**
 * Lead stages, taken verbatim from the lead store. The column is a plain string there with the
 * allowed values only in a trailing comment, so this is the first place they become enforceable.
 */
export const LEAD_STAGES = ['new', 'verified', 'qualified', 'in_campaign', 'disqualified'] as const

/**
 * Lead verification statuses. Note this is NOT the company verification set — Company uses
 * `unverified` where Lead uses `undeliverable`. They are one word apart and mean different things,
 * so the port keeps them separate rather than accepting either.
 */
export const LEAD_VERIFICATION_STATUSES = ['verified', 'risky', 'undeliverable', 'unknown'] as const

const requestSchema = z.object({
  leadId: z.string().min(1).max(256),
}).strict()

export type LeadReadRequest = z.infer<typeof requestSchema>

const ratio = z.number().finite().min(0).max(1)

const responseSchema = z.object({
  leadId: z.string().min(1),
  companyRef: z.string().min(1),
  contactRef: z.string().min(1).nullable(),
  stage: z.enum(LEAD_STAGES),
  verificationStatus: z.enum(LEAD_VERIFICATION_STATUSES),
  sourceRefs: z.array(z.string().min(1)).max(1_000),
  evidenceRefs: z.array(z.string().min(1)).max(1_000),
  currentScores: z.object({
    credibility: ratio.nullable(),
    maturity: ratio.nullable(),
    priority: ratio.nullable(),
  }).strict(),
  conversionProbability: ratio.nullable(),
  conversionState: z.enum(['uncalibrated', 'calibrated']),
  scoreUpdatedAt: z.string().nullable(),
  updatedAt: z.string(),
}).strict()

export type LeadReadResult = z.infer<typeof responseSchema>

function fail(): never {
  throw new PortError('PORT_INVALID_RESPONSE', false, 'lead.read')
}

/**
 * The store distinguishes "column is NULL" from "column absent from this projection"; the Agent
 * has no use for that distinction and every use for a single predictable shape. Both collapse to
 * null here, and the collapse happens once, at the boundary, rather than at every call site.
 */
function nullableRatio(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number') fail()
  return value
}

function stringList(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) fail()
  return value.map((entry) => {
    if (typeof entry !== 'string') fail()
    return entry
  })
}

function nullableString(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') fail()
  return value
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) fail()
  return value
}

/**
 * Reading a lead reaches no third party at all — the tool registry marks it `none`, and the data
 * lives in Aivoya's own store. It is here to prove the point: the Port layer is the Agent's whole
 * view of the outside, and "outside" includes Aivoya's own repositories, not just vendors. An
 * Agent that talked to a store directly for reads and through a Port for vendors would have two
 * boundaries to secure and two places for tenant checks to be forgotten.
 */
export const leadReadPort = definePort({
  portId: 'lead.read',
  requestVersion: 'lead.read/request/1',
  responseVersion: 'lead.read/response/1',
  requestSchema,
  responseSchema,
  parseResponse: (raw, request) => {
    const id = requiredString(raw.id)
    if (id !== request.leadId) {
      // A row that answers a different question is worse than no row: it looks like an answer.
      fail()
    }
    return {
      leadId: id,
      companyRef: requiredString(raw.companyId),
      contactRef: nullableString(raw.contactId),
      stage: raw.stage as LeadReadResult['stage'],
      verificationStatus: raw.verificationStatus as LeadReadResult['verificationStatus'],
      sourceRefs: stringList(raw.sourceIds),
      evidenceRefs: stringList(raw.evidenceIds),
      currentScores: {
        credibility: nullableRatio(raw.currentCredibilityScore),
        maturity: nullableRatio(raw.currentMaturityScore),
        priority: nullableRatio(raw.currentPriorityScore),
      },
      conversionProbability: nullableRatio(raw.conversionProbability),
      conversionState: raw.conversionState as LeadReadResult['conversionState'],
      scoreUpdatedAt: nullableString(raw.scoreUpdatedAt),
      updatedAt: requiredString(raw.updatedAt),
    }
  },
})
