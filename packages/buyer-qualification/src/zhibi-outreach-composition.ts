/**
 * Composing a first-contact message.
 *
 * Nothing in the system produced the message plan that the drafting Skill consumes. Paragraphs,
 * subject lines and template choices existed only in test fixtures, so "writing" had no owner and
 * three Skills that claim to cite approved copy had nothing to cite.
 *
 * The block shape the Skill already audits settles what writing means here: every block declares
 * whether its words came from a versioned template or from an approved claim. There is no third
 * option, and no room for prose that came from neither. So this composes by selecting and slotting.
 * Factual sentences come either from approved claim wording or from a fingerprint-bound approved
 * template. Both sources pass review before this function receives them; this function authors
 * neither one.
 *
 * The consequence is that it can and does refuse. With no approved wording that speaks to the
 * buyer's need, there is no honest offer to make, and silence is the correct output. Writing
 * something plausible instead is the failure this step exists to prevent.
 */

import { createHash, verify } from 'node:crypto'

export type ComposedBlockKind = 'GREETING' | 'CONTEXT' | 'PROOF' | 'CALL_TO_ACTION'
export type ComposedBlockProvenance = 'VERSIONED_TEMPLATE' | 'APPROVED_CLAIM'

export interface ComposedBlock {
  blockId: string
  kind: ComposedBlockKind
  text: string
  provenance: ComposedBlockProvenance
  claimIds: string[]
  evidenceIds: string[]
}

/** An approved claim, reduced to what composing needs. Resolving usability happens upstream. */
export interface ComposableClaim {
  claimId: string
  text: string
  scope: string
  evidenceIds: string[]
}

export interface OutreachTemplate {
  id: string
  version: string
  subject: string
  greeting: string
  contextLead: string
  callToAction: string
  fingerprint: string
  approval: {
    reviewRecordId: string
    approvedBy: string
    approvedAt: string
    contentFingerprint: string
    reviewerType: 'HUMAN'
    authenticated: true
    authenticationEvidenceId: string
    signature: {
      algorithm: 'Ed25519'
      keyId: string
      value: string
    }
  }
}

export interface TemplateApprovalTrust {
  /** Public keys come from deployment configuration, never from the template or its caller data. */
  approvalPublicKeys: ReadonlyMap<string, string>
}

export interface OutreachBuyer {
  companyName: string
  country?: string
  /** What this buyer needs, and the evidence that says so. Without it there is nothing to open on. */
  matchedNeed?: {
    key: string
    statement: string
    evidenceIds: string[]
  }
}

export interface OutreachCompositionInput {
  /** Settled from the recipient upstream. An unsettled language is a stop, not a default. */
  language: string
  buyer: OutreachBuyer
  seller: { companyName: string }
  claims: ComposableClaim[]
  template: OutreachTemplate
}

export type OutreachCompositionStopReason =
  | 'NO_LANGUAGE'
  | 'NO_MATCHED_NEED'
  | 'NO_SUPPORTING_CLAIM'
  | 'TEMPLATE_NOT_APPROVED'
  | 'TEMPLATE_SLOT_UNFILLED'

export interface OutreachCompositionStopped {
  status: 'STOPPED'
  reasonCode: OutreachCompositionStopReason
  detail: string
}

export interface OutreachCompositionComposed {
  status: 'COMPOSED'
  language: string
  subject: string
  blocks: ComposedBlock[]
  usedClaimIds: string[]
  templateId: string
  templateVersion: string
  /** Evidence behind every claim used, plus the evidence behind the buyer need it opens on. */
  evidenceIds: string[]
}

export type OutreachComposition = OutreachCompositionComposed | OutreachCompositionStopped

