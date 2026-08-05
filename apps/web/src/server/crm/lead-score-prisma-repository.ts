import { createHash } from "node:crypto"
import type { Prisma, PrismaClient } from "@prisma/client"

import type { LeadSemanticSignal } from "../ai/lead-semantic-analysis"
import {
  fingerprintSemanticOutcome,
  type LeadScoreResult,
} from "./lead-scoring"

const MAX_DEBOUNCE_MS = 5 * 60 * 1_000
const DEFAULT_LEASE_MS = 60_000
const MAX_LEASE_MS = 60 * 60 * 1_000

interface QueueEvent {
  kind: string
  ref: string
  keyHash: string
  boundary: string
}

interface QueueEnvelope {
  v: 3
  generation: number
  active: QueueEvent
  pending: QueueEvent | null
  seen: string[]
  lastFailure: ClaimToken | null
}

interface AttemptEnvelope {
  v: 1
  attempt: number
  error?: string
}

interface ClaimToken {
  v: 1
  lockedAt: string
  attempt: number
}

type SemanticOutcome = {
  state: "succeeded" | "unavailable"
  signals: readonly LeadSemanticSignal[]
  evidenceReferences: {
    messageIds: readonly string[]
    evidenceIds: readonly string[]
  }
  warnings: readonly string[]
  modelVersion: string
  promptVersion: string
}

export type LeadScoreEnqueueInput = {
  tenantId: string
  leadId: string
  conversationId?: string
  trigger: string
  triggerRef?: string
  idempotencyKey: string
  requestedAt?: Date
  debounceMs?: number
}

export function enqueueLeadScoreJob(
  transaction: Prisma.TransactionClient,
  input: LeadScoreEnqueueInput,
) {
  const transactionAdapter = {
    $transaction: async <T>(
      operation: (client: Prisma.TransactionClient) => Promise<T>,
    ) => operation(transaction),
  } as unknown as PrismaClient
  return createPrismaLeadScoreRepository(transactionAdapter).enqueue(input)
}

