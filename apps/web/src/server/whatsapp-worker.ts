import { randomUUID } from "node:crypto"

import type { ConversationEvidenceDraftService } from "./whatsapp-message"
import {
  normalizeInboundWhatsAppMessage,
  whatsappAcknowledgementStatus,
} from "./whatsapp-message"
import type {
  AcceptedPendingWhatsAppSend,
  WhatsAppWorkerRepository,
} from "./whatsapp-prisma-repository"
import type { WhatsAppSessionManager } from "./whatsapp-session-manager"
import type {
  WhatsAppAccountRecord,
  WhatsAppEventRecord,
  WhatsAppJobRecord,
  WhatsAppPayload,
  WhatsAppRepository,
} from "./whatsapp-types"

export interface WhatsAppWorkerClock {
  now(): Date
  sleep(milliseconds: number): Promise<void>
  schedule?(milliseconds: number): WhatsAppWorkerScheduledWait
}

export interface WhatsAppWorkerScheduledWait {
  promise: Promise<void>
  cancel(): void
}

export interface WhatsAppWorkerPolicy {
  leaseDurationMs: number
  pollIntervalMs: number
  maxTextLength: number
  dailySendLimit: number
  shortWindowLimit: number
  shortWindowMs: number
  minSendDelayMs: number
  maxSendDelayMs: number
  maxJobAttempts: number
  maxEventAttempts: number
  retryBaseDelayMs: number
  retryMaxDelayMs: number
}

export interface WhatsAppWorker {
  acceptText(input: {
    accountId: string
    recipient: string
    text: string
    idempotencyKey: string
  }): Promise<AcceptedPendingWhatsAppSend>
  processNextJob(): Promise<boolean>
  processNextEvent(): Promise<boolean>
  start(): void
  stop(): Promise<void>
  health(): WhatsAppWorkerHealth
}

export interface WhatsAppWorkerPollHealth {
  lastSuccessAt: Date | null
  lastFailureAt: Date | null
}

export interface WhatsAppWorkerHealth {
  state: "starting" | "healthy" | "degraded" | "stopped"
  job: WhatsAppWorkerPollHealth
  event: WhatsAppWorkerPollHealth
}

const DEFAULT_POLICY: WhatsAppWorkerPolicy = {
  leaseDurationMs: 30_000,
  pollIntervalMs: 1_000,
  maxTextLength: 4_096,
  dailySendLimit: 30,
  shortWindowLimit: 3,
  shortWindowMs: 60_000,
  minSendDelayMs: 2_000,
  maxSendDelayMs: 5_000,
  maxJobAttempts: 5,
  maxEventAttempts: 5,
  retryBaseDelayMs: 30_000,
  retryMaxDelayMs: 15 * 60_000,
}

const AUTHENTICATION_FAILURE_THRESHOLD = 2 as const
const AUTHENTICATION_COOLDOWN_MS = 21_600_000 as const

type JobLeaseOwnership = "owned" | "lost" | "unknown"

interface JobLeaseGuard {
  start(): void
  renewNow(): Promise<JobLeaseOwnership>
  active(): boolean
  lost(): boolean
  markLost(): void
  wait(milliseconds: number): Promise<boolean>
  cancel(): void
  stop(): Promise<void>
}

