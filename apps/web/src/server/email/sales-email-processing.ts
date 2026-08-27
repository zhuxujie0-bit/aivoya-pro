import { createHash } from "node:crypto"

import {
  classifyAmbiguousSalesMail,
  type SalesMailAiEvidence,
  type SalesMailSemanticClassification,
} from "../ai/sales-mail-ai"
import type { InboundAiEnv } from "../inbound-email-ai"
import type { ParsedInboundEmail } from "../inbound-email-message"
import {
  EmailClassificationRepositoryError,
  type EmailClassificationDecisionRecord,
  type EmailIngestRecord,
  type RecordEmailClassificationDecisionInput,
  type ReserveEmailIngestInput,
} from "./email-classification-repository"
import { routeSalesMail, type SalesMailRoutingDecision } from "./sales-mail-router"
import { classifySalesMail } from "./sales-mail-rules"
import type { SalesMailCategory, SalesMailLinkage } from "./sales-mail-types"

interface MailboxIdentity {
  tenantId: string
  channelAccountId: string
  mailboxName: string
  uidValidity: string
  uid: string
  rfcMessageId: string
}

export interface SalesEmailClassificationContext {
  conversationId?: string
  internalDomains: readonly string[]
  linkage: SalesMailLinkage
  linkedCampaignSchedule?: {
    campaignId: string
    leadId: string
  }
}

export interface AcceptedSalesEmailContext {
  leadId: string | null
  messageId: string | null
  draftEligible: boolean
  draftExists: boolean
}

export interface SalesEmailProcessingRepository {
  findProcessed(identity: MailboxIdentity): Promise<boolean>
  findPendingUncertain(identity: Omit<MailboxIdentity, "rfcMessageId">): Promise<{
    emailIngestId: string
    decisionId: string
    overrideId?: string
  } | null>
  findConversationForInbound(
    tenantId: string,
    message: ParsedInboundEmail,
  ): Promise<{ id: string } | null>
  loadSalesEmailClassificationContext(
    tenantId: string,
    message: ParsedInboundEmail,
  ): Promise<SalesEmailClassificationContext>
  persistInboundMessage(input: {
    tenantId: string
    channelAccountId: string
    conversationId?: string
    message: ParsedInboundEmail
    classification: {
      emailIngestId: string
      decisionId: string
      overrideId?: string
    }
  }): Promise<{ conversationId: string; inserted: boolean }>
  loadAcceptedSalesEmailContext(
    tenantId: string,
    conversationId: string,
  ): Promise<AcceptedSalesEmailContext | null>
}

export interface SalesEmailClassificationRepository {
  findLatestDecision(input: {
    tenantId: string
    channelAccountId: string
    mailboxName: string
    uidValidity: string
    uid: string
  }): Promise<{
    ingest: EmailIngestRecord
    decision: EmailClassificationDecisionRecord
  } | null>
  reserveIngest(input: ReserveEmailIngestInput): Promise<{
    ingest: EmailIngestRecord
    reserved: boolean
  }>
  recordDecision(
    input: RecordEmailClassificationDecisionInput,
  ): Promise<EmailClassificationDecisionRecord>
}

export interface LeadScoreJobQueue {
  enqueue(input: {
    tenantId: string
    leadId: string
    conversationId?: string
    trigger: string
    triggerRef?: string
    idempotencyKey: string
    requestedAt?: Date
    debounceMs?: number
  }): Promise<unknown>
}

export type SalesEmailProcessingResult =
  | {
      status: "accepted"
      category: "customer_buyer" | "qualified_prospect"
      decisionId: string
      conversationId: string
      leadId: string | null
      draftEligible: boolean
    }
  | {
      status: "uncertain"
      category: "uncertain"
      decisionId: string
      conversationId: string
    }
  | {
      status: "excluded"
      category: Exclude<
        SalesMailCategory,
        "customer_buyer" | "qualified_prospect" | "uncertain"
      >
      decisionId: string
    }
  | {
      status: "duplicate"
      category?: SalesMailCategory
      decisionId?: string
      conversationId?: string
    }