export function createPrismaLeadScoreRepository(client: PrismaClient) {
  return {
    async enqueue(input: LeadScoreEnqueueInput) {
      const requestedAt = validDate(input.requestedAt ?? new Date(), "requestedAt")
      const debounceMs = validDebounce(input.debounceMs)
      const trigger = requiredBounded(input.trigger, "trigger", 64)
      const idempotencyKey = requiredBounded(input.idempotencyKey, "idempotencyKey", 256)
      const conversationId = optionalBounded(input.conversationId, "conversationId", 256)
      const triggerRef = optionalBounded(input.triggerRef, "triggerRef", 256)
        ?? idempotencyKey
      const scopeKind = conversationId ? "conversation" : "lead"
      const scopeId = conversationId ?? input.leadId
      const dedupeKey = stableKey("lead-score-scope", scopeKind, scopeId)
      const event = queueEvent(
        trigger,
        triggerRef,
        idempotencyKey,
        new Date(requestedAt.getTime() + debounceMs),
      )

      return client.$transaction(async (transaction) => {
        const leads = await transaction.lead.findMany({
          where: { tenantId: input.tenantId, id: input.leadId },
          select: { id: true },
        })
        if (leads.length !== 1) {
          throw new Error("Lead was not found in the requested tenant")
        }
        if (conversationId) {
          const conversations = await transaction.conversation.findMany({
            where: {
              tenantId: input.tenantId,
              id: conversationId,
              leadId: input.leadId,
            },
            select: { id: true },
          })
          if (conversations.length !== 1) {
            throw new Error("Conversation was not found for the Lead in the requested tenant")
          }
        }

        const createdEnvelope = newQueueEnvelope(event)
        const job = await transaction.leadScoreJob.upsert({
          where: {
            tenantId_dedupeKey: {
              tenantId: input.tenantId,
              dedupeKey,
            },
          },
          create: {
            id: stableKey("lead-score-job", input.tenantId, dedupeKey),
            tenantId: input.tenantId,
            leadId: input.leadId,
            dedupeKey,
            trigger: serializeQueue(createdEnvelope),
            status: "pending",
            scheduledAt: new Date(event.boundary),
          },
          update: {},
        })
        if (job.leadId !== input.leadId) {
          throw new Error("Lead score debounce scope conflicts with an existing Lead")
        }

        const queue = parseQueue(job.trigger, job.scheduledAt)
        if (queue.seen.includes(event.keyHash)) {
          if (job.status !== "failed") return job
          if (queue.active.keyHash !== event.keyHash) return job
          const retryQueue: QueueEnvelope = {
            ...queue,
            generation: queue.generation + 1,
            active: event,
            pending: null,
            lastFailure: null,
          }
          return transaction.leadScoreJob.update({
            where: { id: job.id },
            data: {
              status: "pending",
              scheduledAt: new Date(event.boundary),
              trigger: serializeQueue(retryQueue),
              lockedAt: null,
              completedAt: null,
            },
          })
        }

        const seen = appendSeen(queue.seen, event.keyHash)
        if (job.status === "pending") {
          const boundary = laterDate(job.scheduledAt, new Date(event.boundary))
          const nextQueue: QueueEnvelope = {
            ...queue,
            active: { ...event, boundary: boundary.toISOString() },
            seen,
          }
          return transaction.leadScoreJob.update({
            where: { id: job.id },
            data: {
              scheduledAt: boundary,
              trigger: serializeQueue(nextQueue),
            },
          })
        }
        if (job.status === "running") {
          const currentPending = queue.pending
          const boundary = currentPending
            ? laterDate(new Date(currentPending.boundary), new Date(event.boundary))
            : new Date(event.boundary)
          const nextQueue: QueueEnvelope = {
            ...queue,
            pending: { ...event, boundary: boundary.toISOString() },
            seen,
          }
          return transaction.leadScoreJob.update({
            where: { id: job.id },
            data: {
              scheduledAt: boundary,
              trigger: serializeQueue(nextQueue),
            },
          })
        }

        const nextQueue: QueueEnvelope = {
          v: 3,
          generation: queue.generation + 1,
          active: event,
          pending: null,
          seen,
          lastFailure: null,
        }
        return transaction.leadScoreJob.update({
          where: { id: job.id },
          data: {
            status: "pending",
            scheduledAt: new Date(event.boundary),
            trigger: serializeQueue(nextQueue),
            lockedAt: null,
            completedAt: null,
          },
        })
      })
    },

    async claimNext(input: {
      tenantId: string
      now?: Date
      leaseMs?: number
    }) {
      const now = validDate(input.now ?? new Date(), "now")
      const leaseMs = validLease(input.leaseMs)
      const expiredBefore = new Date(now.getTime() - leaseMs)
      return client.$transaction(async (transaction) => {
        const candidates = await transaction.leadScoreJob.findMany({
          where: {
            tenantId: input.tenantId,
            OR: [
              { status: "pending", scheduledAt: { lte: now } },
              { status: "running", lockedAt: { lte: expiredBefore } },
            ],
          },
          orderBy: [{ scheduledAt: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          take: 10,
        })

        for (const candidate of candidates) {
          const queue = parseQueue(candidate.trigger, candidate.scheduledAt)
          const currentAttempt = parseAttempt(candidate.lastError)
          const nextAttempt: AttemptEnvelope = {
            v: 1,
            attempt: currentAttempt.attempt + 1,
          }
          const claimWhere = candidate.status === "pending"
            ? {
                tenantId: input.tenantId,
                id: candidate.id,
                status: "pending",
                scheduledAt: { lte: now },
                lastError: candidate.lastError,
                trigger: candidate.trigger,
              }
            : {
                tenantId: input.tenantId,
                id: candidate.id,
                status: "running",
                lockedAt: candidate.lockedAt,
                lastError: candidate.lastError,
                trigger: candidate.trigger,
              }
          const claimed = await transaction.leadScoreJob.updateMany({
            where: claimWhere,
            data: {
              status: "running",
              lockedAt: now,
              completedAt: null,
              lastError: serializeAttempt(nextAttempt),
              trigger: serializeQueue({ ...queue, lastFailure: null }),
            },
          })
          if (claimed.count !== 1) continue
          const job = await transaction.leadScoreJob.findUniqueOrThrow({
            where: { id: candidate.id },
          })
          return withClaimToken(job, nextAttempt.attempt)
        }
        return null
      })
    },

    async complete(input: {
      tenantId: string
      jobId: string
      claimToken: string
      score: LeadScoreResult
      semanticOutcome: SemanticOutcome
      completedAt?: Date
    }) {
      const completedAt = validDate(input.completedAt ?? new Date(), "completedAt")
      const claim = parseClaimToken(input.claimToken)
      const snapshotId = stableKey(
        "lead-score-snapshot",
        input.tenantId,
        input.jobId,
        input.claimToken,
      )

      return client.$transaction(async (transaction) => {
        const existingSnapshots = await transaction.leadScoreSnapshot.findMany({
          where: { tenantId: input.tenantId, id: snapshotId },
        })
        if (existingSnapshots.length === 1) return existingSnapshots[0]
        const fingerprint = validateCompletion(input.score, input.semanticOutcome)

        const jobs = await transaction.leadScoreJob.findMany({
          where: { tenantId: input.tenantId, id: input.jobId },
        })
        if (jobs.length !== 1) {
          throw new Error("Lead score job was not found in the requested tenant")
        }
        const job = jobs[0]
        assertClaimOwnership(job, claim)
        const queue = parseQueue(job.trigger, job.scheduledAt)

        const leads = await transaction.lead.findMany({
          where: { tenantId: input.tenantId, id: job.leadId },
          select: { id: true },
        })
        if (leads.length !== 1) {
          throw new Error("Lead was not found in the requested tenant")
        }

        const semanticEvidence = {
          messageIds: [...input.semanticOutcome.evidenceReferences.messageIds],
          evidenceIds: [...input.semanticOutcome.evidenceReferences.evidenceIds],
          semanticState: input.semanticOutcome.state,
          semanticFingerprint: fingerprint,
        }
        await transaction.leadSemanticAnalysis.create({
          data: {
            id: stableKey(
              "lead-semantic-analysis",
              input.tenantId,
              job.id,
              input.claimToken,
            ),
            tenantId: input.tenantId,
            leadId: job.leadId,
            trigger: queue.active.kind,
            signals: {
              state: input.semanticOutcome.state,
              values: [...input.semanticOutcome.signals],
            },
            evidenceReferences: semanticEvidence,
            warnings: [
              `semantic_outcome:${input.semanticOutcome.state}`,
              ...input.semanticOutcome.warnings,
            ],
            modelVersion: input.semanticOutcome.modelVersion,
            promptVersion: input.semanticOutcome.promptVersion,
            createdAt: completedAt,
          },
        })

        const snapshot = await transaction.leadScoreSnapshot.create({
          data: {
            id: snapshotId,
            tenantId: input.tenantId,
            leadId: job.leadId,
            credibilityScore: input.score.credibility,
            maturityScore: input.score.maturity,
            priorityScore: input.score.priority,
            conversionProbability: null,
            conversionState: "uncalibrated",
            ruleVersion: input.score.ruleVersion,
            modelVersion: input.semanticOutcome.modelVersion,
            promptVersion: input.semanticOutcome.promptVersion,
            trigger: queue.active.kind,
            evidenceReferences: {
              ...input.score.evidenceReferences,
              semanticState: input.semanticOutcome.state,
              semanticFingerprint: fingerprint,
            },
            reasons: input.score.reasons,
            warnings: input.score.warnings,
            createdAt: completedAt,
          },
        })

        const projected = await transaction.lead.updateMany({
          where: { tenantId: input.tenantId, id: job.leadId },
          data: {
            currentScoreSnapshotId: snapshot.id,
            currentCredibilityScore: input.score.credibility,
            currentMaturityScore: input.score.maturity,
            currentPriorityScore: input.score.priority,
            conversionProbability: null,
            conversionState: "uncalibrated",
            scoreUpdatedAt: completedAt,
          },
        })
        if (projected.count !== 1) {
          throw new Error("Lead score projection could not be updated")
        }

        const transition = completionTransition(queue, completedAt)
        const completed = await transaction.leadScoreJob.updateMany({
          where: claimWhere(input.tenantId, job.id, claim),
          data: transition,
        })
        if (completed.count !== 1) {
          throw new Error("Lead score claim token no longer owns this attempt")
        }
        return snapshot
      })
    },

    async fail(input: {
      tenantId: string
      jobId: string
      claimToken: string
      error: string
      failedAt?: Date
    }) {
      const failedAt = validDate(input.failedAt ?? new Date(), "failedAt")
      const claim = parseClaimToken(input.claimToken)
      const error = input.error.trim().slice(0, 2_000) || "Lead scoring failed"

      return client.$transaction(async (transaction) => {
        const jobs = await transaction.leadScoreJob.findMany({
          where: { tenantId: input.tenantId, id: input.jobId },
        })
        if (jobs.length !== 1) {
          throw new Error("Lead score job was not found in the requested tenant")
        }
        const job = jobs[0]
        const queue = parseQueue(job.trigger, job.scheduledAt)
        if (sameClaim(queue.lastFailure, claim)) return job
        assertClaimOwnership(job, claim)
        const attemptWithError = serializeAttempt({
          v: 1,
          attempt: claim.attempt,
          error,
        })
        const transition = failureTransition(queue, failedAt, attemptWithError, claim)
        const failed = await transaction.leadScoreJob.updateMany({
          where: claimWhere(input.tenantId, job.id, claim),
          data: transition,
        })
        if (failed.count !== 1) {
          throw new Error("Lead score claim token no longer owns this attempt")
        }
        return transaction.leadScoreJob.findUniqueOrThrow({
          where: { id: job.id },
        })
      })
    },
  }
}

function completionTransition(queue: QueueEnvelope, completedAt: Date) {
  if (!queue.pending) {
    return {
      status: "completed",
      completedAt,
      lastError: undefined,
    }
  }
  const promoted = promotePending(queue)
  return {
    status: "pending",
    scheduledAt: new Date(promoted.active.boundary),
    trigger: serializeQueue(promoted),
    lockedAt: null,
    completedAt: null,
  }
}

function failureTransition(
  queue: QueueEnvelope,
  failedAt: Date,
  attemptWithError: string,
  claim: ClaimToken,
) {
  if (!queue.pending) {
    return {
      status: "failed",
      completedAt: failedAt,
      lastError: attemptWithError,
      trigger: serializeQueue({ ...queue, lastFailure: claim }),
    }
  }
  const promoted = { ...promotePending(queue), lastFailure: claim }
  return {
    status: "pending",
    scheduledAt: new Date(promoted.active.boundary),
    trigger: serializeQueue(promoted),
    lockedAt: null,
    completedAt: null,
    lastError: attemptWithError,
  }
}

function promotePending(queue: QueueEnvelope): QueueEnvelope {
  if (!queue.pending) throw new Error("No pending Lead score event to promote")
  return {
    ...queue,
    generation: queue.generation + 1,
    active: queue.pending,
    pending: null,
  }
}

function claimWhere(tenantId: string, jobId: string, claim: ClaimToken) {
  return {
    tenantId,
    id: jobId,
    status: "running",
    lockedAt: new Date(claim.lockedAt),
    lastError: serializeAttempt({ v: 1, attempt: claim.attempt }),
  }
}

function validateCompletion(
  score: LeadScoreResult,
  outcome: SemanticOutcome,
): string {
  if (
    score.conversion.state !== "uncalibrated"
    || score.conversion.value !== null
  ) throw new Error("Conversion probability must remain uncalibrated")
  const scoreUnavailable = score.warnings.includes("semantic_analysis_unavailable")
  if ((outcome.state === "unavailable") !== scoreUnavailable) {
    throw new Error("Semantic outcome does not match the score's semantic state")
  }
  if (outcome.state === "unavailable" && score.priority !== null) {
    throw new Error("Unavailable semantic analysis cannot publish semantic priority")
  }
  const fingerprint = fingerprintSemanticOutcome(outcome.state, outcome.signals)
  if (
    !fingerprint
    || score.semanticProvenance.state !== outcome.state
    || score.semanticProvenance.fingerprint !== fingerprint
  ) throw new Error("Semantic outcome does not match score provenance")
  requiredBounded(outcome.modelVersion, "modelVersion", 256)
  requiredBounded(outcome.promptVersion, "promptVersion", 256)
  return fingerprint
}

function withClaimToken<T extends { lockedAt: Date | null }>(
  job: T,
  attempt: number,
): T & { claimToken: string } {
  if (!job.lockedAt) throw new Error("Claimed Lead score job has no lease token")
  return {
    ...job,
    claimToken: JSON.stringify({
      v: 1,
      lockedAt: job.lockedAt.toISOString(),
      attempt,
    } satisfies ClaimToken),
  }
}

function assertClaimOwnership(
  job: { status: string; lockedAt: Date | null; lastError: string | null },
  claim: ClaimToken,
): void {
  const attempt = parseAttempt(job.lastError)
  if (
    job.status !== "running"
    || !job.lockedAt
    || job.lockedAt.toISOString() !== claim.lockedAt
    || attempt.attempt !== claim.attempt
    || attempt.error !== undefined
  ) throw new Error("Lead score claim token no longer owns this attempt")
}

function parseClaimToken(value: string): ClaimToken {
  try {
    const parsed = JSON.parse(value) as Partial<ClaimToken>
    if (
      parsed.v !== 1
      || !Number.isInteger(parsed.attempt)
      || (parsed.attempt ?? 0) < 1
      || typeof parsed.lockedAt !== "string"
      || new Date(parsed.lockedAt).toISOString() !== parsed.lockedAt
    ) throw new Error("invalid")
    return parsed as ClaimToken
  } catch {
    throw new Error("claimToken must contain an exact lease timestamp and attempt")
  }
}

function newQueueEnvelope(event: QueueEvent): QueueEnvelope {
  return {
    v: 3,
    generation: 1,
    active: event,
    pending: null,
    seen: [event.keyHash],
    lastFailure: null,
  }
}

function queueEvent(
  kind: string,
  ref: string,
  idempotencyKey: string,
  boundary: Date,
): QueueEvent {
  return {
    kind,
    ref,
    keyHash: sha256(`lead-score-event:v1\0${idempotencyKey}`),
    boundary: boundary.toISOString(),
  }
}

function parseQueue(value: string, fallbackBoundary: Date): QueueEnvelope {
  try {
    const parsed = JSON.parse(value) as {
      v?: unknown
      generation?: unknown
      active?: unknown
      pending?: unknown
      seen?: unknown
      lastFailure?: unknown
    }
    if (
      !(parsed.v === 2 || parsed.v === 3)
      || typeof parsed.generation !== "number"
      || !Number.isInteger(parsed.generation)
      || parsed.generation < 1
      || !validQueueEvent(parsed.active)
      || !(parsed.pending === null || validQueueEvent(parsed.pending))
      || !Array.isArray(parsed.seen)
      || !parsed.seen.every(validHash)
      || new Set(parsed.seen).size !== parsed.seen.length
      || (parsed.v === 3
        && !(parsed.lastFailure === null || validClaimToken(parsed.lastFailure)))
    ) throw new Error("invalid")
    return {
      v: 3,
      generation: parsed.generation as number,
      active: parsed.active,
      pending: parsed.pending,
      seen: parsed.seen,
      lastFailure: parsed.v === 3
        ? parsed.lastFailure as ClaimToken | null
        : null,
    }
  } catch {
    const legacy = queueEvent(value, value, value, fallbackBoundary)
    return newQueueEnvelope(legacy)
  }
}

function validQueueEvent(value: unknown): value is QueueEvent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const event = value as Record<string, unknown>
  return typeof event.kind === "string"
    && event.kind.length > 0
    && typeof event.ref === "string"
    && event.ref.length > 0
    && validHash(event.keyHash)
    && typeof event.boundary === "string"
    && new Date(event.boundary).toISOString() === event.boundary
}

function validHash(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
}

function serializeQueue(value: QueueEnvelope): string {
  return JSON.stringify(value)
}

function validClaimToken(value: unknown): value is ClaimToken {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const claim = value as Record<string, unknown>
  return Object.keys(claim).length === 3
    && claim.v === 1
    && Number.isInteger(claim.attempt)
    && (claim.attempt as number) >= 1
    && typeof claim.lockedAt === "string"
    && new Date(claim.lockedAt).toISOString() === claim.lockedAt
}

function sameClaim(
  first: ClaimToken | null,
  second: ClaimToken,
): boolean {
  return first?.v === second.v
    && first.lockedAt === second.lockedAt
    && first.attempt === second.attempt
}

function parseAttempt(value: string | null): AttemptEnvelope {
  if (!value) return { v: 1, attempt: 0 }
  try {
    const parsed = JSON.parse(value) as Partial<AttemptEnvelope>
    if (
      parsed.v !== 1
      || !Number.isInteger(parsed.attempt)
      || (parsed.attempt ?? -1) < 0
      || (parsed.error !== undefined && typeof parsed.error !== "string")
    ) throw new Error("invalid")
    return parsed as AttemptEnvelope
  } catch {
    return { v: 1, attempt: 0, error: value.slice(0, 2_000) }
  }
}

function serializeAttempt(value: AttemptEnvelope): string {
  return JSON.stringify(value)
}

function appendSeen(seen: readonly string[], eventHash: string): string[] {
  if (seen.includes(eventHash)) return [...seen]
  return [...seen, eventHash]
}

function laterDate(first: Date, second: Date): Date {
  return first.getTime() >= second.getTime() ? first : second
}

function validDate(value: Date, name: string): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error(`${name} must be a valid date`)
  }
  return value
}