export function createWhatsAppWorker(options: {
  workerId: string
  repository: WhatsAppRepository & WhatsAppWorkerRepository
  sessions: WhatsAppSessionManager
  drafts: ConversationEvidenceDraftService
  clock?: WhatsAppWorkerClock
  random?: () => number
  policy?: Partial<WhatsAppWorkerPolicy>
}): WhatsAppWorker {
  const workerId = requiredValue(options.workerId, "workerId")
  const clock = options.clock ?? systemClock()
  const random = options.random ?? Math.random
  const policy = workerPolicy({ ...DEFAULT_POLICY, ...options.policy })
  let requestedRunning = false
  let loopGeneration = 0
  let loopTask: Promise<void> | undefined
  let loopWait: WhatsAppWorkerScheduledWait | undefined
  let explicitlyStopped = false
  const pollHealth: Record<"job" | "event", {
    healthy: boolean
    lastSuccessAt: Date | null
    lastFailureAt: Date | null
  }> = {
    job: { healthy: false, lastSuccessAt: null, lastFailureAt: null },
    event: { healthy: false, lastSuccessAt: null, lastFailureAt: null },
  }
  const activeJobLeases = new Set<JobLeaseGuard>()
  const activeJobTasks = new Set<Promise<void>>()
  const activeEventTasks = new Set<Promise<void>>()
  const activePollTasks = new Set<Promise<boolean>>()

  const worker: WhatsAppWorker = {
    async acceptText(input) {
      const account = await requiredWorkerAccount(input.accountId)
      const recipient = internationalRecipient(input.recipient)
      const text = messageText(input.text, policy.maxTextLength)
      enforceDailyLimit(account, clock.now(), policy)
      return options.repository.acceptPendingSend({
        accountId: account.id,
        externalChatId: recipient,
        recipientHandle: recipient,
        text,
        idempotencyKey: manualIdempotencyKey(input.idempotencyKey),
        createdAt: clock.now(),
        availableAt: clock.now(),
        maxAttempts: policy.maxJobAttempts,
      })
    },
    async processNextJob() {
      return trackActivePoll(() => trackPoll("job", async () => {
        const now = clock.now()
        const job = await options.repository.claimJob({
          workerId,
          now,
          leaseDurationMs: policy.leaseDurationMs,
        })
        if (!job) return false
        const lease = createJobLeaseGuard(job)
        let retainedOwnership = false
        activeJobLeases.add(lease)
        const processing = (async () => {
          try {
            const initialOwnership = await lease.renewNow()
            if (initialOwnership !== "owned") return
            lease.start()
            await processJob(job, lease)
            retainedOwnership = !lease.lost()
          } finally {
            await lease.stop()
            activeJobLeases.delete(lease)
          }
        })()
        activeJobTasks.add(processing)
        try {
          await processing
        } finally {
          activeJobTasks.delete(processing)
        }
        return retainedOwnership
      }))
    },
    async processNextEvent() {
      return trackActivePoll(() => trackPoll("event", async () => {
        const now = clock.now()
        const event = await options.repository.claimEvent({
          workerId,
          now,
          leaseDurationMs: policy.leaseDurationMs,
        })
        if (!event) return false
        const processing = processEvent(event)
        activeEventTasks.add(processing)
        try {
          await processing
        } finally {
          activeEventTasks.delete(processing)
        }
        return true
      }))
    },
    start() {
      if (requestedRunning) return
      requestedRunning = true
      explicitlyStopped = false
      const generation = ++loopGeneration
      const predecessor = loopTask
      const nextLoop = (async () => {
        await predecessor?.catch(() => undefined)
        if (!requestedRunning || generation !== loopGeneration) return
        await runLoop(generation)
      })()
      loopTask = nextLoop
    },
    async stop() {
      if (requestedRunning) {
        requestedRunning = false
        loopGeneration += 1
      }
      loopWait?.cancel()
      for (const lease of activeJobLeases) lease.cancel()
      const stopping = loopTask
      await Promise.allSettled([
        stopping,
        ...activeJobTasks,
        ...activeEventTasks,
        ...activePollTasks,
      ])
      if (loopTask === stopping) loopTask = undefined
      explicitlyStopped = true
    },
    health() {
      const job = publicPollHealth(pollHealth.job)
      const event = publicPollHealth(pollHealth.event)
      return {
        state: explicitlyStopped
          ? "stopped"
          : pollHealth.job.healthy && pollHealth.event.healthy
            ? "healthy"
            : pollHealth.job.lastFailureAt || pollHealth.event.lastFailureAt
              ? "degraded"
              : "starting",
        job,
        event,
      }
    },
  }

  return worker

  async function trackActivePoll(poll: () => Promise<boolean>): Promise<boolean> {
    const processing = poll()
    activePollTasks.add(processing)
    try {
      return await processing
    } finally {
      activePollTasks.delete(processing)
    }
  }

  async function trackPoll(
    lane: "job" | "event",
    poll: () => Promise<boolean>,
  ): Promise<boolean> {
    try {
      const worked = await poll()
      pollHealth[lane].healthy = true
      pollHealth[lane].lastSuccessAt = safeNow(clock)
      return worked
    } catch (error) {
      pollHealth[lane].healthy = false
      pollHealth[lane].lastFailureAt = safeNow(clock)
      throw error
    }
  }

  async function processJob(job: WhatsAppJobRecord, lease: JobLeaseGuard): Promise<void> {
    let startedSessionKey: string | null = null
    try {
      const account = await requiredWorkerAccount(job.accountId)
      switch (job.type) {
        case "start-session":
          if (!activeAuthenticationAttempt(account, job, clock.now())) {
            await terminallyFailStartJob(job, lease)
            return
          }
          if (await lease.renewNow() !== "owned") return
          await options.sessions.start(sessionAccount(account), startOptions(job.payload))
          startedSessionKey = account.sessionKey
          if (await lease.renewNow() !== "owned") {
            await options.sessions.stop(startedSessionKey).catch(() => undefined)
            return
          }
          break
        case "stop-session":
          if (await lease.renewNow() !== "owned") return
          await options.sessions.stop(account.sessionKey)
          break
        case "delete-session": {
          if (await lease.renewNow() !== "owned") return
          await options.sessions.delete(sessionAccount(account))
          if (!lease.active()) return
          const finalized = await options.repository.finalizeAccountDeletion({
            accountId: account.id,
            jobId: job.id,
            workerId,
            completedAt: clock.now(),
          })
          if (!finalized) lease.markLost()
          return
        }
        case "send-text":
          await sendTextJob(account, job, lease)
          if (lease.active()) {
            await options.repository.recordHeartbeat(account.id, workerId, clock.now()).catch(() => undefined)
          }
          return
        default:
          throw new Error("Unsupported WhatsApp job")
      }
      if (!lease.active()) return
      const completed = await options.repository.completeJob(job.id, workerId, clock.now())
      if (!completed && startedSessionKey) {
        lease.markLost()
        await options.sessions.stop(startedSessionKey).catch(() => undefined)
        return
      }
      await options.repository.recordHeartbeat(account.id, workerId, clock.now()).catch(() => undefined)
    } catch {
      if (job.type === "start-session") {
        if (startedSessionKey) {
          await options.sessions.stop(startedSessionKey).catch(() => undefined)
        }
        if (!lease.active()) return
        await terminallyFailStartJob(job, lease)
        return
      }
      if (!lease.active()) return
      const retryAt = new Date(clock.now().getTime() + retryDelay(job.attempts, policy))
      const retainedOwnership = await options.repository.retryJob(
        job.id,
        workerId,
        retryAt,
        "WhatsApp job processing failed",
      )
      if (retainedOwnership && job.attempts >= job.maxAttempts && job.type === "send-text") {
        const messageId = payloadString(job.payload, "messageId")
        if (messageId) await options.repository.markMessageFailed(messageId, job.accountId)
      }
      if (retainedOwnership) {
        await options.repository.updateAccountLifecycle(job.accountId, {
          lastError: "WhatsApp job processing failed",
        }).catch(() => undefined)
      }
    }
  }

  async function terminallyFailStartJob(
    job: WhatsAppJobRecord,
    lease: JobLeaseGuard,
  ): Promise<void> {
    const failedAt = clock.now()
    let attemptFinalized = false
    let persistenceFailures = 0
    while (lease.active()) {
      const ownership = await lease.renewNow()
      if (ownership === "lost" || !lease.active()) return
      if (ownership === "unknown") {
        persistenceFailures += 1
        if (!await lease.wait(retryDelay(persistenceFailures, policy))) return
        continue
      }
      try {
        if (!attemptFinalized) {
          await options.repository.failAuthenticationAttempt({
            accountId: job.accountId,
            authAttemptStartedAt: job.availableAt,
            failedAt,
            error: "WhatsApp job processing failed",
            failureThreshold: AUTHENTICATION_FAILURE_THRESHOLD,
            cooldownMs: AUTHENTICATION_COOLDOWN_MS,
          })
          attemptFinalized = true
          if (!lease.active()) return
        }
        const retainedOwnership = await options.repository.failJob(
          job.id,
          workerId,
          failedAt,
          "WhatsApp job processing failed",
        )
        if (!retainedOwnership) lease.markLost()
        return
      } catch {
        persistenceFailures += 1
        if (!await lease.wait(retryDelay(persistenceFailures, policy))) return
      }
    }
  }

  async function sendTextJob(
    account: WhatsAppAccountRecord,
    job: WhatsAppJobRecord,
    lease: JobLeaseGuard,
  ): Promise<void> {
    const messageId = requiredValue(payloadString(job.payload, "messageId"), "messageId")
    const replay = await options.repository.reconcileSentJob({
      jobId: job.id,
      workerId,
      accountId: account.id,
      messageId,
      now: clock.now(),
    })
    if (replay !== "not-sent") return
    const recipient = internationalRecipient(payloadString(job.payload, "recipient"))
    const media = payloadMedia(job.payload)
    const rawText = payloadString(job.payload, "text")
    const text = rawText ? messageText(rawText, policy.maxTextLength) : ""
    if (!media && !text) messageText(rawText, policy.maxTextLength)
    const beforeDelay = clock.now()
    enforceDailyLimit(account, beforeDelay, policy)
    const rateAvailableAt = await shortWindowAvailableAt(account, beforeDelay)
    if (rateAvailableAt) {
      await options.repository.rescheduleJob({
        jobId: job.id,
        workerId,
        now: beforeDelay,
        availableAt: rateAvailableAt,
      })
      return
    }
    const delay = randomizedDelay(policy.minSendDelayMs, policy.maxSendDelayMs, random)
    if (delay > 0) await clock.sleep(delay)
    if (await lease.renewNow() !== "owned") return
    const sendAttemptToken = randomUUID()
    const sendStartedAt = clock.now()
    const attempt = await options.repository.beginSendAttempt({
      jobId: job.id,
      workerId,
      accountId: account.id,
      messageId,
      sendAttemptToken,
      startedAt: sendStartedAt,
      now: sendStartedAt,
    })
    if (attempt === "lost-lease") {
      lease.markLost()
      return
    }
    if (attempt === "state-conflict") return
    let providerAccepted = false
    try {
      let result: Awaited<ReturnType<WhatsAppSessionManager["sendText"]>>
      try {
        if (media) {
          const content = await options.repository.loadOutboundAttachment(media.attachmentId)
          if (!content) throw new Error("WhatsApp media attachment is unavailable")
          result = await options.sessions.sendMedia(
            account.sessionKey,
            recipient,
            content,
            text || undefined,
          )
        } else {
          result = await options.sessions.sendText(account.sessionKey, recipient, text)
        }
      } catch (error) {
        await options.repository.abortSendAttempt({
          accountId: account.id,
          messageId,
          sendAttemptToken,
        })
        throw error
      }
      providerAccepted = true
      let sentAt: Date
      try {
        sentAt = clock.now()
      } catch {
        await persistManualReview(job, account, messageId, sendAttemptToken, sendStartedAt, true)
        return
      }
      let acceptanceFailures = 0
      while (true) {
        try {
          const persisted = await options.repository.persistProviderAcceptance({
            jobId: job.id,
            accountId: account.id,
            messageId,
            providerMessageId: result.providerMessageId,
            sendAttemptToken,
            acceptedAt: sentAt,
          })
          if (persisted === "stale-attempt") {
            await persistManualReview(job, account, messageId, sendAttemptToken, sentAt, true)
            return
          }
          break
        } catch (error) {
          if (!transientPersistenceError(error)) {
            await persistManualReview(job, account, messageId, sendAttemptToken, sentAt, true)
            return
          }
          acceptanceFailures += 1
          await waitForPersistenceRetry(retryDelay(acceptanceFailures, policy))
        }
      }
      if (!lease.active()) return
      let finalizationFailures = 0
      while (lease.active()) {
        const ownership = await lease.renewNow()
        if (ownership === "lost") return
        try {
          const finalized = await options.repository.finalizeSentJob({
            jobId: job.id,
            workerId,
            accountId: account.id,
            messageId,
            providerMessageId: result.providerMessageId,
            sendAttemptToken,
            sentAt,
            now: clock.now(),
          })
          if (finalized === "lost-lease") {
            lease.markLost()
            return
          }
          return
        } catch (error) {
          if (!transientPersistenceError(error)) {
            await persistManualReview(job, account, messageId, sendAttemptToken, clock.now(), false)
            return
          }
          finalizationFailures += 1
          if (!await lease.wait(retryDelay(finalizationFailures, policy))) return
        }
      }
    } catch (error) {
      if (providerAccepted) return
      throw error
    }
  }

  async function persistManualReview(
    job: WhatsAppJobRecord,
    account: WhatsAppAccountRecord,
    messageId: string,
    sendAttemptToken: string,
    reviewedAt: Date,
    mustBecomeDurable: boolean,
  ): Promise<void> {
    let failures = 0
    while (true) {
      try {
        await options.repository.markSendForManualReview({
          jobId: job.id,
          accountId: account.id,
          messageId,
          sendAttemptToken,
          reviewedAt,
        })
        return
      } catch (error) {
        if (!transientPersistenceError(error) || !mustBecomeDurable) return
        failures += 1
        await waitForPersistenceRetry(retryDelay(failures, policy))
      }
    }
  }

  async function waitForPersistenceRetry(milliseconds: number): Promise<void> {
    const scheduled = (clock.schedule ?? scheduleTimeout)(milliseconds)
    await scheduled.promise
    scheduled.cancel()
  }

  function createJobLeaseGuard(job: WhatsAppJobRecord): JobLeaseGuard {
    const intervalMs = Math.max(1, Math.floor(policy.leaseDurationMs / 3))
    const schedule = clock.schedule ?? scheduleTimeout
    let stopped = false
    let ownershipLost = false
    let heartbeatTask: Promise<void> | undefined
    let stopHeartbeat!: () => void
    const stoppedSignal = new Promise<void>((resolve) => {
      stopHeartbeat = resolve
    })
    let renewing: Promise<JobLeaseOwnership> | undefined
    const requestStop = () => {
      if (stopped) return
      stopped = true
      stopHeartbeat()
    }
    const loseOwnership = () => {
      if (ownershipLost) return
      ownershipLost = true
      stopHeartbeat()
    }

    const guard: JobLeaseGuard = {
      start() {
        if (heartbeatTask || stopped || ownershipLost) return
        heartbeatTask = (async () => {
          while (!stopped && !ownershipLost) {
            const scheduled = schedule(intervalMs)
            const completed = await Promise.race([
              scheduled.promise.then(() => true),
              stoppedSignal.then(() => false),
            ])
            scheduled.cancel()
            if (!completed) return
            if (stopped || ownershipLost) return
            await guard.renewNow()
          }
        })()
      },
      renewNow() {
        if (ownershipLost) return Promise.resolve("lost")
        if (stopped) return Promise.resolve("unknown")
        if (renewing) return renewing
        const renewal = options.repository.renewJobLease({
          jobId: job.id,
          workerId,
          now: clock.now(),
          leaseDurationMs: policy.leaseDurationMs,
        }).then<JobLeaseOwnership>((renewed) => {
          if (!renewed) {
            loseOwnership()
            return "lost"
          }
          return "owned"
        }).catch<JobLeaseOwnership>(() => "unknown").finally(() => {
          renewing = undefined
        })
        renewing = renewal
        return renewal
      },
      active: () => !stopped && !ownershipLost,
      lost: () => ownershipLost,
      markLost() {
        loseOwnership()
      },
      async wait(milliseconds) {
        if (stopped || ownershipLost) return false
        const scheduled = schedule(milliseconds)
        const completed = await Promise.race([
          scheduled.promise.then(() => true),
          stoppedSignal.then(() => false),
        ])
        scheduled.cancel()
        return completed && !stopped && !ownershipLost
      },
      cancel() {
        requestStop()
      },
      async stop() {
        requestStop()
        await heartbeatTask
      },
    }
    return guard
  }

  async function processEvent(event: WhatsAppEventRecord): Promise<void> {
    try {
      const account = await requiredWorkerAccount(event.accountId)
      if (event.type === "message-received") {
        const message = normalizeInboundWhatsAppMessage(event.payload)
        if (message) {
          const persisted = await options.repository.persistInboundMessage({
            accountId: account.id,
            externalChatId: message.externalChatId,
            providerMessageId: message.providerMessageId,
            senderHandle: message.senderHandle,
            ...(message.senderName ? { senderName: message.senderName } : {}),
            text: message.text,
            ...(message.media ? { attachment: message.media } : {}),
            occurredAt: message.occurredAt,
          })
          if (!persisted.duplicate || event.attempts > 1) {
            const draft = await options.drafts.createDraft({
              actor: persistedActor(account),
              conversationId: persisted.conversationId,
            })
            if (draft.status === "unavailable") {
              throw new Error("WhatsApp draft generation is temporarily unavailable")
            }
          }
        }
      } else if (event.type === "message-ack") {
        const status = whatsappAcknowledgementStatus(event.payload.ack)
        const providerMessageId = payloadString(event.payload, "providerMessageId")
        const occurredAt = payloadDate(event.payload, "occurredAt")
        if (status && providerMessageId && occurredAt) {
          const updated = await options.repository.updateMessageAcknowledgement(
            account.id,
            providerMessageId,
            status,
            occurredAt,
          )
          if (!updated) {
            const now = clock.now()
            const retryAt = event.attempts < Math.min(event.maxAttempts, policy.maxEventAttempts)
              ? new Date(now.getTime() + retryDelay(Math.max(1, event.attempts), policy))
              : undefined
            await options.repository.failEvent(
              event.id,
              workerId,
              "WhatsApp acknowledgment is awaiting its message",
              retryAt,
            )
            return
          }
        }
      }
      await options.repository.completeEvent(event.id, workerId, clock.now())
      await options.repository.recordHeartbeat(account.id, workerId, clock.now()).catch(() => undefined)
    } catch {
      const retryAt = event.attempts < Math.min(event.maxAttempts, policy.maxEventAttempts)
        ? new Date(clock.now().getTime() + retryDelay(event.attempts, policy))
        : undefined
      await options.repository.failEvent(
        event.id,
        workerId,
        "WhatsApp event processing failed",
        retryAt,
      )
    }
  }

  async function requiredWorkerAccount(accountId: string): Promise<WhatsAppAccountRecord> {
    const account = await options.repository.findWorkerAccount(requiredValue(accountId, "accountId"))
    if (!account) throw new Error("WhatsApp account not found")
    return account
  }

  async function shortWindowAvailableAt(
    account: WhatsAppAccountRecord,
    now: Date,
  ): Promise<Date | null> {
    const cutoff = now.getTime() - policy.shortWindowMs
    const recent = await options.repository.sentWindow(account.id, new Date(cutoff))
    if (recent.count < policy.shortWindowLimit || !recent.oldestSentAt) return null
    const availableAt = new Date(recent.oldestSentAt.getTime() + policy.shortWindowMs)
    return availableAt.getTime() > now.getTime() ? availableAt : null
  }

  async function runLoop(generation: number): Promise<void> {
    let consecutiveFailures = 0
    while (requestedRunning && generation === loopGeneration) {
      const [jobResult, eventResult] = await Promise.allSettled([
        worker.processNextJob(),
        worker.processNextEvent(),
      ])
      const failed = jobResult.status === "rejected" || eventResult.status === "rejected"
      consecutiveFailures = failed ? consecutiveFailures + 1 : 0
      if (!requestedRunning || generation !== loopGeneration) return
      const jobWorked = jobResult.status === "fulfilled" && jobResult.value
      const eventWorked = eventResult.status === "fulfilled" && eventResult.value
      const waitMs = failed
        ? retryDelay(consecutiveFailures, policy)
        : !jobWorked && !eventWorked
          ? policy.pollIntervalMs
          : 0
      if (waitMs > 0) await waitForNextPoll(generation, waitMs)
    }
  }

  async function waitForNextPoll(generation: number, milliseconds: number): Promise<void> {
    if (clock.schedule) {
      const scheduled = clock.schedule(milliseconds)
      loopWait = scheduled
      try {
        await scheduled.promise
      } finally {
        scheduled.cancel()
        if (loopWait === scheduled) loopWait = undefined
      }
      return
    }
    if (requestedRunning && generation === loopGeneration) await clock.sleep(milliseconds)
  }
}

