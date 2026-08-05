import { createHash } from "node:crypto"
import { Prisma, type PrismaClient } from "@prisma/client"

import { prisma as defaultPrisma } from "../db"
import {
  EmailClassificationRepositoryError,
  emailRestoreOverrideId,
  FILTERED_EMAIL_RESTORE_REASON,
  FILTERED_EMAIL_RETENTION_DAYS,
  type EmailClassificationDecisionRecord,
  type EmailClassificationOverrideRecord,
  type EmailClassificationRepository,
  type EmailIngestRecord,
  type FilteredEmailClassificationRecord,
  type FilteredSalesMailCategory,
  type QueuedEmailRestore,
  type RecordEmailClassificationDecisionInput,
  type RecordEmailClassificationOverrideInput,
  type ReserveEmailIngestInput,
} from "./email-classification-repository"
import { SALES_MAIL_CATEGORIES, SALES_MAIL_ROUTES, type SalesMailCategory, type SalesMailRoute } from "./sales-mail-types"

const DAY_MS = 24 * 60 * 60 * 1000

export { EmailClassificationRepositoryError } from "./email-classification-repository"

const FILTERED_CATEGORIES = new Set<FilteredSalesMailCategory>([
  "marketing_newsletter",
  "personal_internal",
  "transactional_system",
  "out_of_office",
  "bounce",
  "spam_phishing",
])

interface RawFilteredEmailRow {
  ingestId: unknown
  senderAddress: unknown
  senderName: unknown
  subject: unknown
  receivedAt: unknown
  effectiveCategory: unknown
  classificationConfidence: unknown
  reasonCodes: unknown
  retentionExpiresAt: unknown
  restoreState: unknown
}