function validDebounce(value: number | undefined): number {
  if (value === undefined) return 0
  if (!Number.isFinite(value) || value < 0 || value > MAX_DEBOUNCE_MS) {
    throw new Error(`debounceMs must be between 0 and ${MAX_DEBOUNCE_MS}`)
  }
  return Math.floor(value)
}

function validLease(value: number | undefined): number {
  if (value === undefined) return DEFAULT_LEASE_MS
  if (!Number.isFinite(value) || value < 1 || value > MAX_LEASE_MS) {
    throw new Error(`leaseMs must be between 1 and ${MAX_LEASE_MS}`)
  }
  return Math.floor(value)
}

function optionalBounded(
  value: string | undefined,
  name: string,
  maximum: number,
): string | undefined {
  if (value === undefined) return undefined
  return requiredBounded(value, name, maximum)
}

function requiredBounded(value: string, name: string, maximum: number): string {
  const normalized = value.trim()
  if (!normalized || normalized.length > maximum) {
    throw new Error(`${name} must contain 1-${maximum} characters`)
  }
  return normalized
}

function stableKey(namespace: string, ...parts: string[]): string {
  const hash = createHash("sha256").update(`aivoya:${namespace}:v1\0`)
  for (const part of parts) {
    hash.update(String(Buffer.byteLength(part)))
    hash.update(":")
    hash.update(part)
  }
  return `${namespace}-${hash.digest("hex")}`
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}