function sessionAccount(account: WhatsAppAccountRecord) {
  return {
    id: account.id,
    sessionKey: account.sessionKey,
    credentialStorageKey: account.credentialStorageKey,
    authAttemptStartedAt: account.authAttemptStartedAt,
    authAttemptExpiresAt: account.authAttemptExpiresAt,
  }
}

function activeAuthenticationAttempt(
  account: WhatsAppAccountRecord,
  job: WhatsAppJobRecord,
  now: Date,
): boolean {
  return account.authAttemptStartedAt?.getTime() === job.availableAt.getTime()
    && account.authAttemptExpiresAt !== null
    && account.authAttemptExpiresAt.getTime() > now.getTime()
}

function persistedActor(account: WhatsAppAccountRecord) {
  return {
    tenantId: account.tenantId,
    userId: account.ownerUserId,
    role: "sales" as const,
  }
}

function startOptions(payload: WhatsAppPayload): { pairingPhoneNumber?: string } | undefined {
  const pairingPhoneNumber = payloadString(payload, "pairingPhoneNumber")
  return pairingPhoneNumber ? { pairingPhoneNumber } : undefined
}

function enforceDailyLimit(
  account: WhatsAppAccountRecord,
  now: Date,
  policy: WhatsAppWorkerPolicy,
): void {
  const today = now.toISOString().slice(0, 10)
  const sentToday = account.sentTodayDate === today ? account.sentToday : 0
  if (sentToday >= Math.min(account.dailyLimit, policy.dailySendLimit)) {
    throw new Error("WhatsApp daily send limit reached")
  }
}

