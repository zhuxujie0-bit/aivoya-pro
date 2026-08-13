import { randomUUID } from "node:crypto"
import { rm } from "node:fs/promises"
import { isAbsolute, relative, resolve, sep, win32 } from "node:path"

import type {
  WhatsAppEngine,
  WhatsAppEngineEventMap,
  WhatsAppEngineEventName,
  WhatsAppEngineFactory,
  WhatsAppEngineOutboundMedia,
  WhatsAppEngineStartOptions,
} from "./whatsapp-engine"
import { sanitizeWhatsAppEngineError } from "./whatsapp-engine"
import type {
  EnqueueWhatsAppEventInput,
  UpdateWhatsAppAccountInput,
  WhatsAppEventType,
} from "./whatsapp-types"

export interface WhatsAppSessionAccount {
  id: string
  sessionKey: string
  credentialStorageKey: string
  authAttemptStartedAt: Date | null
  authAttemptExpiresAt: Date | null
}

export interface WhatsAppSessionClock {
  now(): Date
  sleep(milliseconds: number): Promise<void>
  schedule(milliseconds: number): WhatsAppSessionScheduledWait
}

export interface WhatsAppSessionScheduledWait {
  promise: Promise<void>
  cancel(): void
}

export interface WhatsAppCredentialStore {
  resolvePath(storageKey: string): string
  cleanup(storageKey: string): Promise<void>
}

export interface WhatsAppSessionLifecycleRepository {
  updateAccountLifecycle(accountId: string, input: UpdateWhatsAppAccountInput): Promise<unknown>
  enqueueEvent(input: EnqueueWhatsAppEventInput): Promise<unknown>
  completeAuthenticationAttempt(input: {
    accountId: string
    authAttemptStartedAt: Date
    connectedAt: Date
    phoneNumber: string
    displayName?: string
  }): Promise<boolean>
  failAuthenticationAttempt(input: {
    accountId: string
    authAttemptStartedAt: Date
    failedAt: Date
    error: string
    failureThreshold: 2
    cooldownMs: 21_600_000
  }): Promise<boolean>
}

export interface WhatsAppSessionManagerOptions {
  repository: WhatsAppSessionLifecycleRepository
  engineFactory: WhatsAppEngineFactory
  credentialStore: WhatsAppCredentialStore
  clock?: WhatsAppSessionClock
  eventIdFactory?: () => string
}

export interface WhatsAppSessionManager {
  start(account: WhatsAppSessionAccount, startOptions?: WhatsAppEngineStartOptions): Promise<void>
  stop(sessionKey: string): Promise<void>
  delete(account: WhatsAppSessionAccount): Promise<void>
  sendText(sessionKey: string, recipient: string, text: string): Promise<{ providerMessageId: string }>
  sendMedia(
    sessionKey: string,
    recipient: string,
    media: WhatsAppEngineOutboundMedia,
    caption?: string,
  ): Promise<{ providerMessageId: string }>
  getState(sessionKey: string): Promise<string | null>
}

interface ActiveSession {
  account: WhatsAppSessionAccount
  engine: WhatsAppEngine
  startOptions?: WhatsAppEngineStartOptions
  generation: number
  terminating: boolean
  unsubscribe: Array<() => void>
  initialPersistence?: Promise<unknown>
  authenticationDeadline?: WhatsAppSessionScheduledWait
  readyFinalization?: Promise<void>
}

const AUTHENTICATION_FAILURE_THRESHOLD = 2 as const
const AUTHENTICATION_COOLDOWN_MS = 21_600_000 as const