export function composeOutreachBlocks(input: OutreachCompositionInput, trust: TemplateApprovalTrust): OutreachComposition {
  const approval = input.template.approval
  const computedFingerprint = templateFingerprint(input.template)
  if (
    !validTemplateApproval(approval, computedFingerprint, trust)
    || input.template.fingerprint !== computedFingerprint
  ) {
    return stop(
      'TEMPLATE_NOT_APPROVED',
      'The template has no complete approval record or its text does not match the approved fingerprint.',
    )
  }

  const language = input.language.trim()
  if (!language) {
    return stop('NO_LANGUAGE', 'No language was settled for this recipient.')
  }

  const need = input.buyer.matchedNeed
  if (!need || !need.statement.trim()) {
    return stop('NO_MATCHED_NEED', 'This buyer has no matched need, so there is nothing to open on.')
  }

  // Pick the approved wording that speaks to this need. Nothing that speaks to it means there is no
  // honest offer to make here.
  const supporting = [...input.claims]
    .filter((claim) => claim.scope === need.key)
    .sort((left, right) => compareCodeUnits(left.claimId, right.claimId))
  const proof = supporting[0]
  if (!proof) {
    return stop(
      'NO_SUPPORTING_CLAIM',
      `No approved claim covers "${need.key}", so nothing can be offered against this need.`,
    )
  }

  const slots = {
    buyerCompany: input.buyer.companyName.trim(),
    sellerCompany: input.seller.companyName.trim(),
    need: need.statement.trim(),
    country: input.buyer.country?.trim() ?? '',
  }

  const subject = fill(input.template.subject, slots)
  const greeting = fill(input.template.greeting, slots)
  const context = fill(input.template.contextLead, slots)
  const callToAction = fill(input.template.callToAction, slots)

  for (const [label, text] of [['subject', subject], ['greeting', greeting], ['context', context], ['call to action', callToAction]] as const) {
    if (text === undefined) {
      // A template with an unfilled hole in it goes out reading "Hello {{buyerCompany}} team".
      // Stopping is the only honest option; there is no sensible value to invent.
      return stop('TEMPLATE_SLOT_UNFILLED', `The ${label} has a placeholder with nothing to put in it.`)
    }
  }

  const blocks: ComposedBlock[] = [
    {
      blockId: 'greeting',
      kind: 'GREETING',
      text: greeting!,
      provenance: 'VERSIONED_TEMPLATE',
      claimIds: [],
      evidenceIds: [],
    },
    {
      blockId: 'context',
      kind: 'CONTEXT',
      text: context!,
      provenance: 'VERSIONED_TEMPLATE',
      claimIds: [],
      evidenceIds: [...need.evidenceIds].sort(compareCodeUnits),
    },
    {
      // Word for word. Anything else is a rewrite nobody approved.
      blockId: 'proof',
      kind: 'PROOF',
      text: proof.text,
      provenance: 'APPROVED_CLAIM',
      claimIds: [proof.claimId],
      evidenceIds: [...proof.evidenceIds].sort(compareCodeUnits),
    },
    {
      blockId: 'call-to-action',
      kind: 'CALL_TO_ACTION',
      text: callToAction!,
      provenance: 'VERSIONED_TEMPLATE',
      claimIds: [],
      evidenceIds: [],
    },
  ]

  return {
    status: 'COMPOSED',
    language,
    subject: subject!,
    blocks,
    usedClaimIds: [proof.claimId],
    templateId: input.template.id,
    templateVersion: input.template.version,
    evidenceIds: [...new Set([...need.evidenceIds, ...proof.evidenceIds])].sort(compareCodeUnits),
  }
}

/**
 * The digest a template carries so that changing its words invalidates its approval.
 *
 * Exported because whoever approves a template has to be able to compute it — without that there is
 * no way to produce an approved template at all, and the gate below could only ever refuse. The test
 * for this module had already written a second copy of it for exactly that reason, which is the
 * shape of the problem: two implementations of one digest is a mismatch waiting to happen.
 */
export function templateFingerprint(template: Pick<OutreachTemplate, 'id' | 'version' | 'subject' | 'greeting' | 'contextLead' | 'callToAction'>): string {
  const text = [template.id, template.version, template.subject, template.greeting, template.contextLead, template.callToAction]
  return createHash('sha256').update(JSON.stringify(text)).digest('hex')
}