function internationalRecipient(value: string): string {
  const normalized = value.trim().replace(/[\s()-]/g, "").replace(/^\+/, "")
  if (!/^[1-9]\d{6,14}$/.test(normalized)) {
    throw new Error("recipient must be an international phone number")
  }
  return `+${normalized}`
}

function messageText(value: string, maxLength: number): string {
  const normalized = requiredValue(value, "text")
  if (normalized.length > maxLength) throw new Error("WhatsApp text is too long")
  return normalized
}

function payloadString(payload: WhatsAppPayload, key: string): string {
  const value = payload[key]
  return typeof value === "string" ? value.trim() : ""
}

function payloadMedia(payload: WhatsAppPayload): { attachmentId: string } | null {
  const value = payload.media
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const attachmentId = (value as Record<string, unknown>).attachmentId
  return typeof attachmentId === "string" && attachmentId.trim()
    ? { attachmentId: attachmentId.trim() }
    : null
}

function payloadDate(payload: WhatsAppPayload, key: string): Date | null {
  const value = payload[key]
  const date = value instanceof Date
    ? new Date(value.getTime())
    : typeof value === "string" || typeof value === "number"
      ? new Date(value)
      : null
  return date && !Number.isNaN(date.getTime()) ? date : null
}

function requiredValue(value: string, name: string): string {
  const normalized = value.trim()
  if (!normalized) throw new Error(`${name} must not be empty`)
  return normalized
}