export function createPrismaEmailClassificationRepository(
  client: PrismaClient = defaultPrisma,
  options: { now?: () => Date } = {},
): EmailClassificationRepository {
  const now = options.now ?? (() => new Date())

  return {
    async findLatestDecision(input) {
      const ingest = await client.emailIngest.findFirst({
        where: {
          tenantId: input.tenantId,
          channelAccountId: input.channelAccountId,
          mailboxName: input.mailboxName,
          uidValidity: input.uidValidity,
          mailboxUid: input.uid,
        },
        include: {
          decisions: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
          },
        },
      })
      const decision = ingest?.decisions[0]
      return ingest && decision
        ? {
            ingest: emailIngestRecord(ingest),
            decision: decisionRecord(decision),
          }
        : null
    },

    async reserveIngest(input) {
      await requireChannelAccount(client, input.tenantId, input.channelAccountId)
      try {
        const created = await client.emailIngest.create({
          data: {
            tenantId: input.tenantId,
            channelAccountId: input.channelAccountId,
            mailboxName: input.mailboxName,
            uidValidity: input.uidValidity,
            mailboxUid: input.uid,
            senderAddress: input.senderAddress,
            senderName: input.senderName,
            subject: input.subject,
            receivedAt: input.receivedAt,
            retentionExpiresAt: new Date(now().getTime() + FILTERED_EMAIL_RETENTION_DAYS * DAY_MS),
          },
        })
        return { ingest: emailIngestRecord(created), reserved: true }
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error
        const existing = await findIngestByIdentity(client, input)
        if (!existing) throw error
        return { ingest: emailIngestRecord(existing), reserved: false }
      }
    },

    async recordDecision(input) {
      validateIdempotencyKey(input.idempotencyKey)
      validateDecisionCodes(input.reasonCodes, input.evidenceReferences)
      const id = stableRecordId("decision", input.tenantId, input.emailIngestId, input.idempotencyKey)
      try {
        return await client.$transaction(async (transaction) => {
          await requireWritableIngest(transaction, input.tenantId, input.emailIngestId)
          const existing = await transaction.emailClassificationDecision.findUnique({ where: { id } })
          if (existing) return matchingDecision(existing, input)
          const created = await transaction.emailClassificationDecision.create({
            data: {
              id,
              tenantId: input.tenantId,
              emailIngestId: input.emailIngestId,
              category: input.category,
              confidence: input.confidence,
              route: input.route,
              reasonCodes: [...input.reasonCodes],
              evidenceReferences: [...input.evidenceReferences],
              ruleVersion: input.ruleVersion,
              classifierVersion: input.classifierVersion,
              modelVersion: input.modelVersion,
            },
          })
          return decisionRecord(created)
        })
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error
        await requireWritableIngest(client, input.tenantId, input.emailIngestId)
        const existing = await client.emailClassificationDecision.findUnique({ where: { id } })
        if (!existing) throw error
        return matchingDecision(existing, input)
      }
    },

    async recordOverride(input) {
      try {
        return await client.$transaction((transaction) =>
          recordEmailClassificationOverride(transaction, input))
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error
        await requireWritableIngest(client, input.tenantId, input.emailIngestId)
        const existing = await client.emailClassificationOverride.findUnique({
          where: { id: emailClassificationOverrideId(input) },
        })
        if (!existing) throw error
        return matchingOverride(existing, input)
      }
    },

    async listFiltered(input) {
      const page = Math.max(1, Math.trunc(input.page))
      const pageSize = Math.max(1, Math.min(100, Math.trunc(input.pageSize)))
      const query = filteredEmailQuery(input, now())
      return client.$transaction(async (transaction) => {
        const totals = await transaction.$queryRaw<Array<{ total: bigint | number }>>(Prisma.sql`
          ${query}
          SELECT COUNT(*) AS "total" FROM "filtered_candidates"
        `)
        const total = safeDatabaseCount(totals[0]?.total)
        const rows = await transaction.$queryRaw<RawFilteredEmailRow[]>(Prisma.sql`
          ${query}
          SELECT
            "ingestId",
            "senderAddress",
            "senderName",
            "subject",
            "receivedAt",
            "effectiveCategory",
            "classificationConfidence",
            "reasonCodes",
            "retentionExpiresAt",
            "restoreState"
          FROM "filtered_candidates"
          ORDER BY "receivedAt" DESC, "createdAt" DESC, "ingestId" DESC
          LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
        `)
        return {
          items: rows.map(filteredEmailRecord),
          page,
          pageSize,
          total,
          totalPages: total ? Math.ceil(total / pageSize) : 0,
        }
      })
    },

    async queueRestore(input) {
      let overrideId = ""
      let decisionId = ""
      try {
        return await client.$transaction(async (transaction) => {
        const ingest = await transaction.emailIngest.findFirst({
          where: { tenantId: input.tenantId, id: input.emailIngestId },
          include: {
            decisions: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
            overrides: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
            conversations: { select: { id: true }, take: 1 },
          },
        })
        if (!ingest) throw notFound()
        if (ingest.sourceState === "expired" || ingest.retentionExpiresAt.getTime() <= now().getTime()) {
          throw new EmailClassificationRepositoryError("source_expired", "The source mailbox UID is no longer recoverable")
        }
        const decision = ingest.decisions[0]
        const manualOverride = ingest.overrides.find(
          (override) => override.reason !== FILTERED_EMAIL_RESTORE_REASON,
        )
        if (
          !decision
          || (
            decision.route !== "excluded"
            && !isFilteredCategory(manualOverride?.category ?? "")
          )
        ) {
          throw new EmailClassificationRepositoryError("not_filtered", "Only filtered email can be restored")
        }
        decisionId = decision.id
        overrideId = emailRestoreOverrideId(input.tenantId, input.emailIngestId, decision.id)
        const existingOverride = await transaction.emailClassificationOverride.findUnique({ where: { id: overrideId } })
        if (existingOverride) {
          matchingRestoreOverride(existingOverride, input.tenantId, ingest.id, decision.id, input.actorMemberId)
          if (ingest.sourceState !== "restore_pending" && ingest.conversations.length > 0) {
            throw new EmailClassificationRepositoryError(
              "not_filtered",
              "The filtered email was already restored",
            )
          }
        } else {
          await requireActor(transaction, input.tenantId, input.actorMemberId)
        }

        const syncState = await transaction.emailSyncState.findUnique({
          where: {
            channelAccountId_mailboxName: {
              channelAccountId: ingest.channelAccountId,
              mailboxName: ingest.mailboxName,
            },
          },
        })
        if (syncState && (syncState.tenantId !== input.tenantId || syncState.uidValidity !== ingest.uidValidity)) {
          throw new EmailClassificationRepositoryError(
            "uid_validity_changed",
            "The mailbox UID validity has changed; the original UID cannot be refetched safely",
          )
        }

        if (syncState) {
          let currentSyncState = syncState
          let queued = false
          for (let attempt = 0; attempt < 12; attempt += 1) {
            const retryUids = uniqueSortedUids([
              ...stringArray(currentSyncState.retryUids),
              ingest.mailboxUid,
            ])
            const updated = await transaction.emailSyncState.updateMany({
              where: {
                id: currentSyncState.id,
                updatedAt: currentSyncState.updatedAt,
                uidValidity: ingest.uidValidity,
              },
              data: { retryUids },
            })
            if (updated.count === 1) {
              queued = true
              break
            }
            const refreshed = await transaction.emailSyncState.findUnique({
              where: { id: currentSyncState.id },
            })
            if (
              !refreshed
              || refreshed.tenantId !== input.tenantId
              || refreshed.uidValidity !== ingest.uidValidity
            ) {
              throw new EmailClassificationRepositoryError(
                "uid_validity_changed",
                "The mailbox UID validity has changed; the original UID cannot be refetched safely",
              )
            }
            currentSyncState = refreshed
          }
          if (!queued) {
            throw new Error("Inbound email sync state changed too frequently to queue restore safely")
          }
        } else {
          await transaction.emailSyncState.create({
            data: {
              tenantId: input.tenantId,
              channelAccountId: ingest.channelAccountId,
              mailboxName: ingest.mailboxName,
              uidValidity: ingest.uidValidity,
              highestUid: "0",
              retryUids: [ingest.mailboxUid],
            },
          })
        }

        const override = existingOverride ?? await transaction.emailClassificationOverride.create({
          data: {
            id: overrideId,
            tenantId: input.tenantId,
            emailIngestId: ingest.id,
            decisionId: decision.id,
            category: "uncertain",
            reason: FILTERED_EMAIL_RESTORE_REASON,
            actorMemberId: input.actorMemberId,
          },
        })
        if (ingest.sourceState !== "restore_pending") {
          await transaction.emailIngest.update({
            where: { id: ingest.id },
            data: { sourceState: "restore_pending" },
          })
        }
        return queuedRestore(ingest, override.id)
        })
      } catch (error) {
        if (!isUniqueConstraintError(error) || !overrideId) throw error
        return requireQueuedRestore(client, input.tenantId, input.emailIngestId, decisionId, overrideId, input.actorMemberId)
      }
    },

    async cleanupExpiredFiltered(input) {
      const limit = Math.max(1, Math.min(100, Math.trunc(input.limit)))
      const deleted = await client.$transaction(async (transaction) => {
        const ids: string[] = []
        let skip = 0
        while (ids.length < limit) {
          const expired = await transaction.emailIngest.findMany({
            where: {
              tenantId: input.tenantId,
              retentionExpiresAt: { lte: now() },
              sourceState: { not: "expired" },
            },
            select: {
              id: true,
              decisions: {
                select: {
                  id: true,
                  route: true,
                  category: true,
                  conversations: { select: { id: true }, take: 1 },
                },
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 1,
              },
              overrides: {
                select: { category: true, reason: true },
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              },
            },
            orderBy: [{ retentionExpiresAt: "asc" }, { id: "asc" }],
            skip,
            take: 100,
          })
          const selected = expired
            .filter((row) => {
              const manualOverride = row.overrides.find(
                (override) => override.reason !== FILTERED_EMAIL_RESTORE_REASON,
              )
              return row.decisions[0]?.route === "excluded"
                || isFilteredCategory(manualOverride?.category ?? "")
            })
            .slice(0, limit - ids.length)
          ids.push(...selected.map((row) => row.id))
          skip += expired.length
          if (expired.length < 100) break
        }
        if (!ids.length) return { count: 0 }
        const decisions = await transaction.emailClassificationDecision.findMany({
          where: { tenantId: input.tenantId, emailIngestId: { in: ids } },
          select: {
            id: true,
            conversations: { select: { id: true }, take: 1 },
          },
        })
        const unlinkedDecisionIds = decisions
          .filter((decision) => decision.conversations.length === 0)
          .map((decision) => decision.id)
        await transaction.emailClassificationOverride.deleteMany({
          where: { tenantId: input.tenantId, emailIngestId: { in: ids } },
        })
        if (unlinkedDecisionIds.length) {
          await transaction.emailClassificationDecision.deleteMany({
            where: { tenantId: input.tenantId, id: { in: unlinkedDecisionIds } },
          })
        }
        return transaction.emailIngest.updateMany({
          where: {
            tenantId: input.tenantId,
            id: { in: ids },
            retentionExpiresAt: { lte: now() },
            sourceState: { not: "expired" },
          },
          data: {
            senderAddress: "",
            senderName: "",
            subject: "",
            receivedAt: null,
            sourceState: "expired",
          },
        })
      })
      return { deleted: deleted.count }
    },
  }
}