export async function processSalesEmail(input: {
  tenantId: string
  channelAccountId: string
  message: ParsedInboundEmail
  repository: SalesEmailProcessingRepository
  classifications: SalesEmailClassificationRepository
  scores: LeadScoreJobQueue
  aiEnv?: InboundAiEnv
  classifier?: (input: {
    subject: string
    body: string
    evidence: readonly SalesMailAiEvidence[]
  }) => Promise<SalesMailSemanticClassification | null>
  draft?: (input: {
    tenantId: string
    conversationId: string
  }) => Promise<unknown>
  outOfOffice?: (input: {
    tenantId: string
    campaignId: string
    leadId: string
    decisionId: string
    idempotencyKey: string
  }) => Promise<unknown>
  modelVersion?: string
  now?: () => Date
}): Promise<SalesEmailProcessingResult> {
  const now = input.now ?? (() => new Date())
  const identity = mailboxIdentity(input)
  const operationKey = processingOperationKey(identity)

  const pendingUncertain = await input.repository.findPendingUncertain(identity)
  if (pendingUncertain) {
    const persisted = await input.repository.persistInboundMessage({
      tenantId: input.tenantId,
      channelAccountId: input.channelAccountId,
      message: input.message,
      classification: pendingUncertain,
    })
    return persisted.inserted
      ? {
          status: "uncertain",
          category: "uncertain",
          decisionId: pendingUncertain.decisionId,
          conversationId: persisted.conversationId,
        }
      : {
          status: "duplicate",
          category: "uncertain",
          decisionId: pendingUncertain.decisionId,
          conversationId: persisted.conversationId,
        }
  }

  const [existing, processed] = await Promise.all([
    input.classifications.findLatestDecision(identity),
    input.repository.findProcessed(identity),
  ])
  if (processed && (!existing || existing.decision.route !== "accepted")) {
    if (existing?.decision.category === "out_of_office") {
      const context = await input.repository.loadSalesEmailClassificationContext(
        input.tenantId,
        input.message,
      )
      await applyOutOfOfficeSideEffect(input, context, existing.decision, operationKey)
    }
    return {
      status: "duplicate",
      ...(existing ? {
        category: existing.decision.category,
        decisionId: existing.decision.id,
      } : {}),
    }
  }

  let ingest = existing?.ingest
  let decision = existing?.decision
  let context: SalesEmailClassificationContext | undefined
  if (!decision) {
    const reserved = await input.classifications.reserveIngest(reserveInput(input))
    ingest = reserved.ingest
    context = await input.repository.loadSalesEmailClassificationContext(
      input.tenantId,
      input.message,
    )
    const ruleResult = classifySalesMail({
      metadata: input.message.classificationMetadata,
      internalDomains: context.internalDomains,
      linkage: context.linkage,
    })
    const semanticResult = ruleResult.category === "uncertain"
      ? await safeSemanticClassification(input)
      : undefined
    const routing = routeSalesMail({ ruleResult, semanticResult })
    const decisionInput: RecordEmailClassificationDecisionInput = {
      tenantId: input.tenantId,
      emailIngestId: ingest.id,
      idempotencyKey: operationKey,
      category: routing.category,
      confidence: routing.confidence,
      route: routing.route,
      reasonCodes: durableReasonCodes(routing, ruleResult.reasonCodes),
      evidenceReferences: durableEvidenceReferences(routing),
      ruleVersion: routing.ruleVersion,
      classifierVersion: routing.classifierVersion,
      modelVersion: routing.classifierVersion ? boundedModelVersion(input.modelVersion) : "",
    }
    decision = await recordOrReloadDecision(
      input.classifications,
      identity,
      decisionInput,
    )
  }

  if (!ingest || !decision) throw new Error("Inbound classification decision was not persisted")
  context ??= await input.repository.loadSalesEmailClassificationContext(
    input.tenantId,
    input.message,
  )

  if (decision.route === "excluded") {
    await applyOutOfOfficeSideEffect(input, context, decision, operationKey)
    return {
      status: "excluded",
      category: excludedCategory(decision.category),
      decisionId: decision.id,
    }
  }

  const persisted = await input.repository.persistInboundMessage({
    tenantId: input.tenantId,
    channelAccountId: input.channelAccountId,
    ...(context.conversationId ? { conversationId: context.conversationId } : {}),
    message: input.message,
    classification: {
      emailIngestId: ingest.id,
      decisionId: decision.id,
    },
  })
  if (decision.route === "uncertain") {
    return persisted.inserted
      ? {
          status: "uncertain",
          category: "uncertain",
          decisionId: decision.id,
          conversationId: persisted.conversationId,
        }
      : {
          status: "duplicate",
          category: "uncertain",
          decisionId: decision.id,
          conversationId: persisted.conversationId,
        }
  }

  const accepted = await input.repository.loadAcceptedSalesEmailContext(
    input.tenantId,
    persisted.conversationId,
  )
  // Side effects belong only to the first durable insert. Some IMAP servers can return recent UIDs
  // even when fetching above a watermark; replaying an already-persisted message must stay a clean
  // duplicate and must not re-run score/draft generation (which can be busy/stale and poison the
  // checkpoint retry set forever).
  if (persisted.inserted && accepted?.leadId) {
    await input.scores.enqueue({
      tenantId: input.tenantId,
      leadId: accepted.leadId,
      conversationId: persisted.conversationId,
      trigger: "inbound_email",
      triggerRef: accepted.messageId ?? decision.id,
      idempotencyKey: operationKey,
      requestedAt: now(),
    }).catch((error) => console.error("[inbound-email] score enqueue failed", safeSideEffectError(error)))
  }
  if (persisted.inserted && accepted?.leadId && accepted.draftEligible && input.draft) {
    await input.draft({
      tenantId: input.tenantId,
      conversationId: persisted.conversationId,
    }).catch((error) => console.error("[inbound-email] advisory draft failed", safeSideEffectError(error)))
  }

  return persisted.inserted
    ? {
        status: "accepted",
        category: acceptedCategory(decision.category),
        decisionId: decision.id,
        conversationId: persisted.conversationId,
        leadId: accepted?.leadId ?? null,
        draftEligible: Boolean(accepted?.leadId && accepted.draftEligible),
      }
    : {
        status: "duplicate",
        category: decision.category,
        decisionId: decision.id,
        conversationId: persisted.conversationId,
      }
}