function manualIdempotencyKey(value: string): string {
  const normalized = requiredValue(value, "idempotencyKey")
  return normalized.startsWith("manual:") ? normalized : `manual:${normalized}`
}

function randomizedDelay(minimum: number, maximum: number, random: () => number): number {
  if (minimum === maximum) return minimum
  const unit = Math.min(1, Math.max(0, random()))
  return Math.round(minimum + (maximum - minimum) * unit)
}

function retryDelay(attempts: number, policy: WhatsAppWorkerPolicy): number {
  return Math.min(
    policy.retryMaxDelayMs,
    policy.retryBaseDelayMs * (2 ** Math.max(0, attempts - 1)),
  )
}

function safeNow(clock: WhatsAppWorkerClock): Date | null {
  try {
    return new Date(clock.now())
  } catch {
    return null
  }
}

function publicPollHealth(input: {
  lastSuccessAt: Date | null
  lastFailureAt: Date | null
}): WhatsAppWorkerPollHealth {
  return {
    lastSuccessAt: input.lastSuccessAt ? new Date(input.lastSuccessAt) : null,
    lastFailureAt: input.lastFailureAt ? new Date(input.lastFailureAt) : null,
  }
}

const TRANSIENT_PERSISTENCE_CODES = new Set([
  "SQLITE_BUSY",
  "SQLITE_LOCKED",
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2024",
  "P2034",
])