type RepositoryClient = PrismaClient | Prisma.TransactionClient

export function emailClassificationOverrideId(
  input: Pick<RecordEmailClassificationOverrideInput, "tenantId" | "emailIngestId" | "idempotencyKey">,
): string {
  validateIdempotencyKey(input.idempotencyKey)
  return stableRecordId("override", input.tenantId, input.emailIngestId, input.idempotencyKey)
}

export async function recordEmailClassificationOverride(
  client: RepositoryClient,
  input: RecordEmailClassificationOverrideInput,
): Promise<EmailClassificationOverrideRecord> {
  return (await ensureEmailClassificationOverride(client, input)).record
}

export async function ensureEmailClassificationOverride(
  client: RepositoryClient,
  input: RecordEmailClassificationOverrideInput,
): Promise<{ record: EmailClassificationOverrideRecord; created: boolean }> {
  const id = emailClassificationOverrideId(input)
  await requireWritableIngest(client, input.tenantId, input.emailIngestId)
  const existing = await client.emailClassificationOverride.findUnique({ where: { id } })
  if (existing) return { record: matchingOverride(existing, input), created: false }
  await requireActor(client, input.tenantId, input.actorMemberId)
  if (input.decisionId) {
    const decision = await client.emailClassificationDecision.findFirst({
      where: {
        tenantId: input.tenantId,
        id: input.decisionId,
        emailIngestId: input.emailIngestId,
      },
      select: { id: true },
    })
    if (!decision) throw notFound()
  }
  const created = await client.emailClassificationOverride.create({
    data: {
      id,
      tenantId: input.tenantId,
      emailIngestId: input.emailIngestId,
      decisionId: input.decisionId,
      category: input.category,
      reason: input.reason,
      actorMemberId: input.actorMemberId,
    },
  })
  return { record: overrideRecord(created), created: true }
}