export function createWhatsAppSessionManager(options: WhatsAppSessionManagerOptions): WhatsAppSessionManager {
  const clock = options.clock ?? systemClock()
  const sessions = new Map<string, ActiveSession>()

  return {
    async start(account, startOptions) {
      const existingSession = sessions.get(account.sessionKey)
      if (existingSession?.terminating) throw new Error("WhatsApp session lifecycle operation is in progress")
      if (existingSession) {
        if (!account.authAttemptStartedAt) throw new Error("WhatsApp session is already active")
        await stopSessionForReplacement(existingSession)
      }
      const credentialPath = options.credentialStore.resolvePath(account.credentialStorageKey)
      const engine = options.engineFactory({ sessionKey: account.sessionKey, credentialPath })
      const session: ActiveSession = {
        account: { ...account },
        engine,
        startOptions: startOptions ? { ...startOptions } : undefined,
        generation: 0,
        terminating: false,
        unsubscribe: [],
      }
      sessions.set(account.sessionKey, session)
      bindSession(session)
      const initialPersistence = options.repository.updateAccountLifecycle(account.id, {
        status: "connecting",
        lastError: null,
      })
      session.initialPersistence = initialPersistence
      try {
        await initialPersistence
      } catch {
        if (!session.terminating) {
          beginTermination(session)
          if (await tryStopEngine(session)) removeSession(session)
        }
        throw new Error("WhatsApp session start failed")
      }
      assertInitialStartIsCurrent(session)
      scheduleAuthenticationDeadline(session)
      try {
        await engine.start(session.startOptions)
      } catch {
        if (!session.terminating) {
          await failSessionAuthentication(session, "WhatsApp engine start failed")
        }
        throw sanitizeWhatsAppEngineError("start")
      }
      if (!isSessionOwnedAndActive(session)) {
        await engine.stop().catch(() => undefined)
        throw new Error("WhatsApp session start was cancelled")
      }
    },

    async stop(sessionKey) {
      const session = requireSession(sessions, sessionKey)
      beginTermination(session)
      session.generation += 1
      let stopConfirmed = false
      try {
        await waitForInitialPersistence(session)
        stopConfirmed = await tryStopEngine(session)
        await waitForReadyFinalization(session)
        await options.repository.updateAccountLifecycle(session.account.id, {
          status: "stopped",
          lastDisconnectedAt: clock.now(),
        })
        if (!stopConfirmed) throw sanitizeWhatsAppEngineError("stop")
      } finally {
        if (stopConfirmed) removeSession(session)
      }
    },

    async delete(account) {
      const session = sessions.get(account.sessionKey)
      if (!session) {
        await cleanupCredentials(account.credentialStorageKey)
        return
      }
      beginTermination(session)
      session.generation += 1
      let logoutConfirmed = false
      try {
        await waitForInitialPersistence(session)
        let logoutFailed = false
        try {
          await session.engine.logout()
          logoutConfirmed = true
        } catch {
          logoutFailed = true
        }
        await waitForReadyFinalization(session)
        await options.repository.updateAccountLifecycle(session.account.id, { status: "deleting" })
        const cleanupFailed = !(await cleanupCredentials(session.account.credentialStorageKey, false))
        if (logoutFailed && cleanupFailed) throw sanitizeWhatsAppEngineError("logout and credential cleanup")
        if (logoutFailed) throw sanitizeWhatsAppEngineError("logout")
        if (cleanupFailed) throw sanitizeWhatsAppEngineError("credential cleanup")
      } finally {
        if (logoutConfirmed) removeSession(session)
      }
    },

    async sendText(sessionKey, recipient, text) {
      return requireUsableSession(sessions, sessionKey).engine.sendText(recipient, text)
    },

    async sendMedia(sessionKey, recipient, media, caption) {
      return requireUsableSession(sessions, sessionKey).engine.sendMedia(recipient, media, caption)
    },

    async getState(sessionKey) {
      return requireUsableSession(sessions, sessionKey).engine.getState()
    },
  }

  async function cleanupCredentials(storageKey: string, throwOnFailure = true): Promise<boolean> {
    try {
      await options.credentialStore.cleanup(storageKey)
      return true
    } catch {
      if (throwOnFailure) throw sanitizeWhatsAppEngineError("credential cleanup")
      return false
    }
  }

  async function stopSessionForReplacement(session: ActiveSession): Promise<void> {
    beginTermination(session)
    session.generation += 1
    await waitForInitialPersistence(session)
    const stopConfirmed = await tryStopEngine(session)
    await waitForReadyFinalization(session)
    if (!stopConfirmed) throw sanitizeWhatsAppEngineError("stop")
    removeSession(session)
  }

  function bindSession(session: ActiveSession): void {
    const bind = <Name extends WhatsAppEngineEventName>(
      name: Name,
      listener: (event: WhatsAppEngineEventMap[Name]) => Promise<void>,
    ) => {
      session.unsubscribe.push(session.engine.on(name, async (event) => {
        if (event.sessionKey !== session.account.sessionKey) return
        await listener(event)
      }))
    }

    bind("qr", async (event) => {
      await enqueue(session, "qr", { sessionKey: event.sessionKey, qr: event.qr }, "qr")
    })
    bind("pairing-code", async (event) => {
      await enqueue(session, "pairing-code", { sessionKey: event.sessionKey, code: event.code }, "pairing")
    })
    bind("ready", async (event) => {
      if (session.readyFinalization) {
        await session.readyFinalization
        return
      }
      const finalization = finalizeReady(session, event)
      session.readyFinalization = finalization
      try {
        await finalization
      } finally {
        if (session.readyFinalization === finalization) session.readyFinalization = undefined
      }
    })
    bind("state", async (event) => {
      await enqueue(session, "session-status", {
        sessionKey: event.sessionKey,
        state: event.state,
      }, "state")
    })
    bind("message", async (event) => {
      await enqueue(session, "message-received", {
        sessionKey: event.sessionKey,
        providerMessageId: event.providerMessageId,
        chatId: event.chatId,
        senderHandle: event.senderHandle,
        ...(event.senderName ? { senderName: event.senderName } : {}),
        body: event.body,
        occurredAt: event.occurredAt.toISOString(),
        fromMe: event.fromMe,
        hasMedia: event.hasMedia,
        messageType: event.messageType,
        ...(event.media ? { media: event.media } : {}),
      }, `message:${event.providerMessageId}`, Boolean(event.providerMessageId))
    })
    bind("ack", async (event) => {
      await enqueue(session, "message-ack", {
        sessionKey: event.sessionKey,
        providerMessageId: event.providerMessageId,
        ack: event.ack,
        occurredAt: event.occurredAt.toISOString(),
      }, `ack:${event.providerMessageId}:${event.ack}`, Boolean(event.providerMessageId))
    })
    bind("auth-failure", async () => {
      await failSessionAuthentication(session, "WhatsApp authentication failed")
    })
    bind("disconnected", async () => {
      if (!tryBeginTermination(session)) return
      session.generation += 1
      let stopConfirmed = false
      try {
        await waitForInitialPersistence(session)
        stopConfirmed = await tryStopEngine(session)
        await waitForReadyFinalization(session)
        await options.repository.updateAccountLifecycle(session.account.id, {
          status: "action-required",
          lastDisconnectedAt: clock.now(),
          lastError: "WhatsApp session disconnected",
        })
      } finally {
        if (stopConfirmed) removeSession(session)
      }
    })
  }

  async function finalizeReady(session: ActiveSession, event: WhatsAppEngineEventMap["ready"]): Promise<void> {
    session.startOptions = undefined
    const now = clock.now()
    const authAttemptStartedAt = session.account.authAttemptStartedAt
    if (authAttemptStartedAt) {
      if (!event.phoneNumber) {
        await failSessionAuthentication(session, "WhatsApp authentication failed", authAttemptStartedAt, false)
        return
      }
      cancelAuthenticationDeadline(session)
      session.account.authAttemptStartedAt = null
      session.account.authAttemptExpiresAt = null
      let completed: boolean
      try {
        completed = await options.repository.completeAuthenticationAttempt({
          accountId: session.account.id,
          authAttemptStartedAt,
          connectedAt: now,
          phoneNumber: event.phoneNumber,
          ...(event.displayName ? { displayName: event.displayName } : {}),
        })
      } catch {
        if (tryBeginTermination(session)) {
          if (await tryStopEngine(session)) removeSession(session)
        }
        throw new Error("WhatsApp session ready finalization failed")
      }
      if (!completed) {
        if (tryBeginTermination(session)) {
          if (await tryStopEngine(session)) removeSession(session)
        }
        return
      }
    } else {
      await options.repository.updateAccountLifecycle(session.account.id, {
        status: "connected",
        phoneNumber: event.phoneNumber,
        ...(event.displayName ? { displayName: event.displayName } : {}),
        lastConnectedAt: now,
        lastActivityAt: now,
        lastError: null,
      })
    }
    if (!isSessionOwnedAndActive(session)) return
    await enqueue(session, "session-status", {
      sessionKey: event.sessionKey,
      state: "ready",
      phoneNumber: event.phoneNumber,
      displayName: event.displayName,
    }, "ready")
  }

  function scheduleAuthenticationDeadline(session: ActiveSession): void {
    const { authAttemptStartedAt, authAttemptExpiresAt } = session.account
    if (!authAttemptStartedAt || !authAttemptExpiresAt) return
    const scheduled = clock.schedule(Math.max(0, authAttemptExpiresAt.getTime() - clock.now().getTime()))
    session.authenticationDeadline = scheduled
    void scheduled.promise.then(async () => {
      if (session.authenticationDeadline !== scheduled) return
      session.authenticationDeadline = undefined
      await expireAuthenticationAttempt(session, authAttemptStartedAt)
    }).catch(() => undefined)
  }

  async function expireAuthenticationAttempt(session: ActiveSession, authAttemptStartedAt: Date): Promise<void> {
    await failSessionAuthentication(session, "WhatsApp authentication timed out", authAttemptStartedAt)
  }

  async function failSessionAuthentication(
    session: ActiveSession,
    error: string,
    authAttemptStartedAt = session.account.authAttemptStartedAt,
    waitForReady = true,
  ): Promise<void> {
    if (!tryBeginTermination(session)) return
    session.generation += 1
    let stopConfirmed = false
    try {
      await waitForInitialPersistence(session)
      stopConfirmed = await tryStopEngine(session)
      if (waitForReady) await waitForReadyFinalization(session)
      const failedAt = clock.now()
      if (authAttemptStartedAt) {
        await options.repository.failAuthenticationAttempt({
          accountId: session.account.id,
          authAttemptStartedAt,
          failedAt,
          error,
          failureThreshold: AUTHENTICATION_FAILURE_THRESHOLD,
          cooldownMs: AUTHENTICATION_COOLDOWN_MS,
        })
      } else {
        await options.repository.updateAccountLifecycle(session.account.id, {
          status: "action-required",
          lastDisconnectedAt: failedAt,
          lastError: error,
        })
      }
    } finally {
      if (stopConfirmed) removeSession(session)
    }
  }

  async function enqueue(
    session: ActiveSession,
    type: WhatsAppEventType,
    payload: Record<string, unknown>,
    identity: string,
    stableIdentity = false,
  ): Promise<void> {
    const providerEventId = stableIdentity
      ? `${session.account.sessionKey}:${identity}`
      : `${session.account.sessionKey}:${identity}:${options.eventIdFactory?.() ?? randomUUID()}`
    await options.repository.enqueueEvent({
      accountId: session.account.id,
      providerEventId,
      type,
      payload,
      availableAt: clock.now(),
    })
  }

  function beginTermination(session: ActiveSession): void {
    if (!tryBeginTermination(session)) throw new Error("WhatsApp session lifecycle operation is in progress")
  }

  function tryBeginTermination(session: ActiveSession): boolean {
    if (session.terminating || sessions.get(session.account.sessionKey) !== session) return false
    session.terminating = true
    cancelAuthenticationDeadline(session)
    unsubscribeSession(session)
    return true
  }

  function removeSession(session: ActiveSession): void {
    if (sessions.get(session.account.sessionKey) === session) sessions.delete(session.account.sessionKey)
    cancelAuthenticationDeadline(session)
    unsubscribeSession(session)
  }

  function cancelAuthenticationDeadline(session: ActiveSession): void {
    const deadline = session.authenticationDeadline
    if (!deadline) return
    session.authenticationDeadline = undefined
    deadline.cancel()
  }

  async function tryStopEngine(session: ActiveSession): Promise<boolean> {
    try {
      await session.engine.stop()
      return true
    } catch {
      return false
    }
  }

  function unsubscribeSession(session: ActiveSession): void {
    for (const unsubscribe of session.unsubscribe.splice(0)) unsubscribe()
  }

  async function waitForInitialPersistence(session: ActiveSession): Promise<void> {
    await session.initialPersistence?.catch(() => undefined)
  }

  async function waitForReadyFinalization(session: ActiveSession): Promise<void> {
    await session.readyFinalization?.catch(() => undefined)
  }

  function assertInitialStartIsCurrent(session: ActiveSession): void {
    if (!isSessionOwnedAndActive(session)) throw new Error("WhatsApp session start was cancelled")
  }

  function isSessionOwnedAndActive(session: ActiveSession): boolean {
    return !session.terminating && sessions.get(session.account.sessionKey) === session
  }
}

