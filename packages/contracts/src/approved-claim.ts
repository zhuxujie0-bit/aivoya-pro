import { z } from 'zod'

/**
 * The approved-claim library: the only place a Skill may take wording from when it needs to say
 * something factual to a buyer.
 *
 * This existed in the first product rule book as a required list of claim IDs and was dropped in the
 * v2.2 revision without replacement. Everything downstream kept saying it "cites approved copy",
 * with nothing to cite. Rebuilt here as its own artifact rather than a board inside the rule book,
 * because a claim's approval has its own life: a human approves this exact wording, for this long,
 * on this evidence, and that clock runs independently of any rule book version.
 *
 * Deliberately not frozen. The shape is up for review before it is treated as settled.
 */

const identifierSchema = z.string().trim().min(1).max(256)
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/, 'must be a lowercase SHA-256 hex digest')
const dateTimeSchema = z.string().datetime()

/**
 * What kind of thing the wording asserts. A Skill picking copy for a certification question must
 * not be handed a capacity claim, and a verifier must be able to say the two do not match.
 */
export const approvedClaimScopeSchema = z.enum([
  'certification',
  'capability',
  'performance',
  'capacity',
  'commercial',
  'customer-reference',
  'general',
])

export type ApprovedClaimScope = z.infer<typeof approvedClaimScopeSchema>

/** Who approved this wording, and the review record that proves a person did it. */
export const claimApprovalRecordSchema = z.object({
  reviewRecordId: identifierSchema,
  approvedBy: identifierSchema,
  approvedAt: dateTimeSchema,
}).strict()

export const approvedClaimSchema = z.object({
  schemaVersion: z.literal('approved-claim/v1'),
  id: identifierSchema,
  tenantId: z.string().uuid(),
  productId: identifierSchema,
  /** The exact wording that was approved. Nothing else may be sent in its name. */
  text: z.string().min(1).max(2_000).refine(
    (text) => text.trim().length > 0,
    'approved wording must contain a non-whitespace character',
  ),
  textFingerprint: sha256Schema,
  scope: approvedClaimScopeSchema,
  status: z.enum(['approved', 'revoked', 'superseded']),
  supersededBy: identifierSchema.optional(),
  approval: claimApprovalRecordSchema,
  validFrom: dateTimeSchema,
  /**
   * Required, with no open-ended option on purpose. An approval that never expires is a permanent
   * licence to keep saying something after the evidence behind it has moved on, and that is the
   * exact failure this library exists to prevent. Renewal is a decision someone has to make again.
   */
  validUntil: dateTimeSchema,
  /** A claim with no evidence is a marketing sentence, so at least one is required. */
  supportingEvidenceIds: z.array(identifierSchema).min(1).max(100),
}).strict().superRefine((claim, context) => {
  if (Date.parse(claim.validUntil) <= Date.parse(claim.validFrom)) {
    context.addIssue({ code: 'custom', path: ['validUntil'], message: 'an approval window must have width' })
  }
  if (Date.parse(claim.approval.approvedAt) > Date.parse(claim.validFrom)) {
    context.addIssue({ code: 'custom', path: ['validFrom'], message: 'a claim cannot be valid before it was approved' })
  }
  if (claim.status === 'superseded' && !claim.supersededBy) {
    context.addIssue({ code: 'custom', path: ['supersededBy'], message: 'a superseded claim must name what replaced it' })
  }
  if (claim.status !== 'superseded' && claim.supersededBy) {
    context.addIssue({ code: 'custom', path: ['supersededBy'], message: 'only a superseded claim names a successor' })
  }
})

export type ApprovedClaim = z.infer<typeof approvedClaimSchema>

export const approvedClaimLibrarySchema = z.object({
  schemaVersion: z.literal('approved-claim-library/v1'),
  tenantId: z.string().uuid(),
  productId: identifierSchema,
  claims: z.array(approvedClaimSchema).max(1_000),
}).strict().superRefine((library, context) => {
  const seen = new Set<string>()
  library.claims.forEach((claim, index) => {
    if (seen.has(claim.id)) {
      context.addIssue({ code: 'custom', path: ['claims', index, 'id'], message: 'claim IDs must be distinct' })
    }
    seen.add(claim.id)
    if (claim.tenantId !== library.tenantId) {
      context.addIssue({ code: 'custom', path: ['claims', index, 'tenantId'], message: 'claim tenant must match the library tenant' })
    }
    if (claim.productId !== library.productId) {
      context.addIssue({ code: 'custom', path: ['claims', index, 'productId'], message: 'claim product must match the library product' })
    }
  })
})

export type ApprovedClaimLibrary = z.infer<typeof approvedClaimLibrarySchema>

/** Why a claim may not be used right now. Every rejection names one of these. */
export const claimUnusableReasonSchema = z.enum([
  'REVOKED',
  'SUPERSEDED',
  'APPROVAL_NOT_YET_IN_EFFECT',
  'APPROVAL_WINDOW_CLOSED',
  'SUPPORTING_EVIDENCE_EXPIRED',
  'SUPPORTING_EVIDENCE_INVALID',
  'SUPPORTING_EVIDENCE_MISSING',
  'INVALID_APPROVAL_WINDOW',
  'INVALID_WORDING_FINGERPRINT',
  'WRONG_TENANT',
  'WRONG_PRODUCT',
  'NOT_IN_LIBRARY',
])

export type ClaimUnusableReason = z.infer<typeof claimUnusableReasonSchema>