async function requireChannelAccount(client: RepositoryClient, tenantId: string, id: string): Promise<void> {
  const account = await client.channelAccount.findFirst({ where: { tenantId, id }, select: { id: true } })
  if (!account) throw notFound()
}

async function requireWritableIngest(client: RepositoryClient, tenantId: string, id: string): Promise<void> {
  const ingest = await client.emailIngest.findFirst({ where: { tenantId, id }, select: { sourceState: true } })
  if (!ingest) throw notFound()
  if (ingest.sourceState === "expired") {
    throw new EmailClassificationRepositoryError("source_expired", "Expired email tombstones are permanently write-closed")
  }
}

async function requireActor(client: RepositoryClient, tenantId: string, id: string | null): Promise<void> {
  if (!id) return
  const actor = await client.workspaceMember.findFirst({ where: { tenantId, id }, select: { id: true } })
  if (!actor) throw notFound()
}

async function findIngestByIdentity(client: PrismaClient, input: ReserveEmailIngestInput) {
  return client.emailIngest.findFirst({
    where: {
      tenantId: input.tenantId,
      channelAccountId: input.channelAccountId,
      uidValidity: input.uidValidity,
      mailboxUid: input.uid,
    },
  })
}

async function requireQueuedRestore(
  client: PrismaClient,
  tenantId: string,
  emailIngestId: string,
  decisionId: string,
  overrideId: string,
  actorMemberId: string | null,
): Promise<QueuedEmailRestore> {
  const [ingest, override] = await Promise.all([
    client.emailIngest.findFirst({ where: { tenantId, id: emailIngestId, sourceState: "restore_pending" } }),
    client.emailClassificationOverride.findFirst({
      where: {
        id: overrideId,
        tenantId,
        emailIngestId,
        category: "uncertain",
        reason: FILTERED_EMAIL_RESTORE_REASON,
      },
    }),
  ])
  if (!ingest || !override) throw notFound()
  matchingRestoreOverride(override, tenantId, emailIngestId, decisionId, actorMemberId)
  return queuedRestore(ingest, override.id)
}

