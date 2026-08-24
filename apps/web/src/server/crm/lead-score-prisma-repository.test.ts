import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { PrismaLibSql } from "@prisma/adapter-libsql"
import { PrismaClient } from "@prisma/client"
import { createClient } from "@libsql/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { LEAD_SEMANTIC_PROMPT_VERSION } from "../ai/lead-semantic-analysis"
import {
  computeLeadScores,
  LEAD_SCORING_RULE_VERSION,
} from "./lead-scoring"
import { createPrismaLeadScoreRepository } from "./lead-score-prisma-repository"

describe("Prisma lead score repository", () => {
  let directory = ""
  let prisma: PrismaClient

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "aivoya-lead-score-"))
    const databaseUrl = `file:${path.join(directory, "test.db")}`
    const migrationClient = createClient({ url: databaseUrl })
    const baseline = await readFile("prisma/migrations/20260723063040_init_task4/migration.sql", "utf8")
    const inbound = await readFile("prisma/migrations/20260729090000_inbound_email_unibox/migration.sql", "utf8")
    const whatsapp = await readFile("prisma/migrations/20260730120000_native_whatsapp_worker/migration.sql", "utf8")
    const crm = await readFile("prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql", "utf8")
    const hardening = await readFile("prisma/migrations/20260731110000_whatsapp_worker_hardening/migration.sql", "utf8")
    const sendJournal = await readFile("prisma/migrations/20260731123000_whatsapp_send_journal/migration.sql", "utf8")
    const emailIdempotency = await readFile("prisma/migrations/20260731130000_email_send_idempotency/migration.sql", "utf8")
    const authenticationSafety = await readFile("prisma/migrations/20260804090000_whatsapp_authentication_safety/migration.sql", "utf8")
    const manualAudit = await readFile("prisma/migrations/20260804143000_manual_customer_audit/migration.sql", "utf8")
    const companySocialLinks = await readFile("prisma/migrations/20260824120000_company_social_links/migration.sql", "utf8")
    await migrationClient.executeMultiple(`${baseline}\n${inbound}\n${whatsapp}\n${crm}\n${hardening}\n${sendJournal}\n${emailIdempotency}\n${authenticationSafety}\n${manualAudit}\n${companySocialLinks}`)
    migrationClient.close()
    prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: databaseUrl }) })
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it("enqueues one tenant-scoped delayed job for an idempotency key", async () => {
    await lead(prisma, "tenant-enqueue", "lead-enqueue")
    await lead(prisma, "tenant-enqueue-other", "lead-enqueue-other")
    const repository = createPrismaLeadScoreRepository(prisma)
    const requestedAt = new Date("2026-07-30T10:00:00.000Z")

    const first = await repository.enqueue({
      tenantId: "tenant-enqueue",
      leadId: "lead-enqueue",
      trigger: "inbound_email",
      idempotencyKey: "message-42",
      requestedAt,
      debounceMs: 5_000,
    })
    const retry = await repository.enqueue({
      tenantId: "tenant-enqueue",
      leadId: "lead-enqueue",
      trigger: "inbound_email",
      idempotencyKey: "message-42",
      requestedAt,
      debounceMs: 5_000,
    })
    const otherTenant = await repository.enqueue({
      tenantId: "tenant-enqueue-other",
      leadId: "lead-enqueue-other",
      trigger: "inbound_email",
      idempotencyKey: "message-42",
      requestedAt,
      debounceMs: 5_000,
    })

    expect(retry).toEqual(first)
    expect(first).toMatchObject({
      tenantId: "tenant-enqueue",
      leadId: "lead-enqueue",
      status: "pending",
      scheduledAt: new Date("2026-07-30T10:00:05.000Z"),
    })
    expect(JSON.parse(first.trigger)).toMatchObject({
      generation: 1,
      active: {
        kind: "inbound_email",
        ref: "message-42",
      },
    })
    expect(otherTenant.id).not.toBe(first.id)
    await expect(prisma.leadScoreJob.count({
      where: { tenantId: "tenant-enqueue" },
    })).resolves.toBe(1)
    await expect(repository.enqueue({
      tenantId: "tenant-enqueue",
      leadId: "lead-enqueue-other",
      trigger: "manual_rescore",
      idempotencyKey: "foreign-lead",
      requestedAt,
    })).rejects.toThrow("Lead was not found in the requested tenant")
  })

  it("debounces distinct messages per conversation while keeping separate conversations independent", async () => {
    await lead(prisma, "tenant-debounce", "lead-debounce")
    await conversation(prisma, "tenant-debounce", "conversation-debounce-a", "lead-debounce")
    await conversation(prisma, "tenant-debounce", "conversation-debounce-b", "lead-debounce")
    const repository = createPrismaLeadScoreRepository(prisma)

    const first = await repository.enqueue({
      tenantId: "tenant-debounce",
      leadId: "lead-debounce",
      conversationId: "conversation-debounce-a",
      trigger: "inbound_email",
      triggerRef: "message-a-1",
      idempotencyKey: "message-a-1",
      requestedAt: new Date("2026-07-30T10:30:00.000Z"),
      debounceMs: 5_000,
    })
    const retry = await repository.enqueue({
      tenantId: "tenant-debounce",
      leadId: "lead-debounce",
      conversationId: "conversation-debounce-a",
      trigger: "inbound_email",
      triggerRef: "message-a-1",
      idempotencyKey: "message-a-1",
      requestedAt: new Date("2026-07-30T10:31:00.000Z"),
      debounceMs: 5_000,
    })
    const coalesced = await repository.enqueue({
      tenantId: "tenant-debounce",
      leadId: "lead-debounce",
      conversationId: "conversation-debounce-a",
      trigger: "inbound_email",
      triggerRef: "message-a-2",
      idempotencyKey: "message-a-2",
      requestedAt: new Date("2026-07-30T10:30:03.000Z"),
      debounceMs: 5_000,
    })
    const sameBoundaryLatest = await repository.enqueue({
      tenantId: "tenant-debounce",
      leadId: "lead-debounce",
      conversationId: "conversation-debounce-a",
      trigger: "inbound_email",
      triggerRef: "message-a-3",
      idempotencyKey: "message-a-3",
      requestedAt: new Date("2026-07-30T10:30:03.000Z"),
      debounceMs: 5_000,
    })
    const separate = await repository.enqueue({
      tenantId: "tenant-debounce",
      leadId: "lead-debounce",
      conversationId: "conversation-debounce-b",
      trigger: "inbound_email",
      triggerRef: "message-b-1",
      idempotencyKey: "message-b-1",
      requestedAt: new Date("2026-07-30T10:30:03.000Z"),
      debounceMs: 5_000,
    })

    expect(retry).toEqual(first)
    expect(coalesced).toMatchObject({
      id: first.id,
      scheduledAt: new Date("2026-07-30T10:30:08.000Z"),
    })
    expect(coalesced.trigger).toContain("message-a-2")
    expect(sameBoundaryLatest).toMatchObject({
      id: first.id,
      scheduledAt: new Date("2026-07-30T10:30:08.000Z"),
    })
    expect(sameBoundaryLatest.trigger).toContain("message-a-3")
    expect(separate.id).not.toBe(first.id)
    await expect(prisma.leadScoreJob.count({
      where: { tenantId: "tenant-debounce" },
    })).resolves.toBe(2)
  })

  it("claims jobs atomically per tenant and safely requeues the same failed job", async () => {
    await lead(prisma, "tenant-claim", "lead-claim")
    await lead(prisma, "tenant-claim-other", "lead-claim-other")
    const repository = createPrismaLeadScoreRepository(prisma)
    const dueAt = new Date("2026-07-30T11:00:00.000Z")
    const job = await repository.enqueue({
      tenantId: "tenant-claim",
      leadId: "lead-claim",
      trigger: "inbound_email",
      idempotencyKey: "claim-event",
      requestedAt: dueAt,
    })
    await repository.enqueue({
      tenantId: "tenant-claim-other",
      leadId: "lead-claim-other",
      trigger: "inbound_email",
      idempotencyKey: "claim-event",
      requestedAt: dueAt,
    })

    const claimed = await repository.claimNext({
      tenantId: "tenant-claim",
      now: dueAt,
    })
    expect(claimed).toMatchObject({
      id: job.id,
      status: "running",
      lockedAt: dueAt,
    })
    expect(parseClaimToken(claimed!.claimToken)).toEqual({
      lockedAt: dueAt.toISOString(),
      attempt: 1,
    })
    await expect(repository.claimNext({
      tenantId: "tenant-claim",
      now: dueAt,
    })).resolves.toBeNull()
    await expect(prisma.leadScoreJob.findFirstOrThrow({
      where: { tenantId: "tenant-claim-other" },
      select: { status: true },
    })).resolves.toEqual({ status: "pending" })

    await repository.fail({
      tenantId: "tenant-claim",
      jobId: job.id,
      claimToken: claimed!.claimToken,
      error: "provider timed out",
      failedAt: new Date("2026-07-30T11:01:00.000Z"),
    })
    const requeued = await repository.enqueue({
      tenantId: "tenant-claim",
      leadId: "lead-claim",
      trigger: "inbound_email",
      idempotencyKey: "claim-event",
      requestedAt: new Date("2026-07-30T11:02:00.000Z"),
      debounceMs: 2_000,
    })
    expect(requeued).toMatchObject({
      id: job.id,
      status: "pending",
      scheduledAt: new Date("2026-07-30T11:02:02.000Z"),
      lockedAt: null,
      completedAt: null,
    })
    expect(JSON.parse(requeued.lastError!)).toMatchObject({
      attempt: 1,
      error: "provider timed out",
    })
  })

  it("rejects stale workers after fail, requeue, and reclaim of the same scoped job", async () => {
    await lead(prisma, "tenant-attempt", "lead-attempt")
    await conversation(prisma, "tenant-attempt", "conversation-attempt", "lead-attempt")
    const repository = createPrismaLeadScoreRepository(prisma)
    const first = await repository.enqueue({
      tenantId: "tenant-attempt",
      leadId: "lead-attempt",
      conversationId: "conversation-attempt",
      trigger: "inbound_email",
      triggerRef: "message-attempt-1",
      idempotencyKey: "message-attempt-1",
      requestedAt: new Date("2026-07-30T11:30:00.000Z"),
    })
    const oldClaim = await repository.claimNext({
      tenantId: "tenant-attempt",
      now: new Date("2026-07-30T11:30:00.000Z"),
    })
    expect(oldClaim?.id).toBe(first.id)
    await repository.fail({
      tenantId: "tenant-attempt",
      jobId: first.id,
      claimToken: oldClaim!.claimToken,
      error: "first attempt failed",
      failedAt: new Date("2026-07-30T11:30:01.000Z"),
    })
    const requeued = await repository.enqueue({
      tenantId: "tenant-attempt",
      leadId: "lead-attempt",
      conversationId: "conversation-attempt",
      trigger: "inbound_email",
      triggerRef: "message-attempt-2",
      idempotencyKey: "message-attempt-2",
      requestedAt: new Date("2026-07-30T11:30:00.000Z"),
    })
    expect(requeued.id).toBe(first.id)
    const newClaim = await repository.claimNext({
      tenantId: "tenant-attempt",
      now: new Date("2026-07-30T11:30:00.000Z"),
    })
    expect(newClaim?.claimToken).not.toBe(oldClaim?.claimToken)
    expect(parseClaimToken(oldClaim!.claimToken)).toEqual({
      lockedAt: "2026-07-30T11:30:00.000Z",
      attempt: 1,
    })
    expect(parseClaimToken(newClaim!.claimToken)).toEqual({
      lockedAt: "2026-07-30T11:30:00.000Z",
      attempt: 2,
    })

    const score = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: [],
      priorityFactors: {
        icpFit: 50,
        urgency: 50,
        engagement: 50,
        compliancePenalty: 0,
      },
    })
    await expect(repository.complete({
      tenantId: "tenant-attempt",
      jobId: first.id,
      claimToken: oldClaim!.claimToken,
      score,
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T11:30:03.000Z"),
    })).rejects.toThrow("claim token")
    await expect(repository.fail({
      tenantId: "tenant-attempt",
      jobId: first.id,
      claimToken: oldClaim!.claimToken,
      error: "late stale failure",
      failedAt: new Date("2026-07-30T11:30:03.000Z"),
    })).rejects.toThrow("claim token")
    await repository.complete({
      tenantId: "tenant-attempt",
      jobId: first.id,
      claimToken: newClaim!.claimToken,
      score,
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T11:30:04.000Z"),
    })
    await expect(prisma.leadScoreSnapshot.count({
      where: { tenantId: "tenant-attempt", leadId: "lead-attempt" },
    })).resolves.toBe(1)
  })

  it("reclaims a crashed running job only after its lease expires", async () => {
    await lead(prisma, "tenant-lease", "lead-lease")
    const repository = createPrismaLeadScoreRepository(prisma)
    await repository.enqueue({
      tenantId: "tenant-lease",
      leadId: "lead-lease",
      trigger: "manual_rescore",
      idempotencyKey: "lease-event",
      requestedAt: new Date("2026-07-30T11:45:00.000Z"),
    })
    const oldClaim = await repository.claimNext({
      tenantId: "tenant-lease",
      now: new Date("2026-07-30T11:45:00.000Z"),
      leaseMs: 1_000,
    })

    await expect(repository.claimNext({
      tenantId: "tenant-lease",
      now: new Date("2026-07-30T11:45:00.999Z"),
      leaseMs: 1_000,
    })).resolves.toBeNull()
    const reclaimed = await repository.claimNext({
      tenantId: "tenant-lease",
      now: new Date("2026-07-30T11:45:01.001Z"),
      leaseMs: 1_000,
    })

    expect(reclaimed).toMatchObject({
      id: oldClaim!.id,
      status: "running",
      lockedAt: new Date("2026-07-30T11:45:01.001Z"),
    })
    expect(reclaimed!.claimToken).not.toBe(oldClaim!.claimToken)
    expect(parseClaimToken(reclaimed!.claimToken)).toEqual({
      lockedAt: "2026-07-30T11:45:01.001Z",
      attempt: 2,
    })
  })

  it("queues a distinct event arriving during a run and promotes it after completion", async () => {
    await lead(prisma, "tenant-running-complete", "lead-running-complete")
    await conversation(
      prisma,
      "tenant-running-complete",
      "conversation-running-complete",
      "lead-running-complete",
    )
    const repository = createPrismaLeadScoreRepository(prisma)
    await repository.enqueue({
      tenantId: "tenant-running-complete",
      leadId: "lead-running-complete",
      conversationId: "conversation-running-complete",
      trigger: "inbound_email",
      triggerRef: "message-running-1",
      idempotencyKey: "message-running-1",
      requestedAt: new Date("2026-07-30T11:50:00.000Z"),
    })
    const claim = await repository.claimNext({
      tenantId: "tenant-running-complete",
      now: new Date("2026-07-30T11:50:00.000Z"),
    })
    const whileRunning = await repository.enqueue({
      tenantId: "tenant-running-complete",
      leadId: "lead-running-complete",
      conversationId: "conversation-running-complete",
      trigger: "inbound_email",
      triggerRef: "message-running-2",
      idempotencyKey: "message-running-2",
      requestedAt: new Date("2026-07-30T11:50:01.000Z"),
      debounceMs: 5_000,
    })

    expect(whileRunning.status).toBe("running")
    expect(whileRunning.scheduledAt).toEqual(new Date("2026-07-30T11:50:06.000Z"))
    expect(JSON.parse(whileRunning.trigger)).toMatchObject({
      active: { ref: "message-running-1" },
      pending: { ref: "message-running-2" },
    })
    await repository.complete({
      tenantId: "tenant-running-complete",
      jobId: claim!.id,
      claimToken: claim!.claimToken,
      score: emptySuccessfulScore(),
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T11:50:02.000Z"),
    })

    const promoted = await prisma.leadScoreJob.findUniqueOrThrow({
      where: { id: claim!.id },
    })
    expect(promoted).toMatchObject({
      status: "pending",
      scheduledAt: new Date("2026-07-30T11:50:06.000Z"),
      lockedAt: null,
      completedAt: null,
    })
    expect(JSON.parse(promoted.trigger)).toMatchObject({
      generation: 2,
      active: { ref: "message-running-2" },
      pending: null,
    })
    const nextClaim = await repository.claimNext({
      tenantId: "tenant-running-complete",
      now: new Date("2026-07-30T11:50:06.000Z"),
    })
    expect(parseClaimToken(nextClaim!.claimToken).attempt).toBe(2)
  })

  it("queues a distinct event arriving during a run and promotes it after failure", async () => {
    await lead(prisma, "tenant-running-fail", "lead-running-fail")
    await conversation(
      prisma,
      "tenant-running-fail",
      "conversation-running-fail",
      "lead-running-fail",
    )
    const repository = createPrismaLeadScoreRepository(prisma)
    await repository.enqueue({
      tenantId: "tenant-running-fail",
      leadId: "lead-running-fail",
      conversationId: "conversation-running-fail",
      trigger: "inbound_email",
      triggerRef: "message-fail-1",
      idempotencyKey: "message-fail-1",
      requestedAt: new Date("2026-07-30T11:55:00.000Z"),
    })
    const claim = await repository.claimNext({
      tenantId: "tenant-running-fail",
      now: new Date("2026-07-30T11:55:00.000Z"),
    })
    await repository.enqueue({
      tenantId: "tenant-running-fail",
      leadId: "lead-running-fail",
      conversationId: "conversation-running-fail",
      trigger: "inbound_email",
      triggerRef: "message-fail-2",
      idempotencyKey: "message-fail-2",
      requestedAt: new Date("2026-07-30T11:55:01.000Z"),
      debounceMs: 5_000,
    })

    await repository.fail({
      tenantId: "tenant-running-fail",
      jobId: claim!.id,
      claimToken: claim!.claimToken,
      error: "attempt failed",
      failedAt: new Date("2026-07-30T11:55:02.000Z"),
    })

    const promoted = await prisma.leadScoreJob.findUniqueOrThrow({
      where: { id: claim!.id },
    })
    expect(promoted).toMatchObject({
      status: "pending",
      scheduledAt: new Date("2026-07-30T11:55:06.000Z"),
      lockedAt: null,
      completedAt: null,
    })
    expect(JSON.parse(promoted.trigger)).toMatchObject({
      generation: 2,
      active: { ref: "message-fail-2" },
      pending: null,
    })
    await expect(repository.claimNext({
      tenantId: "tenant-running-fail",
      now: new Date("2026-07-30T11:55:06.000Z"),
    })).resolves.toMatchObject({ id: claim!.id, status: "running" })
  })

  it("retries only the failed active event and ignores older coalesced duplicates", async () => {
    await lead(prisma, "tenant-failed-active", "lead-failed-active")
    await conversation(
      prisma,
      "tenant-failed-active",
      "conversation-failed-active",
      "lead-failed-active",
    )
    const repository = createPrismaLeadScoreRepository(prisma)
    const enqueue = (key: string, time: string) => repository.enqueue({
      tenantId: "tenant-failed-active",
      leadId: "lead-failed-active",
      conversationId: "conversation-failed-active",
      trigger: "inbound_email",
      triggerRef: `message-${key}`,
      idempotencyKey: key,
      requestedAt: new Date(time),
    })

    await enqueue("A", "2026-07-30T11:57:00.000Z")
    const activeB = await enqueue("B", "2026-07-30T11:57:01.000Z")
    expect(JSON.parse(activeB.trigger)).toMatchObject({
      generation: 1,
      active: { ref: "message-B" },
    })
    const firstClaim = await repository.claimNext({
      tenantId: "tenant-failed-active",
      now: new Date("2026-07-30T11:57:01.000Z"),
    })
    const firstFailure = await repository.fail({
      tenantId: "tenant-failed-active",
      jobId: firstClaim!.id,
      claimToken: firstClaim!.claimToken,
      error: "B failed",
      failedAt: new Date("2026-07-30T11:57:02.000Z"),
    })

    const delayedA = await enqueue("A", "2026-07-30T12:57:00.000Z")
    expect(delayedA).toEqual(firstFailure)
    expect(delayedA.status).toBe("failed")
    expect(JSON.parse(delayedA.trigger)).toMatchObject({
      generation: 1,
      active: { ref: "message-B" },
    })

    const retryB = await enqueue("B", "2026-07-30T12:58:00.000Z")
    expect(retryB.status).toBe("pending")
    expect(JSON.parse(retryB.trigger)).toMatchObject({
      generation: 2,
      active: { ref: "message-B" },
    })
    const secondClaim = await repository.claimNext({
      tenantId: "tenant-failed-active",
      now: new Date("2026-07-30T12:58:00.000Z"),
    })
    await repository.fail({
      tenantId: "tenant-failed-active",
      jobId: secondClaim!.id,
      claimToken: secondClaim!.claimToken,
      error: "B failed again",
      failedAt: new Date("2026-07-30T12:58:01.000Z"),
    })

    const newC = await enqueue("C", "2026-07-30T12:59:00.000Z")
    expect(newC.status).toBe("pending")
    expect(JSON.parse(newC.trigger)).toMatchObject({
      generation: 3,
      active: { ref: "message-C" },
    })
  })

  it("retains more than 128 historical idempotency hashes across completion", async () => {
    await lead(prisma, "tenant-long-history", "lead-long-history")
    await conversation(
      prisma,
      "tenant-long-history",
      "conversation-long-history",
      "lead-long-history",
    )
    const repository = createPrismaLeadScoreRepository(prisma)

    let job = await repository.enqueue({
      tenantId: "tenant-long-history",
      leadId: "lead-long-history",
      conversationId: "conversation-long-history",
      trigger: "inbound_email",
      triggerRef: "message-history-0",
      idempotencyKey: "history-0",
      requestedAt: new Date("2026-07-30T12:10:00.000Z"),
    })
    for (let index = 1; index < 130; index += 1) {
      job = await repository.enqueue({
        tenantId: "tenant-long-history",
        leadId: "lead-long-history",
        conversationId: "conversation-long-history",
        trigger: "inbound_email",
        triggerRef: `message-history-${index}`,
        idempotencyKey: `history-${index}`,
        requestedAt: new Date(1785413400000 + index),
      })
    }
    expect(JSON.parse(job.trigger).seen).toHaveLength(130)
    const claim = await repository.claimNext({
      tenantId: "tenant-long-history",
      now: new Date("2026-07-30T12:10:01.000Z"),
    })
    await repository.complete({
      tenantId: "tenant-long-history",
      jobId: claim!.id,
      claimToken: claim!.claimToken,
      score: emptySuccessfulScore(),
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T12:10:02.000Z"),
    })
    const completed = await prisma.leadScoreJob.findUniqueOrThrow({
      where: { id: job.id },
    })

    const oldRetry = await repository.enqueue({
      tenantId: "tenant-long-history",
      leadId: "lead-long-history",
      conversationId: "conversation-long-history",
      trigger: "inbound_email",
      triggerRef: "message-history-0",
      idempotencyKey: "history-0",
      requestedAt: new Date("2026-07-31T12:10:00.000Z"),
    })
    expect(oldRetry).toEqual(completed)
    expect(oldRetry.status).toBe("completed")
    expect(JSON.parse(oldRetry.trigger).seen).toHaveLength(130)
  })

  it("returns the same terminal failure for a repeated failure claim without mutation", async () => {
    await lead(prisma, "tenant-fail-retry", "lead-fail-retry")
    const repository = createPrismaLeadScoreRepository(prisma)
    const claim = await dueClaimedJob(repository, {
      tenantId: "tenant-fail-retry",
      leadId: "lead-fail-retry",
      idempotencyKey: "fail-retry",
      now: new Date("2026-07-30T12:20:00.000Z"),
    })

    const first = await repository.fail({
      tenantId: "tenant-fail-retry",
      jobId: claim.id,
      claimToken: claim.claimToken,
      error: "first durable failure",
      failedAt: new Date("2026-07-30T12:20:01.000Z"),
    })
    const retry = await repository.fail({
      tenantId: "tenant-fail-retry",
      jobId: claim.id,
      claimToken: claim.claimToken,
      error: "must not overwrite",
      failedAt: new Date("2026-07-30T12:20:02.000Z"),
    })

    expect(retry).toEqual(first)
    await expect(repository.fail({
      tenantId: "tenant-fail-retry",
      jobId: claim.id,
      claimToken: changedAttemptToken(claim.claimToken),
      error: "stale different token",
      failedAt: new Date("2026-07-30T12:20:03.000Z"),
    })).rejects.toThrow("claim token")
  })

  it("returns the same pending promotion for a repeated failure claim without mutation", async () => {
    await lead(prisma, "tenant-fail-promoted-retry", "lead-fail-promoted-retry")
    await conversation(
      prisma,
      "tenant-fail-promoted-retry",
      "conversation-fail-promoted-retry",
      "lead-fail-promoted-retry",
    )
    const repository = createPrismaLeadScoreRepository(prisma)
    await repository.enqueue({
      tenantId: "tenant-fail-promoted-retry",
      leadId: "lead-fail-promoted-retry",
      conversationId: "conversation-fail-promoted-retry",
      trigger: "inbound_email",
      triggerRef: "message-promoted-1",
      idempotencyKey: "promoted-1",
      requestedAt: new Date("2026-07-30T12:30:00.000Z"),
    })
    const claim = await repository.claimNext({
      tenantId: "tenant-fail-promoted-retry",
      now: new Date("2026-07-30T12:30:00.000Z"),
    })
    await repository.enqueue({
      tenantId: "tenant-fail-promoted-retry",
      leadId: "lead-fail-promoted-retry",
      conversationId: "conversation-fail-promoted-retry",
      trigger: "inbound_email",
      triggerRef: "message-promoted-2",
      idempotencyKey: "promoted-2",
      requestedAt: new Date("2026-07-30T12:30:01.000Z"),
      debounceMs: 5_000,
    })

    const first = await repository.fail({
      tenantId: "tenant-fail-promoted-retry",
      jobId: claim!.id,
      claimToken: claim!.claimToken,
      error: "first promoted failure",
      failedAt: new Date("2026-07-30T12:30:02.000Z"),
    })
    const retry = await repository.fail({
      tenantId: "tenant-fail-promoted-retry",
      jobId: claim!.id,
      claimToken: claim!.claimToken,
      error: "must not overwrite promotion",
      failedAt: new Date("2026-07-30T12:30:03.000Z"),
    })

    expect(retry).toEqual(first)
    expect(retry.status).toBe("pending")
    expect(JSON.parse(retry.trigger)).toMatchObject({
      generation: 2,
      active: { ref: "message-promoted-2" },
      pending: null,
    })
    await expect(repository.fail({
      tenantId: "tenant-fail-promoted-retry",
      jobId: claim!.id,
      claimToken: changedAttemptToken(claim!.claimToken),
      error: "stale different token",
      failedAt: new Date("2026-07-30T12:30:04.000Z"),
    })).rejects.toThrow("claim token")
  })

  it("does not reopen a completed exact retry but opens a new generation for a distinct event", async () => {
    await lead(prisma, "tenant-completed-retry", "lead-completed-retry")
    await conversation(
      prisma,
      "tenant-completed-retry",
      "conversation-completed-retry",
      "lead-completed-retry",
    )
    const repository = createPrismaLeadScoreRepository(prisma)
    const original = await repository.enqueue({
      tenantId: "tenant-completed-retry",
      leadId: "lead-completed-retry",
      conversationId: "conversation-completed-retry",
      trigger: "inbound_email",
      triggerRef: "message-completed-1",
      idempotencyKey: "message-completed-1",
      requestedAt: new Date("2026-07-30T11:58:00.000Z"),
    })
    const claim = await repository.claimNext({
      tenantId: "tenant-completed-retry",
      now: new Date("2026-07-30T11:58:00.000Z"),
    })
    await repository.complete({
      tenantId: "tenant-completed-retry",
      jobId: claim!.id,
      claimToken: claim!.claimToken,
      score: emptySuccessfulScore(),
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T11:58:01.000Z"),
    })
    const exactRetry = await repository.enqueue({
      tenantId: "tenant-completed-retry",
      leadId: "lead-completed-retry",
      conversationId: "conversation-completed-retry",
      trigger: "inbound_email",
      triggerRef: "message-completed-1",
      idempotencyKey: "message-completed-1",
      requestedAt: new Date("2026-07-30T12:58:00.000Z"),
      debounceMs: 5_000,
    })
    expect(exactRetry).toMatchObject({
      id: original.id,
      status: "completed",
      completedAt: new Date("2026-07-30T11:58:01.000Z"),
    })

    const distinct = await repository.enqueue({
      tenantId: "tenant-completed-retry",
      leadId: "lead-completed-retry",
      conversationId: "conversation-completed-retry",
      trigger: "inbound_email",
      triggerRef: "message-completed-2",
      idempotencyKey: "message-completed-2",
      requestedAt: new Date("2026-07-30T12:59:00.000Z"),
      debounceMs: 5_000,
    })
    expect(distinct).toMatchObject({
      id: original.id,
      status: "pending",
      scheduledAt: new Date("2026-07-30T12:59:05.000Z"),
      completedAt: null,
    })
    expect(JSON.parse(distinct.trigger)).toMatchObject({
      generation: 2,
      active: { ref: "message-completed-2" },
    })
  })

  it("atomically persists immutable analysis and score snapshots and projects the latest score", async () => {
    await lead(prisma, "tenant-success", "lead-success")
    const repository = createPrismaLeadScoreRepository(prisma)
    const job = await dueClaimedJob(repository, {
      tenantId: "tenant-success",
      leadId: "lead-success",
      idempotencyKey: "success-1",
      now: new Date("2026-07-30T12:00:00.000Z"),
    })
    const score = computeLeadScores({
      identity: { emailVerification: "verified", exactContactMatch: true },
      semanticSignals: [{
        name: "pricing_request",
        polarity: "positive",
        strength: 1,
        confidence: 1,
        reason: "The buyer asks for a quote.",
        messageIds: ["message-success"],
        evidenceIds: ["evidence-success"],
      }],
      priorityFactors: {
        icpFit: 80,
        urgency: 60,
        engagement: 50,
        compliancePenalty: 0,
      },
    })

    const completed = await repository.complete({
      tenantId: "tenant-success",
      jobId: job.id,
      claimToken: job.claimToken,
      score,
      semanticOutcome: {
        state: "succeeded",
        signals: [{
          name: "pricing_request",
          polarity: "positive",
          strength: 1,
          confidence: 1,
          reason: "The buyer asks for a quote.",
          messageIds: ["message-success"],
          evidenceIds: ["evidence-success"],
        }],
        evidenceReferences: {
          messageIds: ["message-success"],
          evidenceIds: ["evidence-success"],
        },
        warnings: [],
        modelVersion: "gpt-test",
        promptVersion: LEAD_SEMANTIC_PROMPT_VERSION,
      },
      completedAt: new Date("2026-07-30T12:00:10.000Z"),
    })
    const retry = await repository.complete({
      tenantId: "tenant-success",
      jobId: job.id,
      claimToken: job.claimToken,
      score,
      semanticOutcome: {
        state: "succeeded",
        signals: [],
        evidenceReferences: { messageIds: [], evidenceIds: [] },
        warnings: [],
        modelVersion: "ignored-on-idempotent-retry",
        promptVersion: "ignored-on-idempotent-retry",
      },
      completedAt: new Date("2026-07-30T12:01:00.000Z"),
    })

    expect(retry).toEqual(completed)
    expect(completed).toMatchObject({
      tenantId: "tenant-success",
      leadId: "lead-success",
      credibilityScore: 35,
      maturityScore: 15,
      priorityScore: 34.75,
      conversionProbability: null,
      conversionState: "uncalibrated",
      ruleVersion: LEAD_SCORING_RULE_VERSION,
      modelVersion: "gpt-test",
      promptVersion: LEAD_SEMANTIC_PROMPT_VERSION,
      trigger: "inbound_email",
      evidenceReferences: {
        messageIds: ["message-success"],
        evidenceIds: ["evidence-success"],
        semanticState: "succeeded",
        semanticFingerprint: score.semanticProvenance.fingerprint,
      },
      warnings: [],
    })
    await expect(prisma.leadSemanticAnalysis.findMany({
      where: { tenantId: "tenant-success", leadId: "lead-success" },
      select: { signals: true, evidenceReferences: true },
    })).resolves.toEqual([{
      signals: {
        state: "succeeded",
        values: [{
          name: "pricing_request",
          polarity: "positive",
          strength: 1,
          confidence: 1,
          reason: "The buyer asks for a quote.",
          messageIds: ["message-success"],
          evidenceIds: ["evidence-success"],
        }],
      },
      evidenceReferences: {
        messageIds: ["message-success"],
        evidenceIds: ["evidence-success"],
        semanticState: "succeeded",
        semanticFingerprint: score.semanticProvenance.fingerprint,
      },
    }])
    await expect(prisma.leadScoreSnapshot.findMany({
      where: { tenantId: "tenant-success", leadId: "lead-success" },
    })).resolves.toHaveLength(1)
    await expect(prisma.lead.findUniqueOrThrow({
      where: { id: "lead-success" },
      select: {
        currentScoreSnapshotId: true,
        currentCredibilityScore: true,
        currentMaturityScore: true,
        currentPriorityScore: true,
        conversionProbability: true,
        conversionState: true,
        scoreUpdatedAt: true,
      },
    })).resolves.toEqual({
      currentScoreSnapshotId: completed.id,
      currentCredibilityScore: 35,
      currentMaturityScore: 15,
      currentPriorityScore: 34.75,
      conversionProbability: null,
      conversionState: "uncalibrated",
      scoreUpdatedAt: new Date("2026-07-30T12:00:10.000Z"),
    })
  })

  it("retains the last good snapshot and projection when a later run fails", async () => {
    await lead(prisma, "tenant-retain", "lead-retain")
    const repository = createPrismaLeadScoreRepository(prisma)
    const successfulJob = await dueClaimedJob(repository, {
      tenantId: "tenant-retain",
      leadId: "lead-retain",
      idempotencyKey: "retain-success",
      now: new Date("2026-07-30T13:00:00.000Z"),
    })
    const score = computeLeadScores({
      identity: { emailVerification: "verified" },
      semanticSignals: [],
      priorityFactors: {
        icpFit: 50,
        urgency: 50,
        engagement: 50,
        compliancePenalty: 0,
      },
    })
    const snapshot = await repository.complete({
      tenantId: "tenant-retain",
      jobId: successfulJob.id,
      claimToken: successfulJob.claimToken,
      score,
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T13:00:05.000Z"),
    })
    const failedJob = await dueClaimedJob(repository, {
      tenantId: "tenant-retain",
      leadId: "lead-retain",
      idempotencyKey: "retain-failure",
      now: new Date("2026-07-30T13:01:00.000Z"),
    })

    await repository.fail({
      tenantId: "tenant-retain",
      jobId: failedJob.id,
      claimToken: failedJob.claimToken,
      error: "AI unavailable",
      failedAt: new Date("2026-07-30T13:01:05.000Z"),
    })

    await expect(prisma.leadScoreSnapshot.count({
      where: { tenantId: "tenant-retain", leadId: "lead-retain" },
    })).resolves.toBe(1)
    await expect(prisma.lead.findUniqueOrThrow({
      where: { id: "lead-retain" },
      select: { currentScoreSnapshotId: true },
    })).resolves.toEqual({ currentScoreSnapshotId: snapshot.id })
  })

  it("persists supported partial deterministic scores with pending dimensions", async () => {
    await lead(prisma, "tenant-partial", "lead-partial")
    const repository = createPrismaLeadScoreRepository(prisma)
    const job = await dueClaimedJob(repository, {
      tenantId: "tenant-partial",
      leadId: "lead-partial",
      idempotencyKey: "partial",
      now: new Date("2026-07-30T14:00:00.000Z"),
    })
    const score = computeLeadScores({
      identity: { emailVerification: "verified" },
      semanticSignals: null,
      behavioral: { replyProgression: 100 },
      priorityFactors: {
        icpFit: 50,
        urgency: 50,
        engagement: 50,
        compliancePenalty: 0,
      },
    })

    const snapshot = await repository.complete({
      tenantId: "tenant-partial",
      jobId: job.id,
      claimToken: job.claimToken,
      score,
      semanticOutcome: unavailableSemanticOutcome(),
      completedAt: new Date("2026-07-30T14:00:05.000Z"),
    })

    expect(snapshot).toMatchObject({
      credibilityScore: 25,
      maturityScore: 15,
      priorityScore: null,
      conversionProbability: null,
      conversionState: "uncalibrated",
      modelVersion: "gpt-test",
      promptVersion: LEAD_SEMANTIC_PROMPT_VERSION,
      warnings: [
        "semantic_analysis_unavailable",
        "priority_pending_semantic_analysis",
      ],
    })
    await expect(prisma.leadSemanticAnalysis.findFirstOrThrow({
      where: { tenantId: "tenant-partial", leadId: "lead-partial" },
      select: {
        signals: true,
        warnings: true,
        modelVersion: true,
        promptVersion: true,
      },
    })).resolves.toEqual({
      signals: { state: "unavailable", values: [] },
      warnings: ["semantic_outcome:unavailable", "semantic_analysis_unavailable"],
      modelVersion: "gpt-test",
      promptVersion: LEAD_SEMANTIC_PROMPT_VERSION,
    })
  })

  it("rejects a semantic outcome that does not match the score's semantic state", async () => {
    await lead(prisma, "tenant-outcome-mismatch", "lead-outcome-mismatch")
    const repository = createPrismaLeadScoreRepository(prisma)
    const job = await dueClaimedJob(repository, {
      tenantId: "tenant-outcome-mismatch",
      leadId: "lead-outcome-mismatch",
      idempotencyKey: "outcome-mismatch",
      now: new Date("2026-07-30T14:30:00.000Z"),
    })
    const pricingScore = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: [{
        name: "pricing_request",
        polarity: "positive",
        strength: 1,
        confidence: 1,
        reason: "Requests a mismatched quote.",
        messageIds: ["message-mismatch"],
        evidenceIds: ["evidence-mismatch"],
      }],
      priorityFactors: {
        icpFit: 50,
        urgency: 50,
        engagement: 50,
        compliancePenalty: 0,
      },
    })

    await expect(repository.complete({
      tenantId: "tenant-outcome-mismatch",
      jobId: job.id,
      claimToken: job.claimToken,
      score: pricingScore,
      semanticOutcome: successfulEmptySemanticOutcome(),
      completedAt: new Date("2026-07-30T14:30:01.000Z"),
    })).rejects.toThrow("Semantic outcome does not match")
    await expect(prisma.leadScoreSnapshot.count({
      where: { tenantId: "tenant-outcome-mismatch" },
    })).resolves.toBe(0)
    await expect(prisma.lead.findUniqueOrThrow({
      where: { id: "lead-outcome-mismatch" },
      select: {
        currentScoreSnapshotId: true,
        currentCredibilityScore: true,
        currentMaturityScore: true,
        currentPriorityScore: true,
      },
    })).resolves.toEqual({
      currentScoreSnapshotId: null,
      currentCredibilityScore: null,
      currentMaturityScore: null,
      currentPriorityScore: null,
    })
  })
})