export function createFileSystemWhatsAppCredentialStore(sessionRoot: string): WhatsAppCredentialStore {
  if (!sessionRoot.trim()) throw new Error("WhatsApp session root is required")
  const root = resolve(sessionRoot)

  return {
    resolvePath(storageKey) {
      const normalized = storageKey.trim()
      if (!normalized) throw new Error("Credential storage key is required")
      if (isAbsolute(normalized) || win32.isAbsolute(normalized)) {
        throw new Error("Credential storage key must be relative")
      }
      const path = resolve(root, normalized.replaceAll("\\", "/"))
      const fromRoot = relative(root, path)
      const firstSegment = fromRoot.split(sep)[0]
      if (isAbsolute(fromRoot) || firstSegment === "..") {
        throw new Error("Credential storage key escapes the session root")
      }
      return path
    },
    async cleanup(storageKey) {
      const path = this.resolvePath(storageKey)
      if (path === root) throw new Error("Credential storage key must not resolve to the session root")
      await rm(path, { recursive: true, force: true })
    },
  }
}

function requireSession(sessions: Map<string, ActiveSession>, sessionKey: string): ActiveSession {
  const session = sessions.get(sessionKey)
  if (!session) throw new Error("WhatsApp session is not active")
  return session
}

function requireUsableSession(sessions: Map<string, ActiveSession>, sessionKey: string): ActiveSession {
  const session = requireSession(sessions, sessionKey)
  if (session.terminating) throw new Error("WhatsApp session lifecycle operation is in progress")
  return session
}

function systemClock(): WhatsAppSessionClock {
  return {
    now: () => new Date(),
    sleep: (milliseconds) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds)),
    schedule: scheduleTimeout,
  }
}

function scheduleTimeout(milliseconds: number): WhatsAppSessionScheduledWait {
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