function matchingRestoreOverride(
  row: { tenantId: string; emailIngestId: string; decisionId: string | null; category: string; reason: string; actorMemberId: string | null },
  tenantId: string,
  emailIngestId: string,
  decisionId: string,
  actorMemberId: string | null,
): void {
  if (row.tenantId !== tenantId || row.emailIngestId !== emailIngestId || row.decisionId !== decisionId
    || row.category !== "uncertain" || row.reason !== FILTERED_EMAIL_RESTORE_REASON || row.actorMemberId !== actorMemberId) {
    throw new EmailClassificationRepositoryError("idempotency_conflict", "The restore operation was reused with different data")
  }
}

function matchingDecision(
  row: Parameters<typeof decisionRecord>[0],
  input: RecordEmailClassificationDecisionInput,
): EmailClassificationDecisionRecord {
  const record = decisionRecord(row)
  if (
    record.tenantId !== input.tenantId
    || record.emailIngestId !== input.emailIngestId
    || record.category !== input.category
    || record.confidence !== input.confidence
    || record.route !== input.route
    || !sameStrings(record.reasonCodes, input.reasonCodes)
    || !sameStrings(record.evidenceReferences, input.evidenceReferences)
    || record.ruleVersion !== input.ruleVersion
    || record.classifierVersion !== input.classifierVersion
    || record.modelVersion !== input.modelVersion
  ) {
    throw new EmailClassificationRepositoryError("idempotency_conflict", "The decision operation key was reused with different data")
  }
  return record
}

function matchingOverride(
  row: Parameters<typeof overrideRecord>[0],
  input: RecordEmailClassificationOverrideInput,
): EmailClassificationOverrideRecord {
  const record = overrideRecord(row)
  if (
    record.tenantId !== input.tenantId
    || record.emailIngestId !== input.emailIngestId
    || record.decisionId !== input.decisionId
    || record.category !== input.category
    || record.reason !== input.reason
    || record.actorMemberId !== input.actorMemberId
  ) {
    throw new EmailClassificationRepositoryError("idempotency_conflict", "The override operation key was reused with different data")
  }
  return record
}

