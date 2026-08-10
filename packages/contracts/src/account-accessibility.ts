import { z } from 'zod'

import { qualificationFactStateSchema } from './qualification-v2-1.js'

const evidenceIdSchema = z.string().trim().min(1).max(256)
const dateTimeSchema = z.string().datetime({ offset: true })
const boundedRatioSchema = z.number().finite().min(0).max(1)
const impactSchema = z.enum(['HIGH', 'MEDIUM', 'LOW'])

export const accountAccessibilitySignalSchema = z.object({
  state: qualificationFactStateSchema,
  value: boundedRatioSchema.optional(),
  evidenceIds: z.array(evidenceIdSchema).max(100),
  explanation: z.string().trim().min(1).max(1_000),
  impact: impactSchema,
  suggestedEvidenceType: z.string().trim().min(1).max(128).optional(),
  derivation: z.object({
    ruleId: z.string().trim().min(1).max(128),
    inputEvidenceIds: z.array(evidenceIdSchema).max(100),
  }).strict().optional(),
  contradiction: z.object({
    evidenceIds: z.array(evidenceIdSchema).min(2).max(100),
    reason: z.string().trim().min(1).max(1_000),
  }).strict().optional(),
}).strict().superRefine((signal, context) => {
  if ((signal.state === 'OBSERVED' || signal.state === 'INFERRED') && signal.value === undefined) {
    context.addIssue({ code: 'custom', path: ['value'], message: `${signal.state} facts require a value` })
  }
  if ((signal.state === 'OBSERVED') && signal.evidenceIds.length === 0) {
    context.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'OBSERVED facts require evidence' })
  }
  if (signal.state === 'INFERRED' && signal.evidenceIds.length === 0 && !signal.derivation?.inputEvidenceIds.length) {
    context.addIssue({ code: 'custom', path: ['evidenceIds'], message: 'INFERRED facts require evidence or derivation evidence' })
  }
  if (signal.state === 'CONTRADICTED' && !signal.contradiction) {
    context.addIssue({ code: 'custom', path: ['contradiction'], message: 'CONTRADICTED facts require contradiction metadata' })
  }
})

const channelSchema = z.enum(['EMAIL', 'LINKEDIN', 'WHATSAPP', 'PHONE', 'GENERAL', 'OTHER'])

const contactSignalCollectionSchema = z.object({
  identity: accountAccessibilitySignalSchema,
  currentEmployment: accountAccessibilitySignalSchema,
  roleRelevance: accountAccessibilitySignalSchema,
  seniority: accountAccessibilitySignalSchema,
  decisionInfluence: accountAccessibilitySignalSchema,
  emailReachability: accountAccessibilitySignalSchema,
  linkedinReachability: accountAccessibilitySignalSchema,
  whatsappReachability: accountAccessibilitySignalSchema,
  zeroBounceVerification: accountAccessibilitySignalSchema,
  freshness: accountAccessibilitySignalSchema,
}).strict()

const contactSchema = z.object({
  id: z.string().trim().min(1).max(256),
  ...contactSignalCollectionSchema.shape,
}).strict()

const channelCoverageSignalSchema = z.object({
  channel: channelSchema,
  reachability: accountAccessibilitySignalSchema,
  suppression: accountAccessibilitySignalSchema,
}).strict()

const procurementSchema = z.object({
  procurementStakeholderDetected: accountAccessibilitySignalSchema,
  procurementContactCoverage: accountAccessibilitySignalSchema,
  channelBreadth: accountAccessibilitySignalSchema,
}).strict()

const frictionSchema = z.object({
  unsubscribe: accountAccessibilitySignalSchema,
  hardBounce: accountAccessibilitySignalSchema,
  complaint: accountAccessibilitySignalSchema,
  manualSuppression: accountAccessibilitySignalSchema,
  channelBlock: accountAccessibilitySignalSchema,
  suppressionHistory: z.array(
    z.object({
      key: z.string().trim().min(1).max(128),
      reason: z.string().trim().min(1).max(1_000),
    }).strict(),
  ).max(200),
}).strict()

const lockInSchema = z.object({
  incumbentDetected: accountAccessibilitySignalSchema,
  incumbentEvidenceFreshness: accountAccessibilitySignalSchema,
  incumbentSwitchingFriction: accountAccessibilitySignalSchema,
}).strict()

export const accountAccessibilityResultSchema = z.object({
  modelVersion: z.literal('account-accessibility/explicit-v1'),
  modelFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  tenantId: z.string().trim().min(1).max(128),
  companyId: z.string().trim().min(1).max(256),
  evaluatedAt: dateTimeSchema,
  contacts: z.array(contactSchema).max(100),
  reachableRelevantContacts: accountAccessibilitySignalSchema,
  channelCoverage: z.array(channelCoverageSignalSchema).max(20),
  procurementAccessibility: procurementSchema,
  approvedVendorFriction: frictionSchema,
  incumbentLockIn: lockInSchema,
  warnings: z.array(z.string().trim().min(1).max(1_000)),
}).strict()

export type AccountAccessibilityContact = z.infer<typeof contactSchema>
export type AccountAccessibilityResult = z.infer<typeof accountAccessibilityResultSchema>
export type AccountAccessibilitySignal = z.infer<typeof accountAccessibilitySignalSchema>