async function lead(prisma: PrismaClient, tenantId: string, leadId: string) {
  const companyId = `company-for-${leadId}`
  await prisma.company.create({
    data: {
      id: companyId,
      tenantId,
      dedupKey: companyId,
      name: companyId,
      normalizedName: companyId,
      sourceIds: [],
    },
  })
  await prisma.lead.create({
    data: {
      id: leadId,
      tenantId,
      dedupKey: leadId,
      companyId,
      sourceIds: [],
      evidenceIds: [],
      scores: {},
    },
  })
}

async function conversation(
  prisma: PrismaClient,
  tenantId: string,
  conversationId: string,
  leadId: string,
) {
  await prisma.conversation.create({
    data: {
      id: conversationId,
      tenantId,
      leadId,
      channel: "email",
      externalThreadId: conversationId,
    },
  })
}

async function dueClaimedJob(
  repository: ReturnType<typeof createPrismaLeadScoreRepository>,
  input: {
    tenantId: string
    leadId: string
    idempotencyKey: string
    now: Date
  },
) {
  const enqueued = await repository.enqueue({
    ...input,
    trigger: "inbound_email",
    requestedAt: input.now,
  })
  const claimed = await repository.claimNext({
    tenantId: input.tenantId,
    now: input.now,
  })
  expect(claimed?.id).toBe(enqueued.id)
  expect(parseClaimToken(claimed!.claimToken)).toMatchObject({
    lockedAt: input.now.toISOString(),
  })
  return claimed!
}