function safeSideEffectError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "unknown")
  return message.replace(/[\r\n]+/gu, " ").slice(0, 200)
}

function mailboxIdentity(input: {
  tenantId: string
  channelAccountId: string
  message: ParsedInboundEmail
}): MailboxIdentity {
  return {
    tenantId: input.tenantId,
    channelAccountId: input.channelAccountId,
    mailboxName: input.message.mailboxName,
    uidValidity: input.message.uidValidity,
    uid: input.message.uid,
    rfcMessageId: input.message.rfcMessageId,
  }
}

function reserveInput(input: {
  tenantId: string
  channelAccountId: string
  message: ParsedInboundEmail
}): ReserveEmailIngestInput {
  return {
    tenantId: input.tenantId,
    channelAccountId: input.channelAccountId,
    mailboxName: input.message.mailboxName,
    uidValidity: input.message.uidValidity,
    uid: input.message.uid,
    senderAddress: input.message.fromAddress,
    senderName: input.message.fromName,
    subject: input.message.subject,
    receivedAt: input.message.receivedAt,
  }
}

function processingOperationKey(identity: MailboxIdentity): string {
  const digest = createHash("sha256")
    .update([
      "sales-email-processing/v1",
      identity.tenantId,
      identity.channelAccountId,
      identity.mailboxName,
      identity.uidValidity,
      identity.uid,
    ].join("\0"))
    .digest("hex")
  return `sales-email-v1/${digest}`
}

