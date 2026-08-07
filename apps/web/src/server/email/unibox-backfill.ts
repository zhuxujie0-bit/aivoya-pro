import { createHash } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"

import { createPrismaEmailClassificationRepository } from "./email-classification-prisma-repository"
import { classifySalesMail } from "./sales-mail-rules"
import { routeSalesMail } from "./sales-mail-router"
import type { SalesMailCategory, SalesMailRoute } from "./sales-mail-types"

const MAX_BACKFILL_BATCH = 50
const MAX_MAINTENANCE_BATCH = 100
const ROLLOUT_RETENTION_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const LEGACY_SCORE_RULE_VERSION = "legacy-score-snapshot/v1"
const LEGACY_BACKFILL_CLASSIFIER_VERSION = "legacy-conversation-backfill/v1"

export interface LegacyConversationCandidate {
  id: string
  tenantId: string
  leadId: string | null
  campaignId: string | null
  customerName: string
  customerHandle: string
  subject: string
  preview: string
  recoverable: boolean
  message: {
    id: string
    channelAccountId: string
    mailboxName: string
    uidValidity: string
    uid: string
    rfcMessageId: string
    inReplyTo: string
    references: string[]
    fromName: string
    fromHandle: string
    text: string
    receivedAt: Date
  }
}

export interface LegacyConversationClassification {
  category: SalesMailCategory
  confidence: number
  route: SalesMailRoute
  reasonCodes: string[]
  evidenceReferences: string[]
  ruleVersion: string
  classifierVersion: string
  modelVersion: string
}

export interface UniboxBackfillBatchResult {
  processed: number
  cursor: string | null
  failedConversationId: string | null
  done: boolean
}

export interface UniboxBackfill {
  runBatch(input: {
    tenantId: string
    cursor: string | null
    limit?: number
  }): Promise<UniboxBackfillBatchResult>
}

export function createPrismaUniboxBackfill(
  client: PrismaClient,
  options: {
    classify?: (candidate: LegacyConversationCandidate) => Promise<LegacyConversationClassification>
    now?: () => Date
    commitGuard?: (conversationId: string) => Promise<void>
  } = {},
): UniboxBackfill {
  const now = options.now ?? (() => new Date())
  const classify = options.classify ?? defaultLegacyClassification
  let running: Promise<UniboxBackfillBatchResult> | undefined

  return {
    runBatch(input) {
      if (running) return running
      running = runPrismaBackfillBatch(client, {
        ...input,
        classify,
        now,
        commitGuard: options.commitGuard,
      }).finally(() => {
        running = undefined
      })
      return running
    },
  }
}

async function runPrismaBackfillBatch(
  client: PrismaClient,
  input: {
    tenantId: string
    cursor: string | null
    limit?: number
    classify: (candidate: LegacyConversationCandidate) => Promise<LegacyConversationClassification>
    now: () => Date
    commitGuard?: (conversationId: string) => Promise<void>
  },
): Promise<UniboxBackfillBatchResult> {
  const limit = bounded(input.limit ?? MAX_BACKFILL_BATCH, MAX_BACKFILL_BATCH)
  const rows = await client.conversation.findMany({
    where: {
      tenantId: input.tenantId,
      channel: "email",
      salesCategory: null,
      ...(input.cursor ? { id: { gt: input.cursor } } : {}),
    },
    select: {
      id: true,
      tenantId: true,
      leadId: true,
      campaignId: true,
      customerName: true,
      customerHandle: true,
      subject: true,
      preview: true,
      lastMessageAt: true,
    },
    orderBy: { id: "asc" },
    take: limit,
  })

  let cursor = input.cursor
  let processed = 0
  for (const row of rows) {
    let candidate: LegacyConversationCandidate
    try {
      candidate = await loadCandidate(client, row)
      const requestedClassification = await input.classify(candidate)
      const classification = safeLegacyClassification(candidate, requestedClassification)
      validateClassification(classification)
      const committed = await commitCandidate(client, candidate, classification, input.now(), input.commitGuard)
      if (committed) processed += 1
      cursor = row.id
    } catch {
      return {
        processed,
        cursor,
        failedConversationId: row.id,
        done: false,
      }
    }
  }

  return {
    processed,
    cursor,
    failedConversationId: null,
    done: rows.length < limit,
  }
}