type TemplateApprovalSignedFields = Pick<OutreachTemplate['approval'], 'reviewRecordId' | 'approvedBy' | 'approvedAt' | 'contentFingerprint' | 'reviewerType' | 'authenticated' | 'authenticationEvidenceId'>

/** Exact bytes the trusted human-review boundary signs after it authenticates the reviewer. */
export function templateApprovalPayload(approval: TemplateApprovalSignedFields): string {
  return JSON.stringify([
    approval.reviewRecordId,
    approval.approvedBy,
    approval.approvedAt,
    approval.contentFingerprint,
    approval.reviewerType,
    approval.authenticated,
    approval.authenticationEvidenceId,
  ])
}

/**
 * The one verification of a human approval record: shape, fingerprint binding and Ed25519
 * signature against deployment-configured keys. Exported because the registered content path
 * (`composeZhibiContent`) must run the same check on the template and the claim bundle it
 * receives — a second implementation of this check is a mismatch waiting to happen.
 */
export function validTemplateApproval(approval: OutreachTemplate['approval'] | undefined, contentFingerprint: string, trust: TemplateApprovalTrust): boolean {
  if (!approval || typeof approval !== 'object') return false
  if (typeof approval.reviewRecordId !== 'string' || !approval.reviewRecordId.trim()) return false
  if (typeof approval.approvedBy !== 'string' || !approval.approvedBy.trim()) return false
  if (typeof approval.approvedAt !== 'string' || !isTimestamp(approval.approvedAt)) return false
  if (approval.reviewerType !== 'HUMAN' || approval.authenticated !== true) return false
  if (typeof approval.authenticationEvidenceId !== 'string' || !approval.authenticationEvidenceId.trim()) return false
  if (!/^[a-f0-9]{64}$/.test(approval.contentFingerprint) || approval.contentFingerprint !== contentFingerprint) return false
  if (approval.signature?.algorithm !== 'Ed25519' || typeof approval.signature.keyId !== 'string' || !approval.signature.keyId.trim()) return false
  if (typeof approval.signature.value !== 'string' || !isCanonicalBase64(approval.signature.value)) return false
  const publicKey = trust.approvalPublicKeys.get(approval.signature.keyId)
  if (!publicKey) return false
  try {
    if (!verify(null, Buffer.from(templateApprovalPayload(approval)), publicKey, Buffer.from(approval.signature.value, 'base64'))) return false
  } catch {
    return false
  }
  return Date.parse(approval.approvedAt) <= Date.now()
}

function isCanonicalBase64(value: string): boolean {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return false
  return Buffer.from(value, 'base64').toString('base64') === value
}

function isTimestamp(value: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value)
  if (!parts) return false
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return false
  const offsetMinutes = parts[7] === 'Z'
    ? 0
    : (parts[8] === '+' ? 1 : -1) * (Number(parts[9]) * 60 + Number(parts[10]))
  const local = new Date(timestamp + offsetMinutes * 60_000)
  return local.getUTCFullYear() === Number(parts[1])
    && local.getUTCMonth() + 1 === Number(parts[2])
    && local.getUTCDate() === Number(parts[3])
    && local.getUTCHours() === Number(parts[4])
    && local.getUTCMinutes() === Number(parts[5])
    && local.getUTCSeconds() === Number(parts[6])
}

/** Fill a template's placeholders, or return undefined if any of them has nothing to put in it. */
function fill(template: string, slots: Record<string, string>): string | undefined {
  let unfilled = false
  const filled = template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    const value = slots[name]
    if (!value) {
      unfilled = true
      return ''
    }
    return value
  })
  return unfilled ? undefined : filled
}

function stop(reasonCode: OutreachCompositionStopReason, detail: string): OutreachCompositionStopped {
  return { status: 'STOPPED', reasonCode, detail }
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