async function recordOrReloadDecision(
  classifications: SalesEmailClassificationRepository,
  identity: MailboxIdentity,
  decisionInput: RecordEmailClassificationDecisionInput,
): Promise<EmailClassificationDecisionRecord> {
  try {
    return await classifications.recordDecision(decisionInput)
  } catch (error) {
    if (
      !(error instanceof EmailClassificationRepositoryError)
      || error.code !== "idempotency_conflict"
    ) throw error
    const winner = await classifications.findLatestDecision(identity)
    if (!winner || winner.ingest.id !== decisionInput.emailIngestId) throw error
    return winner.decision
  }
}

async function safeSemanticClassification(input: {
  message: ParsedInboundEmail
  classifier?: (input: {
    subject: string
    body: string
    evidence: readonly SalesMailAiEvidence[]
  }) => Promise<SalesMailSemanticClassification | null>
  aiEnv?: InboundAiEnv
}): Promise<SalesMailSemanticClassification | null> {
  const evidence: SalesMailAiEvidence[] = [
    { id: "subject", kind: "subject", content: input.message.subject },
    { id: "message-body", kind: "message", content: input.message.text },
  ]
  try {
    if (input.classifier) {
      return await input.classifier({
        subject: input.message.subject,
        body: input.message.text,
        evidence,
      })
    }
    return classifyAmbiguousSalesMail({
      subject: input.message.subject,
      body: input.message.text,
      evidence,
      env: input.aiEnv ?? {},
    })
  } catch {
    return null
  }
}

function durableReasonCodes(
  routing: SalesMailRoutingDecision,
  ruleReasonCodes: readonly string[],
): string[] {
  if (routing.reasons.includes("classification_conflict")) return ["classification_conflict"]
  if (routing.reasons.includes("model_unavailable")) return ["model_unavailable"]
  return [...ruleReasonCodes]
}

function durableEvidenceReferences(routing: SalesMailRoutingDecision): string[] {
  return [...new Set([
    ...routing.evidenceReferences.map((reference) => `${reference.source}:${reference.key}`),
    ...routing.citedEvidenceIds.map((id) => `semantic:${id}`),
  ])]
}

async function applyOutOfOfficeSideEffect(
  input: {
    tenantId: string
    outOfOffice?: (input: {
      tenantId: string
      campaignId: string
      leadId: string
      decisionId: string
      idempotencyKey: string
    }) => Promise<unknown>
  },
  context: SalesEmailClassificationContext,
  decision: EmailClassificationDecisionRecord,
  idempotencyKey: string,
): Promise<void> {
  if (
    decision.category !== "out_of_office"
    || !context.linkedCampaignSchedule
    || !input.outOfOffice
  ) return
  await input.outOfOffice({
    tenantId: input.tenantId,
    ...context.linkedCampaignSchedule,
    decisionId: decision.id,
    idempotencyKey,
  })
}

function boundedModelVersion(value: string | undefined): string {
  return value?.trim().slice(0, 128) ?? ""
}

function acceptedCategory(
  category: SalesMailCategory,
): "customer_buyer" | "qualified_prospect" {
  return category === "customer_buyer" ? category : "qualified_prospect"
}

function excludedCategory(
  category: SalesMailCategory,
): Exclude<
  SalesMailCategory,
  "customer_buyer" | "qualified_prospect" | "uncertain"
> {
  if (
    category === "marketing_newsletter"
    || category === "personal_internal"
    || category === "transactional_system"
    || category === "out_of_office"
    || category === "bounce"
    || category === "spam_phishing"
  ) return category
  throw new Error("Excluded route has an unsupported sales-mail category")
}