async function loadCandidate(
  client: PrismaClient,
  row: {
    id: string
    tenantId: string
    leadId: string | null
    campaignId: string | null
    customerName: string
    customerHandle: string
    subject: string
    preview: string
    lastMessageAt: Date
  },
): Promise<LegacyConversationCandidate> {
  const message = await client.message.findFirst({
    where: {
      tenantId: row.tenantId,
      conversationId: row.id,
      direction: "incoming",
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
  const recoverable = Boolean(
    message?.direction === "incoming"
    && message.channelAccountId
    && message.mailboxName
    && message.uidValidity
    && message.mailboxUid,
  )
  const account = await client.channelAccount.findFirst({
    where: {
      tenantId: row.tenantId,
      ...(message?.channelAccountId ? { id: message.channelAccountId } : {}),
    },
    select: { id: true },
    orderBy: { id: "asc" },
  })
  if (!account) throw new Error("Legacy conversation mailbox is outside the tenant")
  return {
    ...row,
    recoverable,
    message: {
      id: message?.id ?? `legacy:${row.id}`,
      channelAccountId: account.id,
      mailboxName: recoverable ? message!.mailboxName! : "INBOX",
      uidValidity: recoverable ? message!.uidValidity! : "legacy-unrecoverable/v1",
      uid: recoverable ? message!.mailboxUid! : row.id,
      rfcMessageId: message?.rfcMessageId ?? "",
      inReplyTo: message?.inReplyTo ?? "",
      references: stringArray(message?.references),
      fromName: message?.fromName || row.customerName,
      fromHandle: message?.fromHandle || row.customerHandle,
      text: message?.originalText || row.preview,
      receivedAt: message?.receivedAt ?? message?.createdAt ?? row.lastMessageAt,
    },
  }
}

async function commitCandidate(
  client: PrismaClient,
  candidate: LegacyConversationCandidate,
  classification: LegacyConversationClassification,
  timestamp: Date,
  commitGuard?: (conversationId: string) => Promise<void>,
): Promise<boolean> {
  return client.$transaction(async (transaction) => {
    const conversation = await transaction.conversation.findFirst({
      where: {
        tenantId: candidate.tenantId,
        id: candidate.id,
        channel: "email",
        salesCategory: null,
      },
      select: { id: true, leadId: true },
    })
    if (!conversation) return false

    const ingestId = stableId("legacy-ingest", candidate.tenantId, candidate.id)
    const existingIngest = await transaction.emailIngest.findFirst({
      where: {
        tenantId: candidate.tenantId,
        channelAccountId: candidate.message.channelAccountId,
        uidValidity: candidate.message.uidValidity,
        mailboxUid: candidate.message.uid,
      },
      select: { id: true },
    })
    const ingest = existingIngest ?? await transaction.emailIngest.create({
      data: {
        id: ingestId,
        tenantId: candidate.tenantId,
        channelAccountId: candidate.message.channelAccountId,
        mailboxName: candidate.message.mailboxName,
        uidValidity: candidate.message.uidValidity,
        mailboxUid: candidate.message.uid,
        senderAddress: candidate.recoverable ? candidate.message.fromHandle : "",
        senderName: candidate.recoverable ? candidate.message.fromName : "",
        subject: candidate.recoverable ? candidate.subject : "",
        receivedAt: candidate.recoverable ? candidate.message.receivedAt : null,
        retentionExpiresAt: new Date(timestamp.getTime() + ROLLOUT_RETENTION_DAYS * DAY_MS),
        sourceState: candidate.recoverable ? "available" : "expired",
      },
      select: { id: true },
    })
    const decisionId = stableId("legacy-decision", candidate.tenantId, candidate.id)
    const decision = await transaction.emailClassificationDecision.upsert({
      where: { id: decisionId },
      create: {
        id: decisionId,
        tenantId: candidate.tenantId,
        emailIngestId: ingest.id,
        category: classification.category,
        confidence: classification.confidence,
        route: classification.route,
        reasonCodes: classification.reasonCodes,
        evidenceReferences: classification.evidenceReferences,
        ruleVersion: classification.ruleVersion,
        classifierVersion: classification.classifierVersion,
        modelVersion: classification.modelVersion,
      },
      update: {},
    })
    if (
      decision.tenantId !== candidate.tenantId
      || decision.emailIngestId !== ingest.id
      || decision.category !== classification.category
      || decision.route !== classification.route
    ) throw new Error("Legacy backfill idempotency conflict")

    if (conversation.leadId) {
      await preserveLegacyScore(transaction, candidate.tenantId, conversation.leadId, timestamp)
    }
    await commitGuard?.(candidate.id)
    const updated = await transaction.conversation.updateMany({
      where: {
        tenantId: candidate.tenantId,
        id: candidate.id,
        salesCategory: null,
      },
      data: {
        emailIngestId: ingest.id,
        classificationDecisionId: decision.id,
        salesCategory: classification.category,
        salesCategoryConfidence: classification.confidence,
        leadLinkStatus: classification.route === "uncertain"
          ? "unlinked"
          : conversation.leadId ? "linked" : "unlinked",
      },
    })
    return updated.count === 1
  })
}

async function preserveLegacyScore(
  transaction: Prisma.TransactionClient,
  tenantId: string,
  leadId: string,
  timestamp: Date,
): Promise<void> {
  const lead = await transaction.lead.findFirst({
    where: { tenantId, id: leadId },
    select: { id: true, scores: true, currentScoreSnapshotId: true },
  })
  if (!lead || lead.currentScoreSnapshotId) return
  const scores = legacyScores(lead.scores)
  if (!scores) return
  const snapshotId = stableId("legacy-score", tenantId, lead.id)
  await transaction.leadScoreSnapshot.upsert({
    where: { id: snapshotId },
    create: {
      id: snapshotId,
      tenantId,
      leadId: lead.id,
      credibilityScore: scores.credibility,
      maturityScore: scores.maturity,
      priorityScore: scores.priority,
      conversionProbability: null,
      conversionState: "uncalibrated",
      ruleVersion: LEGACY_SCORE_RULE_VERSION,
      modelVersion: "",
      promptVersion: "",
      trigger: "legacy_backfill",
      evidenceReferences: [],
      reasons: ["preserved_valid_legacy_score"],
      warnings: [],
      createdAt: timestamp,
    },
    update: {},
  })
  await transaction.lead.updateMany({
    where: { tenantId, id: lead.id, currentScoreSnapshotId: null },
    data: {
      currentScoreSnapshotId: snapshotId,
      currentCredibilityScore: scores.credibility,
      currentMaturityScore: scores.maturity,
      currentPriorityScore: scores.priority,
      conversionProbability: null,
      conversionState: "uncalibrated",
      scoreUpdatedAt: timestamp,
    },
  })
}

export async function cleanupUniboxRolloutData(
  client: PrismaClient,
  input: { tenantId: string; now?: Date; limit?: number },
): Promise<{
  classificationMetadata: number
  orphanAttachments: number
  terminalScoreJobs: number
}> {
  const now = input.now ?? new Date()
  const limit = bounded(input.limit ?? MAX_MAINTENANCE_BATCH, MAX_MAINTENANCE_BATCH)
  const classifications = createPrismaEmailClassificationRepository(client, { now: () => now })
  const classificationMetadata = await classifications.cleanupExpiredFiltered({
    tenantId: input.tenantId,
    limit,
  })
  const cutoff = new Date(now.getTime() - ROLLOUT_RETENTION_DAYS * DAY_MS)

  const orphanRows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT a."id"
    FROM "Attachment" a
    LEFT JOIN "Message" m ON m."id" = a."messageId" AND m."tenantId" = a."tenantId"
    WHERE a."tenantId" = ${input.tenantId} AND m."id" IS NULL
    ORDER BY a."id" ASC
    LIMIT ${limit}
  `)
  const orphanAttachments = orphanRows.length
    ? await client.attachment.deleteMany({
        where: { tenantId: input.tenantId, id: { in: orphanRows.map((row) => row.id) } },
      })
    : { count: 0 }

  const terminalJobs = await client.leadScoreJob.findMany({
    where: {
      tenantId: input.tenantId,
      status: { in: ["completed", "failed"] },
      updatedAt: { lte: cutoff },
    },
    select: { id: true },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
  })
  const terminalScoreJobs = terminalJobs.length
    ? await client.leadScoreJob.deleteMany({
        where: {
          tenantId: input.tenantId,
          id: { in: terminalJobs.map((job) => job.id) },
          status: { in: ["completed", "failed"] },
          updatedAt: { lte: cutoff },
        },
      })
    : { count: 0 }

  return {
    classificationMetadata: classificationMetadata.deleted,
    orphanAttachments: orphanAttachments.count,
    terminalScoreJobs: terminalScoreJobs.count,
  }
}

async function defaultLegacyClassification(
  candidate: LegacyConversationCandidate,
): Promise<LegacyConversationClassification> {
  const rule = classifySalesMail({
    metadata: {
      senderAddress: candidate.message.fromHandle.trim().toLowerCase(),
      subject: candidate.subject,
      normalizedSubject: candidate.subject.trim().toLowerCase(),
      rfcMessageId: candidate.message.rfcMessageId,
      inReplyTo: candidate.message.inReplyTo,
      references: candidate.message.references,
      headers: {},
    },
    linkage: {
      hasContactMatch: Boolean(candidate.leadId),
      hasCampaignMatch: Boolean(candidate.campaignId),
      hasThreadMatch: Boolean(candidate.message.inReplyTo || candidate.message.references.length),
    },
  })
  const routed = routeSalesMail({ ruleResult: rule })
  return {
    category: routed.category,
    confidence: routed.confidence,
    route: routed.route,
    reasonCodes: routed.reasons,
    evidenceReferences: routed.evidenceReferences.map((reference) => `${reference.source}:${reference.key}`),
    ruleVersion: routed.ruleVersion,
    classifierVersion: routed.classifierVersion || LEGACY_BACKFILL_CLASSIFIER_VERSION,
    modelVersion: "",
  }
}

function safeLegacyClassification(
  candidate: LegacyConversationCandidate,
  classification: LegacyConversationClassification,
): LegacyConversationClassification {
  if (candidate.recoverable || classification.route !== "excluded") return classification
  return {
    category: "uncertain",
    confidence: 0.5,
    route: "uncertain",
    reasonCodes: ["model_unavailable"],
    evidenceReferences: ["metadata:normalizedSubject"],
    ruleVersion: classification.ruleVersion,
    classifierVersion: LEGACY_BACKFILL_CLASSIFIER_VERSION,
    modelVersion: "",
  }
}

function legacyScores(value: unknown): {
  credibility: number
  maturity: number
  priority: number
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const credibility = boundedScore(record.credibility)
  const maturity = boundedScore(record.maturity)
  const priority = boundedScore(record.priority)
  return credibility === null || maturity === null || priority === null
    ? null
    : { credibility, maturity, priority }
}

function boundedScore(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : null
}

function validateClassification(value: LegacyConversationClassification): void {
  if (!Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1) {
    throw new Error("Legacy classification confidence is invalid")
  }
  const accepted = value.category === "customer_buyer" || value.category === "qualified_prospect"
  const excluded = !accepted && value.category !== "uncertain"
  if (
    (accepted && value.route !== "accepted")
    || (excluded && value.route !== "excluded")
    || (value.category === "uncertain" && value.route !== "uncertain")
  ) throw new Error("Legacy classification route is invalid")
}

function bounded(value: number, maximum: number): number {
  if (!Number.isFinite(value)) return maximum
  return Math.max(1, Math.min(maximum, Math.trunc(value)))
}

function stableId(kind: string, tenantId: string, sourceId: string): string {
  return `ub_${createHash("sha256")
    .update(`unibox-rollout/v1\0${kind}\0${tenantId}\0${sourceId}`)
    .digest("hex")
    .slice(0, 40)}`
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}