function stableRecordId(kind: string, tenantId: string, emailIngestId: string, key: string): string {
  const digest = createHash("sha256")
    .update(`${kind}\0${tenantId}\0${emailIngestId}\0${key}`)
    .digest("hex")
  return `ec_${digest.slice(0, 40)}`
}

function validateIdempotencyKey(value: string): void {
  if (!isSafeCode(value, 96)) invalidMetadata("Invalid idempotency key")
}

function validateDecisionCodes(reasonCodes: readonly string[], evidenceReferences: readonly string[]): void {
  if (!reasonCodes.length || reasonCodes.length > 32 || evidenceReferences.length > 32) {
    invalidMetadata("Decision code count is invalid")
  }
  if (reasonCodes.some((value) => !EMAIL_CLASSIFICATION_REASON_CODES.has(value))) invalidMetadata("Invalid reason code")
  if (evidenceReferences.some((value) => !isEvidenceReference(value))) invalidMetadata("Invalid evidence reference")
}

const EMAIL_CLASSIFICATION_REASON_CODES = new Set([
  "bounce_detected", "phishing_language_detected", "out_of_office_detected", "internal_sender_detected",
  "protected_contact_linkage", "protected_thread_linkage", "protected_campaign_linkage",
  "newsletter_headers_detected", "automated_transaction_detected", "campaign_reply_detected",
  "semantic_fallback_required", "classification_conflict", "model_unavailable",
])

const EMAIL_METADATA_EVIDENCE_REFERENCES = new Set([
  "metadata:senderAddress", "metadata:normalizedSubject", "metadata:headers.deliveryStatus",
  "metadata:headers.autoSubmitted", "metadata:headers.listId", "metadata:headers.listUnsubscribe",
  "metadata:headers.precedence",
])

function isEvidenceReference(value: string): boolean {
  return EMAIL_METADATA_EVIDENCE_REFERENCES.has(value)
    || /^(?:linkage:(?:contact|thread|campaign)|semantic:(?:subject|body|message-body(?:-[a-z]{2})?))$/.test(value)
}

function isSafeCode(value: string, maxLength: number): boolean {
  return value.length > 0
    && value.length <= maxLength
    && /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value)
    && !/(?:authorization|bearer|credential|password|secret|api[_-]?key|token)/i.test(value)
}

function invalidMetadata(message: string): never {
  throw new EmailClassificationRepositoryError("invalid_metadata", message)
}

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

function emailIngestRecord(row: {
  id: string
  tenantId: string
  channelAccountId: string
  mailboxName: string
  uidValidity: string
  mailboxUid: string
  senderAddress: string
  senderName: string
  subject: string
  receivedAt: Date | null
  retentionExpiresAt: Date
  sourceState: string
  createdAt: Date
}): EmailIngestRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    channelAccountId: row.channelAccountId,
    mailboxName: row.mailboxName,
    uidValidity: row.uidValidity,
    uid: row.mailboxUid,
    senderAddress: row.senderAddress,
    senderName: row.senderName,
    subject: row.subject,
    receivedAt: row.receivedAt,
    retentionExpiresAt: row.retentionExpiresAt,
    sourceState: sourceState(row.sourceState),
    createdAt: row.createdAt,
  }
}

function decisionRecord(row: {
  id: string
  tenantId: string
  emailIngestId: string
  category: string
  confidence: number
  route: string
  reasonCodes: unknown
  evidenceReferences: unknown
  ruleVersion: string
  classifierVersion: string
  modelVersion: string
  createdAt: Date
}): EmailClassificationDecisionRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    emailIngestId: row.emailIngestId,
    category: salesCategory(row.category),
    confidence: row.confidence,
    route: salesRoute(row.route),
    reasonCodes: stringArray(row.reasonCodes),
    evidenceReferences: stringArray(row.evidenceReferences),
    ruleVersion: row.ruleVersion,
    classifierVersion: row.classifierVersion,
    modelVersion: row.modelVersion,
    createdAt: row.createdAt,
  }
}