function transientPersistenceError(error: unknown): boolean {
  const code = errorCode(error)
  if (code && TRANSIENT_PERSISTENCE_CODES.has(code)) return true
  const message = error instanceof Error ? error.message.toUpperCase() : ""
  return message.includes("SQLITE_BUSY")
    || message.includes("SQLITE_LOCKED")
    || message.includes("DATABASE IS LOCKED")
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== "object" || !(("code") in error)) return ""
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code.toUpperCase() : ""
}

function workerPolicy(policy: WhatsAppWorkerPolicy): WhatsAppWorkerPolicy {
  const positive = [
    "leaseDurationMs",
    "pollIntervalMs",
    "maxTextLength",
    "dailySendLimit",
    "shortWindowLimit",
    "shortWindowMs",
    "maxJobAttempts",
    "maxEventAttempts",
    "retryBaseDelayMs",
    "retryMaxDelayMs",
  ] as const
  for (const key of positive) {
    if (!Number.isSafeInteger(policy[key]) || policy[key] <= 0) {
      throw new Error(`${key} must be a positive integer`)
    }
  }
  for (const key of ["minSendDelayMs", "maxSendDelayMs"] as const) {
    if (!Number.isSafeInteger(policy[key]) || policy[key] < 0) {
      throw new Error(`${key} must be a non-negative integer`)
    }
  }
  if (policy.maxSendDelayMs < policy.minSendDelayMs) {
    throw new Error("maxSendDelayMs must not be below minSendDelayMs")
  }
  if (policy.retryMaxDelayMs < policy.retryBaseDelayMs) {
    throw new Error("retryMaxDelayMs must not be below retryBaseDelayMs")
  }
  return policy
}

function systemClock(): WhatsAppWorkerClock {
  const sleep = (milliseconds: number) => new Promise<void>((resolve) =>
    setTimeout(resolve, milliseconds))
  return {
    now: () => new Date(),
    sleep,
    schedule: scheduleTimeout,
  }
}

function scheduleTimeout(milliseconds: number): WhatsAppWorkerScheduledWait {
  let pending = true
  let resolveWait!: () => void
  const promise = new Promise<void>((resolve) => {
    resolveWait = resolve
  })
  const timer = setTimeout(() => {
    if (!pending) return
    pending = false
    resolveWait()
  }, milliseconds)
  return {
    promise,
    cancel() {
      if (!pending) return
      pending = false
      clearTimeout(timer)
      resolveWait()
    },
  }
}