function successfulEmptySemanticOutcome() {
  return {
    state: "succeeded" as const,
    signals: [],
    evidenceReferences: { messageIds: [], evidenceIds: [] },
    warnings: [],
    modelVersion: "gpt-test",
    promptVersion: LEAD_SEMANTIC_PROMPT_VERSION,
  }
}

function unavailableSemanticOutcome() {
  return {
    state: "unavailable" as const,
    signals: [],
    evidenceReferences: { messageIds: [], evidenceIds: [] },
    warnings: ["semantic_analysis_unavailable"],
    modelVersion: "gpt-test",
    promptVersion: LEAD_SEMANTIC_PROMPT_VERSION,
  }
}

function emptySuccessfulScore() {
  return computeLeadScores({
    identity: { exactContactMatch: true },
    semanticSignals: [],
    priorityFactors: {
      icpFit: 50,
      urgency: 50,
      engagement: 50,
      compliancePenalty: 0,
    },
  })
}

function parseClaimToken(value: string): {
  lockedAt: string
  attempt: number
} {
  const parsed = JSON.parse(value) as { lockedAt: string; attempt: number }
  return { lockedAt: parsed.lockedAt, attempt: parsed.attempt }
}

function changedAttemptToken(value: string): string {
  const parsed = JSON.parse(value) as {
    v: 1
    lockedAt: string
    attempt: number
  }
  return JSON.stringify({ ...parsed, attempt: parsed.attempt + 1 })
}