function overrideRecord(row: {
  id: string
  tenantId: string
  emailIngestId: string
  decisionId: string | null
  category: string
  reason: string
  actorMemberId: string | null
  createdAt: Date
}): EmailClassificationOverrideRecord {
  return {
    ...row,
    category: salesCategory(row.category),
  }
}

function queuedRestore(
  ingest: { id: string; channelAccountId: string; mailboxName: string; uidValidity: string; mailboxUid: string },
  overrideId: string,
): QueuedEmailRestore {
  return {
    emailIngestId: ingest.id,
    sourceState: "restore_pending",
    channelAccountId: ingest.channelAccountId,
    mailboxName: ingest.mailboxName,
    uidValidity: ingest.uidValidity,
    uid: ingest.mailboxUid,
    overrideId,
  }
}

function sourceState(value: string): EmailIngestRecord["sourceState"] {
  return value === "expired" || value === "restore_pending" ? value : "available"
}

function filteredEmailQuery(
  input: { tenantId: string; category: FilteredSalesMailCategory | null; query: string },
  currentTime: Date,
): Prisma.Sql {
  const terms = input.query.trim().slice(0, 200).toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const categoryFilter = input.category
    ? Prisma.sql`AND "effectiveCategory" = ${input.category}`
    : Prisma.empty
  const queryFilter = terms.length
    ? Prisma.sql`AND ${Prisma.join(terms.map((term) => Prisma.sql`
        LOWER(COALESCE("senderAddress", '') || ' ' || COALESCE("senderName", '') || ' ' || COALESCE("subject", ''))
        LIKE ${`%${escapeSqlLike(term)}%`} ESCAPE '\\'
      `), " AND ")}`
    : Prisma.empty
  return Prisma.sql`
    WITH "latest_decision" AS (
      SELECT
        "emailIngestId",
        "category",
        "confidence",
        "reasonCodes",
        ROW_NUMBER() OVER (
          PARTITION BY "emailIngestId"
          ORDER BY "createdAt" DESC, "id" DESC
        ) AS "rowNumber"
      FROM "EmailClassificationDecision"
      WHERE "tenantId" = ${input.tenantId}
    ),
    "latest_manual_override" AS (
      SELECT
        "emailIngestId",
        "category",
        ROW_NUMBER() OVER (
          PARTITION BY "emailIngestId"
          ORDER BY "createdAt" DESC, "id" DESC
        ) AS "rowNumber"
      FROM "EmailClassificationOverride"
      WHERE "tenantId" = ${input.tenantId}
        AND "reason" <> ${FILTERED_EMAIL_RESTORE_REASON}
    ),
    "eligible" AS (
      SELECT
        ingest."id" AS "ingestId",
        ingest."senderAddress" AS "senderAddress",
        ingest."senderName" AS "senderName",
        ingest."subject" AS "subject",
        ingest."receivedAt" AS "receivedAt",
        ingest."retentionExpiresAt" AS "retentionExpiresAt",
        ingest."createdAt" AS "createdAt",
        COALESCE(manual."category", decision."category") AS "effectiveCategory",
        decision."confidence" AS "classificationConfidence",
        decision."reasonCodes" AS "reasonCodes",
        CASE
          WHEN ingest."sourceState" = 'restore_pending' THEN 'restore_pending'
          WHEN EXISTS (
            SELECT 1
            FROM "EmailClassificationOverride" restore
            WHERE restore."tenantId" = ${input.tenantId}
              AND restore."emailIngestId" = ingest."id"
              AND restore."reason" = ${FILTERED_EMAIL_RESTORE_REASON}
          ) THEN 'restored'
          ELSE 'available'
        END AS "restoreState"
      FROM "EmailIngest" ingest
      INNER JOIN "latest_decision" decision
        ON decision."emailIngestId" = ingest."id" AND decision."rowNumber" = 1
      LEFT JOIN "latest_manual_override" manual
        ON manual."emailIngestId" = ingest."id" AND manual."rowNumber" = 1
      WHERE ingest."tenantId" = ${input.tenantId}
        AND ingest."sourceState" <> 'expired'
        AND ingest."retentionExpiresAt" > ${currentTime}
    ),
    "filtered_candidates" AS (
      SELECT *
      FROM "eligible"
      WHERE "effectiveCategory" IN (${Prisma.join([...FILTERED_CATEGORIES])})
      ${categoryFilter}
      ${queryFilter}
    )
  `
}

function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&")
}

function safeDatabaseCount(value: bigint | number | undefined): number {
  const parsed = typeof value === "bigint" ? Number(value) : value
  if (parsed === undefined || !Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("Invalid filtered email count")
  }
  return parsed
}

function filteredEmailRecord(row: RawFilteredEmailRow): FilteredEmailClassificationRecord {
  const category = typeof row.effectiveCategory === "string" && isFilteredCategory(row.effectiveCategory)
    ? row.effectiveCategory
    : null
  if (
    typeof row.ingestId !== "string"
    || typeof row.senderAddress !== "string"
    || typeof row.senderName !== "string"
    || typeof row.subject !== "string"
    || category === null
    || typeof row.classificationConfidence !== "number"
    || !Number.isFinite(row.classificationConfidence)
    || row.classificationConfidence < 0
    || row.classificationConfidence > 1
    || (row.restoreState !== "available" && row.restoreState !== "restore_pending" && row.restoreState !== "restored")
  ) throw new Error("Invalid filtered email database row")
  const reasonCodes = databaseStringArray(row.reasonCodes)
  if (!reasonCodes.length) throw new Error("Invalid filtered email reason codes")
  return {
    ingestId: row.ingestId,
    senderAddress: row.senderAddress,
    senderName: row.senderName,
    subject: row.subject,
    receivedAt: row.receivedAt === null ? null : databaseDate(row.receivedAt),
    category,
    classificationConfidence: row.classificationConfidence,
    reasonCodes,
    retentionExpiresAt: databaseDate(row.retentionExpiresAt),
    restoreState: row.restoreState,
  }
}

function databaseStringArray(value: unknown): string[] {
  let parsed = value
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value) as unknown
    } catch {
      return []
    }
  }
  return stringArray(parsed)
}

function databaseDate(value: unknown): string {
  const date = value instanceof Date
    ? value
    : typeof value === "string" || typeof value === "number" || typeof value === "bigint"
      ? new Date(typeof value === "bigint" ? Number(value) : value)
      : null
  if (!date || !Number.isFinite(date.getTime())) throw new Error("Invalid filtered email date")
  return date.toISOString()
}

function salesCategory(value: string): SalesMailCategory {
  return SALES_MAIL_CATEGORIES.includes(value as SalesMailCategory) ? value as SalesMailCategory : "uncertain"
}

function isFilteredCategory(value: string): value is FilteredSalesMailCategory {
  return FILTERED_CATEGORIES.has(value as FilteredSalesMailCategory)
}

function salesRoute(value: string): SalesMailRoute {
  return SALES_MAIL_ROUTES.includes(value as SalesMailRoute) ? value as SalesMailRoute : "uncertain"
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function uniqueSortedUids(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => {
    try {
      const leftUid = BigInt(left)
      const rightUid = BigInt(right)
      return leftUid < rightUid ? -1 : leftUid > rightUid ? 1 : 0
    } catch {
      return left.localeCompare(right)
    }
  })
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

function notFound(): EmailClassificationRepositoryError {
  return new EmailClassificationRepositoryError("not_found", "Email classification record was not found")
}
