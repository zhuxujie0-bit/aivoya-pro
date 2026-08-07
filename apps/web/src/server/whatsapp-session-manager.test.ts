import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

import type {
  WhatsAppEngine,
  WhatsAppEngineEventMap,
  WhatsAppEngineEventName,
  WhatsAppEngineListener,
  WhatsAppEngineStartOptions,
  WhatsAppEngineState,
} from "./whatsapp-engine"
import {
  createFileSystemWhatsAppCredentialStore,
  createWhatsAppSessionManager,
  type WhatsAppSessionAccount,
  type WhatsAppSessionClock,
} from "./whatsapp-session-manager"
import type { EnqueueWhatsAppEventInput, UpdateWhatsAppAccountInput } from "./whatsapp-types"

describe("WhatsApp session manager", () => {
  it("persists pairing events and moves a ready session to its provider identity", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const manager = managerWith({ engine, repository })

    await manager.start(account())
    await engine.emit("qr", { sessionKey: "session-safe", qr: "secret-qr" })
    await engine.emit("pairing-code", { sessionKey: "session-safe", code: "12345678" })
    await engine.emit("ready", {
      sessionKey: "session-safe",
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    })

    expect(repository.updates).toEqual([
      { accountId: "account-1", input: { status: "connecting", lastError: null } },
      {
        accountId: "account-1",
        input: {
          status: "connected",
          phoneNumber: "+15551234567",
          displayName: "Provider Name",
          lastConnectedAt: new Date("2026-07-30T04:00:00.000Z"),
          lastActivityAt: new Date("2026-07-30T04:00:00.000Z"),
          lastError: null,
        },
      },
    ])
    expect(repository.events.map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: "qr", payload: { sessionKey: "session-safe", qr: "secret-qr" } },
      { type: "pairing-code", payload: { sessionKey: "session-safe", code: "12345678" } },
      {
        type: "session-status",
        payload: {
          sessionKey: "session-safe",
          state: "ready",
          phoneNumber: "+15551234567",
          displayName: "Provider Name",
        },
      },
    ])
  })

  it("uses restart-unique identities for transient provider events", async () => {
    const firstRepository = new FakeLifecycleRepository()
    const secondRepository = new FakeLifecycleRepository()
    const firstEngine = new FakeWhatsAppEngine()
    const secondEngine = new FakeWhatsAppEngine()
    const first = managerWith({
      engine: firstEngine,
      repository: firstRepository,
      eventIdFactory: () => "worker-start-one",
    })
    const second = managerWith({
      engine: secondEngine,
      repository: secondRepository,
      eventIdFactory: () => "worker-start-two",
    })

    await first.start(account())
    await second.start(account())
    await firstEngine.emit("qr", { sessionKey: "session-safe", qr: "first-qr" })
    await secondEngine.emit("qr", { sessionKey: "session-safe", qr: "second-qr" })

    expect(firstRepository.events[0].providerEventId).toBe("session-safe:qr:worker-start-one")
    expect(secondRepository.events[0].providerEventId).toBe("session-safe:qr:worker-start-two")
  })

  it("requires explicit action after disconnect and never starts the engine again", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:00:00.000Z")
    const manager = managerWith({ engine, repository, clock: clock.clock })

    await manager.start(account())
    await engine.emit("disconnected", { sessionKey: "session-safe", reason: "navigation" })
    clock.advanceAll()
    await Promise.resolve()

    expect(engine.stopCalls).toBe(1)
    expect(engine.startCalls).toBe(1)
    expect(repository.updates.at(-1)).toEqual({
      accountId: "account-1",
      input: {
        status: "action-required",
        lastDisconnectedAt: new Date("2026-07-30T04:00:00.000Z"),
        lastError: "WhatsApp session disconnected",
      },
    })
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("expires one five-minute authentication attempt without extending it for QR refreshes", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:00:00.000Z")
    const manager = managerWith({ engine, repository, clock: clock.clock })

    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))
    await engine.emit("qr", { sessionKey: "session-safe", qr: "first-qr" })
    await engine.emit("qr", { sessionKey: "session-safe", qr: "second-qr" })
    await engine.emit("pairing-code", { sessionKey: "session-safe", code: "12345678" })

    expect(clock.scheduledMilliseconds()).toEqual([300_000])
    expect(repository.updates).toEqual([
      { accountId: "account-1", input: { status: "connecting", lastError: null } },
    ])
    clock.advanceNext()
    await vi.waitFor(() => expect(repository.failedAttempts).toHaveLength(1))

    expect(engine.stopCalls).toBe(1)
    expect(repository.failedAttempts).toEqual([{
      accountId: "account-1",
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      failedAt: new Date("2026-07-30T04:05:00.000Z"),
      error: "WhatsApp authentication timed out",
      failureThreshold: 2,
      cooldownMs: 21_600_000,
    }])
    expect(clock.scheduledMilliseconds()).toEqual([300_000])
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("expires while engine start is pending and settles the start through stop preemption", async () => {
    const engine = new PreemptibleStartEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:00:00.000Z")
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => engine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: clock.clock,
    })

    const starting = manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))
    await vi.waitFor(() => expect(engine.startCalls).toBe(1))
    clock.advanceNext()

    await expect(starting).rejects.toThrow("WhatsApp engine start failed")
    await vi.waitFor(() => expect(repository.failedAttempts).toHaveLength(1))
    expect(engine.stopCalls).toBe(1)
    expect(repository.failedAttempts[0].error).toBe("WhatsApp authentication timed out")
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it.each(["stop", "delete"] as const)("cancels the authentication deadline on %s without recording failure", async (operation) => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:00:00.000Z")
    const sessionAccount = account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    })
    const manager = managerWith({ engine, repository, clock: clock.clock })
    await manager.start(sessionAccount)

    if (operation === "stop") await manager.stop("session-safe")
    else await manager.delete(sessionAccount)
    clock.advanceAll()
    await Promise.resolve()

    expect(clock.cancelledCount()).toBe(1)
    expect(repository.failedAttempts).toHaveLength(0)
    expect(operation === "stop" ? engine.stopCalls : engine.logoutCalls).toBe(1)
  })

  it("completes the original authentication attempt when ready wins before expiry", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:04:00.000Z")
    const manager = managerWith({ engine, repository, clock: clock.clock })

    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))
    await engine.emit("ready", {
      sessionKey: "session-safe",
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    })
    clock.advanceAll()
    await Promise.resolve()

    expect(repository.completedAttempts).toEqual([{
      accountId: "account-1",
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      connectedAt: new Date("2026-07-30T04:04:00.000Z"),
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    }])
    expect(repository.failedAttempts).toHaveLength(0)
    expect(clock.cancelledCount()).toBe(1)
    expect(engine.stopCalls).toBe(0)
    expect(engine.active).toBe(true)
    await expect(manager.getState("session-safe")).resolves.toBe("CONNECTED")
  })

  it.each([
    ["stop", "stopped"],
    ["delete", "deleting"],
    ["disconnected", "action-required"],
    ["auth-failure", "action-required"],
  ] as const)("keeps %s durable when it overtakes ready completion", async (operation, finalStatus) => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const completionGate = deferred<void>()
    repository.completeGates.push(completionGate.promise)
    const manager = managerWith({ engine, repository })
    const sessionAccount = account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    })
    await manager.start(sessionAccount)

    const ready = engine.emit("ready", {
      sessionKey: "session-safe",
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    })
    await vi.waitFor(() => expect(repository.completedAttempts).toHaveLength(1))
    const terminal = operation === "stop"
      ? manager.stop("session-safe")
      : operation === "delete"
        ? manager.delete(sessionAccount)
        : operation === "disconnected"
          ? engine.emit("disconnected", { sessionKey: "session-safe", reason: "navigation" })
          : engine.emit("auth-failure", { sessionKey: "session-safe", error: "provider secret" })
    const terminalSettledBeforeCompletion = await settlesByNextEventLoopTurn(terminal)
    if (operation === "delete") expect(engine.logoutCalls).toBe(1)
    completionGate.resolve()
    await Promise.all([ready, terminal])

    expect(terminalSettledBeforeCompletion).toBe(false)
    expect(repository.durableStatuses.at(-1)).toBe(finalStatus)
    expect(repository.events.filter(({ type }) => type === "session-status")).toHaveLength(0)
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("keeps the original completion fence when duplicate ready events race stop", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const completionGate = deferred<void>()
    repository.completeGates.push(completionGate.promise)
    const manager = managerWith({ engine, repository })
    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))
    const readyEvent = {
      sessionKey: "session-safe",
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    }

    const firstReady = engine.emit("ready", readyEvent)
    await vi.waitFor(() => expect(repository.completedAttempts).toHaveLength(1))
    const duplicateReady = engine.emit("ready", readyEvent)
    await Promise.resolve()
    const stopping = manager.stop("session-safe")
    const stopSettledBeforeCompletion = await settlesByNextEventLoopTurn(stopping)
    completionGate.resolve()
    await Promise.all([firstReady, duplicateReady, stopping])

    expect(stopSettledBeforeCompletion).toBe(false)
    expect(repository.completedAttempts).toHaveLength(1)
    expect(repository.durableStatuses.at(-1)).toBe("stopped")
    expect(repository.events.filter(({ type }) => type === "session-status")).toHaveLength(0)
  })

  it("stops and removes the session when ready completion loses its durable predicate", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    repository.completeResults.push(false)
    const manager = managerWith({ engine, repository })
    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))

    await engine.emit("ready", {
      sessionKey: "session-safe",
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    })

    expect(repository.completedAttempts).toHaveLength(1)
    expect(repository.durableStatuses).not.toContain("connected")
    expect(engine.stopCalls).toBe(1)
    expect(repository.events.filter(({ type }) => type === "session-status")).toHaveLength(0)
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("sanitizes ready completion rejection and tears down the tracked engine", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    repository.completeResults.push(new Error("database leaked tenant-secret"))
    const manager = managerWith({ engine, repository })
    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))

    const failure = await engine.emit("ready", {
      sessionKey: "session-safe",
      phoneNumber: "+15551234567",
      displayName: "Provider Name",
    }).catch((error: unknown) => error)

    expect(failure).toEqual(new Error("WhatsApp session ready finalization failed"))
    expect(JSON.stringify(failure)).not.toContain("tenant-secret")
    expect(engine.stopCalls).toBe(1)
    expect(repository.failedAttempts).toHaveLength(0)
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it.each(["stop", "timeout", "ready-false"] as const)("keeps a same-key tombstone when %s cannot confirm engine stop", async (operation) => {
    const engine = new FakeWhatsAppEngine()
    const replacement = new FakeWhatsAppEngine()
    engine.stopResults.push(new Error("provider still running with tenant-secret"))
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:00:00.000Z")
    const sessionAccount = account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    })
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? engine : replacement,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: clock.clock,
    })
    await manager.start(sessionAccount)

    if (operation === "stop") {
      await expect(manager.stop("session-safe")).rejects.toThrow("WhatsApp engine stop failed")
    } else if (operation === "timeout") {
      clock.advanceNext()
      await vi.waitFor(() => expect(repository.failedAttempts).toHaveLength(1))
    } else {
      repository.completeResults.push(false)
      await engine.emit("ready", {
        sessionKey: "session-safe",
        phoneNumber: "+15551234567",
        displayName: "Provider Name",
      })
    }

    await expect(manager.start(sessionAccount)).rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    await expect(manager.sendText("session-safe", "15551234567@c.us", "must not send"))
      .rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    await expect(manager.getState("session-safe"))
      .rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    expect(factoryCalls).toBe(1)
    expect(engine.active).toBe(true)
  })

  it("rejects an explicit ready event without a provider phone number", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:04:00.000Z")
    const manager = managerWith({ engine, repository, clock: clock.clock })

    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))
    await engine.emit("ready", {
      sessionKey: "session-safe",
      phoneNumber: null,
      displayName: "Provider Name",
    })

    expect(repository.completedAttempts).toHaveLength(0)
    expect(repository.failedAttempts).toEqual([{
      accountId: "account-1",
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      failedAt: new Date("2026-07-30T04:04:00.000Z"),
      error: "WhatsApp authentication failed",
      failureThreshold: 2,
      cooldownMs: 21_600_000,
    }])
    expect(engine.stopCalls).toBe(1)
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("records one durable authentication failure when auth failure races the deadline", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:04:59.000Z")
    const manager = managerWith({ engine, repository, clock: clock.clock })

    await manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))
    const failing = engine.emit("auth-failure", {
      sessionKey: "session-safe",
      error: "provider leaked a secret",
    })
    clock.advanceNext()
    await failing
    await vi.waitFor(() => expect(repository.failedAttempts).toHaveLength(1))

    expect(repository.failedAttempts).toEqual([{
      accountId: "account-1",
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      failedAt: new Date("2026-07-30T04:04:59.000Z"),
      error: "WhatsApp authentication failed",
      failureThreshold: 2,
      cooldownMs: 21_600_000,
    }])
    expect(engine.stopCalls).toBe(1)
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("finalizes an explicit authentication attempt when engine start fails", async () => {
    const engine = new FakeWhatsAppEngine()
    engine.startResults.push(new Error("provider leaked a secret"))
    const repository = new FakeLifecycleRepository()
    const clock = controlledSessionClock("2026-07-30T04:00:00.000Z")
    const manager = managerWith({ engine, repository, clock: clock.clock })

    await expect(manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:05:00.000Z"),
    }))).rejects.toThrow("WhatsApp engine start failed")

    expect(clock.cancelledCount()).toBe(1)
    expect(engine.stopCalls).toBe(1)
    expect(repository.failedAttempts).toEqual([{
      accountId: "account-1",
      authAttemptStartedAt: new Date("2026-07-30T04:00:00.000Z"),
      failedAt: new Date("2026-07-30T04:00:00.000Z"),
      error: "WhatsApp engine start failed",
      failureThreshold: 2,
      cooldownMs: 21_600_000,
    }])
  })

  it("turns restored-session authentication failure into action required without counting an attempt", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const manager = managerWith({ engine, repository })
    await manager.start(account())

    await engine.emit("auth-failure", {
      sessionKey: "session-safe",
      error: "provider leaked a secret",
    })

    expect(engine.stopCalls).toBe(1)
    expect(repository.failedAttempts).toHaveLength(0)
    expect(repository.updates.at(-1)).toEqual({
      accountId: "account-1",
      input: {
        status: "action-required",
        lastDisconnectedAt: new Date("2026-07-30T04:00:00.000Z"),
        lastError: "WhatsApp authentication failed",
      },
    })
    await expect(manager.getState("session-safe")).rejects.toThrow("WhatsApp session is not active")
  })

  it("stops a connected engine before starting an explicitly requested replacement", async () => {
    const connectedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const stopGate = deferred<void>()
    connectedEngine.stopGates.push(stopGate.promise)
    const repository = new FakeLifecycleRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? connectedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: fixedClock(),
    })
    await manager.start(account())

    const replacing = manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:01:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:06:00.000Z"),
    }))
    await vi.waitFor(() => expect(connectedEngine.stopCalls).toBe(1))

    expect(factoryCalls).toBe(1)
    expect(replacementEngine.startCalls).toBe(0)
    stopGate.resolve()
    await replacing

    expect(factoryCalls).toBe(2)
    expect(connectedEngine.active).toBe(false)
    expect(replacementEngine.startCalls).toBe(1)
    expect(replacementEngine.active).toBe(true)
    expect(repository.durableStatuses).not.toContain("stopped")
  })

  it("keeps the connected engine tombstoned when explicit replacement cannot confirm stop", async () => {
    const connectedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    connectedEngine.stopResults.push(new Error("provider still running with tenant-secret"))
    const repository = new FakeLifecycleRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? connectedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: fixedClock(),
    })
    await manager.start(account())

    await expect(manager.start(account({
      authAttemptStartedAt: new Date("2026-07-30T04:01:00.000Z"),
      authAttemptExpiresAt: new Date("2026-07-30T04:06:00.000Z"),
    }))).rejects.toThrow("WhatsApp engine stop failed")

    expect(connectedEngine.stopCalls).toBe(1)
    expect(factoryCalls).toBe(1)
    expect(connectedEngine.active).toBe(true)
    expect(replacementEngine.startCalls).toBe(0)
    await expect(manager.sendText("session-safe", "15551234567@c.us", "must not send"))
      .rejects.toThrow("WhatsApp session lifecycle operation is in progress")
  })

  it("rejects the same session key until asynchronous stop and its state write finish", async () => {
    const stoppedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const stopGate = deferred<void>()
    stoppedEngine.stopGates.push(stopGate.promise)
    const repository = new FakeLifecycleRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? stoppedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: fixedClock(),
    })
    await manager.start(account())

    const stopping = manager.stop("session-safe")
    await vi.waitFor(() => expect(stoppedEngine.stopCalls).toBe(1))
    await expect(manager.start(account())).rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    expect(factoryCalls).toBe(1)

    stopGate.resolve()
    await stopping
    await manager.start(account())
    expect(factoryCalls).toBe(2)
    expect(repository.updates.at(-1)).toEqual({
      accountId: "account-1",
      input: { status: "connecting", lastError: null },
    })
  })

  it("releases the engine and listeners when the initial connecting write fails so a retry can start", async () => {
    const failedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const repository = new FailingFirstConnectingRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? failedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: fixedClock(),
    })

    await expect(manager.start(account())).rejects.toThrow("WhatsApp session start failed")

    expect(failedEngine.startCalls).toBe(0)
    expect(failedEngine.stopCalls).toBe(1)
    expect([...failedEngine.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true)

    await manager.start(account())
    expect(factoryCalls).toBe(2)
    expect(replacementEngine.startCalls).toBe(1)
  })

  it("keeps the same-key tombstone when an original start rejects during stop", async () => {
    const stoppedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const startGate = deferred<void>()
    const stopGate = deferred<void>()
    stoppedEngine.startGates.push(startGate.promise)
    stoppedEngine.startResults.push(new Error("initialization failed"))
    stoppedEngine.stopGates.push(stopGate.promise)
    const repository = new FakeLifecycleRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? stoppedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: fixedClock(),
    })

    const starting = manager.start(account())
    await vi.waitFor(() => expect(stoppedEngine.startCalls).toBe(1))
    const stopping = manager.stop("session-safe")
    await vi.waitFor(() => expect(stoppedEngine.stopCalls).toBe(1))
    startGate.resolve()
    await expect(starting).rejects.toThrow("WhatsApp engine start failed")

    await expect(manager.start(account())).rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    expect(factoryCalls).toBe(1)
    stopGate.resolve()
    await stopping
  })

  it("orders stop after a pending initial connecting commit before admitting a replacement", async () => {
    const stoppedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const repository = new GatedConnectingRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? stoppedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
      clock: fixedClock(),
    })

    const staleStart = manager.start(account())
    await repository.firstConnectingStarted.promise
    const stopping = manager.stop("session-safe")
    const stopSettledBeforeConnecting = await settlesByNextEventLoopTurn(stopping)
    const earlyReplacementError = await manager.start(account()).then(
      () => null,
      (error: unknown) => error,
    )
    repository.releaseFirstConnecting.resolve()

    await expect(staleStart).rejects.toThrow("WhatsApp session start was cancelled")
    await stopping
    if (earlyReplacementError) await manager.start(account())

    expect(repository.commits.map(({ call, input }) => ({ call, status: input.status }))).toEqual([
      { call: 1, status: "connecting" },
      { call: 2, status: "stopped" },
      { call: 3, status: "connecting" },
    ])
    expect(stopSettledBeforeConnecting).toBe(false)
    expect(earlyReplacementError).toEqual(new Error("WhatsApp session lifecycle operation is in progress"))
    expect(stoppedEngine.startCalls).toBe(0)
    expect(replacementEngine.startCalls).toBe(1)
    expect(factoryCalls).toBe(2)
  })

  it("orders delete after a pending initial connecting commit before cleanup and replacement", async () => {
    const deletedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const repository = new GatedConnectingRepository()
    const cleanup = vi.fn(async () => undefined)
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? deletedEngine : replacementEngine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, cleanup },
      clock: fixedClock(),
    })

    const staleStart = manager.start(account())
    await repository.firstConnectingStarted.promise
    const deleting = manager.delete(account())
    const deleteSettledBeforeConnecting = await settlesByNextEventLoopTurn(deleting)
    const earlyReplacementError = await manager.start(account()).then(
      () => null,
      (error: unknown) => error,
    )
    repository.releaseFirstConnecting.resolve()

    await expect(staleStart).rejects.toThrow("WhatsApp session start was cancelled")
    await deleting
    if (earlyReplacementError) await manager.start(account())

    expect(repository.commits.map(({ call, input }) => ({ call, status: input.status }))).toEqual([
      { call: 1, status: "connecting" },
      { call: 2, status: "deleting" },
      { call: 3, status: "connecting" },
    ])
    expect(deleteSettledBeforeConnecting).toBe(false)
    expect(earlyReplacementError).toEqual(new Error("WhatsApp session lifecycle operation is in progress"))
    expect(deletedEngine.startCalls).toBe(0)
    expect(deletedEngine.logoutCalls).toBe(1)
    expect(replacementEngine.startCalls).toBe(1)
    expect(factoryCalls).toBe(2)
    expect(cleanup).toHaveBeenCalledWith("accounts/account-1")
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it("rejects the same session key through asynchronous logout and credential cleanup", async () => {
    const deletedEngine = new FakeWhatsAppEngine()
    const replacementEngine = new FakeWhatsAppEngine()
    const logoutGate = deferred<void>()
    const cleanupGate = deferred<void>()
    const cleanupStarted = deferred<void>()
    deletedEngine.logoutGates.push(logoutGate.promise)
    const repository = new FakeLifecycleRepository()
    let factoryCalls = 0
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => factoryCalls++ === 0 ? deletedEngine : replacementEngine,
      credentialStore: {
        resolvePath: (key) => `/sessions/${key}`,
        async cleanup() {
          cleanupStarted.resolve()
          await cleanupGate.promise
        },
      },
      clock: fixedClock(),
    })
    await manager.start(account())

    const deleting = manager.delete(account())
    await vi.waitFor(() => expect(deletedEngine.logoutCalls).toBe(1))
    await expect(manager.start(account())).rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    logoutGate.resolve()
    await cleanupStarted.promise
    await expect(manager.start(account())).rejects.toThrow("WhatsApp session lifecycle operation is in progress")
    expect(factoryCalls).toBe(1)

    cleanupGate.resolve()
    await deleting
    await manager.start(account())
    expect(factoryCalls).toBe(2)
  })

  it("preserves credentials on stop but logs out and cleans them on delete", async () => {
    const stoppedEngine = new FakeWhatsAppEngine()
    const deletedEngine = new FakeWhatsAppEngine()
    const engines = [stoppedEngine, deletedEngine]
    const repository = new FakeLifecycleRepository()
    const cleanup = vi.fn(async () => undefined)
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => {
        const engine = engines.shift()
        if (!engine) throw new Error("unexpected engine creation")
        return engine
      },
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, cleanup },
      clock: fixedClock(),
    })

    await manager.start(account())
    await manager.stop("session-safe")

    expect(stoppedEngine.stopCalls).toBe(1)
    expect(stoppedEngine.logoutCalls).toBe(0)
    expect(cleanup).not.toHaveBeenCalled()

    await manager.start(account())
    await manager.delete(account())

    expect(deletedEngine.logoutCalls).toBe(1)
    expect(cleanup).toHaveBeenCalledWith("accounts/account-1")
  })

  it("attempts credential cleanup and returns a sanitized combined error when logout and cleanup fail", async () => {
    const engine = new FakeWhatsAppEngine()
    engine.logoutError = new Error("provider leaked /sessions/secret")
    const repository = new FakeLifecycleRepository()
    const cleanup = vi.fn(async () => { throw new Error("filesystem leaked /sessions/secret") })
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => engine,
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, cleanup },
      clock: fixedClock(),
    })
    await manager.start(account())

    await expect(manager.delete(account()))
      .rejects.toThrow("WhatsApp engine logout and credential cleanup failed")
    expect(cleanup).toHaveBeenCalledWith("accounts/account-1")
  })

  it("cleans persisted credentials when deletion resumes without an active session", async () => {
    const cleanup = vi.fn(async () => undefined)
    const repository = new FakeLifecycleRepository()
    const manager = createWhatsAppSessionManager({
      repository,
      engineFactory: () => {
        throw new Error("offline deletion must not construct an engine")
      },
      credentialStore: { resolvePath: (key) => `/sessions/${key}`, cleanup },
      clock: fixedClock(),
    })

    await manager.delete(account())

    expect(cleanup).toHaveBeenCalledWith("accounts/account-1")
    expect(repository.updates).toHaveLength(0)
  })

  it("allowlists provider event fields and never trusts tenant or owner fields", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const manager = managerWith({ engine, repository })
    await manager.start(account())

    await engine.emit("message", {
      sessionKey: "session-safe",
      providerMessageId: "message-1",
      chatId: "15551234567@c.us",
      senderHandle: "15551234567@c.us",
      senderName: "Buyer",
      body: "Need a quote",
      occurredAt: new Date("2026-07-30T03:59:00.000Z"),
      fromMe: false,
      hasMedia: false,
      messageType: "chat",
      tenantId: "attacker-tenant",
      ownerUserId: "attacker-owner",
    } as WhatsAppEngineEventMap["message"])
    await engine.emit("ack", {
      sessionKey: "session-safe",
      providerMessageId: "message-2",
      ack: 2,
      occurredAt: new Date("2026-07-30T04:00:00.000Z"),
      tenantId: "attacker-tenant",
    } as WhatsAppEngineEventMap["ack"])
    await engine.emit("state", {
      sessionKey: "session-safe",
      state: "CONNECTED",
      ownerUserId: "attacker-owner",
    } as WhatsAppEngineEventMap["state"])

    expect(repository.events.map(({ type, payload }) => ({ type, payload }))).toEqual([
      {
        type: "message-received",
        payload: {
          sessionKey: "session-safe",
          providerMessageId: "message-1",
          chatId: "15551234567@c.us",
          senderHandle: "15551234567@c.us",
          senderName: "Buyer",
          body: "Need a quote",
          occurredAt: "2026-07-30T03:59:00.000Z",
          fromMe: false,
          hasMedia: false,
          messageType: "chat",
        },
      },
      {
        type: "message-ack",
        payload: {
          sessionKey: "session-safe",
          providerMessageId: "message-2",
          ack: 2,
          occurredAt: "2026-07-30T04:00:00.000Z",
        },
      },
      { type: "session-status", payload: { sessionKey: "session-safe", state: "CONNECTED" } },
    ])
    expect(repository.events.map(({ providerEventId }) => providerEventId)).toEqual([
      "session-safe:message:message-1",
      "session-safe:ack:message-2:2",
      "session-safe:state:1",
    ])
    expect(JSON.stringify(repository.events)).not.toContain("attacker")
  })

  it("passes downloaded media through to the enqueued message event", async () => {
    const engine = new FakeWhatsAppEngine()
    const repository = new FakeLifecycleRepository()
    const manager = managerWith({ engine, repository })
    await manager.start(account())

    await engine.emit("message", {
      sessionKey: "session-safe",
      providerMessageId: "message-media-1",
      chatId: "15551234567@c.us",
      senderHandle: "15551234567@c.us",
      body: "See attached",
      occurredAt: new Date("2026-07-30T04:01:00.000Z"),
      fromMe: false,
      hasMedia: true,
      messageType: "image",
      media: { mimeType: "image/jpeg", data: "aGVsbG8=", fileName: "photo.jpg" },
    })

    expect(repository.events.map(({ type, payload }) => ({ type, payload }))).toEqual([
      {
        type: "message-received",
        payload: {
          sessionKey: "session-safe",
          providerMessageId: "message-media-1",
          chatId: "15551234567@c.us",
          senderHandle: "15551234567@c.us",
          body: "See attached",
          occurredAt: "2026-07-30T04:01:00.000Z",
          fromMe: false,
          hasMedia: true,
          messageType: "image",
          media: { mimeType: "image/jpeg", data: "aGVsbG8=", fileName: "photo.jpg" },
        },
      },
    ])
  })
})

describe("WhatsApp credential store", () => {
  const roots: string[] = []
  afterEach(async () => Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))))

  it("keeps credential paths under the configured root", async () => {
    const root = await mkdtemp(join(tmpdir(), "aivoya-whatsapp-sessions-"))
    roots.push(root)
    const store = createFileSystemWhatsAppCredentialStore(root)

    expect(store.resolvePath("accounts/account-1")).toBe(resolve(root, "accounts/account-1"))
    expect(store.resolvePath("accounts\\account-1")).toBe(resolve(root, "accounts/account-1"))
    expect(() => store.resolvePath("../outside")).toThrow("Credential storage key escapes the session root")
    expect(() => store.resolvePath("..\\outside/name")).toThrow("Credential storage key escapes the session root")
    expect(() => store.resolvePath(resolve(root, "../outside"))).toThrow("Credential storage key must be relative")
  })

  it("rejects mixed-separator traversal before cleanup can reach an outside path", async () => {
    const root = await mkdtemp(join(tmpdir(), "aivoya-whatsapp-sessions-"))
    const outsideName = `${basename(root)}-victim\\name`
    const outside = resolve(dirname(root), outsideName)
    const sentinel = join(outside, "sentinel.txt")
    roots.push(root, outside)
    await mkdir(outside)
    await writeFile(sentinel, "must survive")
    const store = createFileSystemWhatsAppCredentialStore(root)
    const maliciousKey = `../${outsideName}`

    expect(() => store.resolvePath(maliciousKey)).toThrow("Credential storage key escapes the session root")
    await expect(store.cleanup(maliciousKey)).rejects.toThrow("Credential storage key escapes the session root")
    await expect(readFile(sentinel, "utf8")).resolves.toBe("must survive")
  })
})

class FakeWhatsAppEngine implements WhatsAppEngine {
  readonly listeners = new Map<WhatsAppEngineEventName, Set<WhatsAppEngineListener<WhatsAppEngineEventName>>>()
  readonly startResults: Array<Error | undefined> = []
  readonly startGates: Array<Promise<void>> = []
  readonly stopResults: Array<Error | undefined> = []
  readonly stopGates: Array<Promise<void>> = []
  readonly logoutGates: Array<Promise<void>> = []
  readonly readyOnStartCalls = new Set<number>()
  readonly startOptions: Array<WhatsAppEngineStartOptions | undefined> = []
  startCalls = 0
  stopCalls = 0
  logoutCalls = 0
  active = false
  logoutError: Error | undefined

  on<Name extends WhatsAppEngineEventName>(name: Name, listener: WhatsAppEngineListener<Name>): () => void {
    const listeners = this.listeners.get(name) ?? new Set()
    listeners.add(listener as WhatsAppEngineListener<WhatsAppEngineEventName>)
    this.listeners.set(name, listeners)
    return () => listeners.delete(listener as WhatsAppEngineListener<WhatsAppEngineEventName>)
  }

  async emit<Name extends WhatsAppEngineEventName>(name: Name, event: WhatsAppEngineEventMap[Name]): Promise<void> {
    const listeners = this.listeners.get(name) ?? []
    await Promise.all([...listeners].map((listener) => listener(event)))
  }

  async start(options?: WhatsAppEngineStartOptions): Promise<void> {
    this.startCalls += 1
    this.startOptions.push(options ? { ...options } : undefined)
    await this.startGates.shift()
    const result = this.startResults.shift()
    if (result) throw result
    if (this.readyOnStartCalls.has(this.startCalls)) {
      await this.emit("ready", {
        sessionKey: "session-safe",
        phoneNumber: "+15551234567",
        displayName: "Ready during start",
      })
    }
    this.active = true
  }

  async stop(): Promise<void> {
    this.stopCalls += 1
    await this.stopGates.shift()
    const result = this.stopResults.shift()
    if (result) throw result
    this.active = false
  }
  async logout(): Promise<void> {
    this.logoutCalls += 1
    await this.logoutGates.shift()
    this.active = false
    if (this.logoutError) throw this.logoutError
  }
  async sendText(): Promise<{ providerMessageId: string }> { return { providerMessageId: "sent-1" } }
  async sendMedia(): Promise<{ providerMessageId: string }> { return { providerMessageId: "sent-media-1" } }
  async getState(): Promise<WhatsAppEngineState> { return "CONNECTED" }
}

class PreemptibleStartEngine extends FakeWhatsAppEngine {
  private readonly startCancelled = deferred<void>()

  override async start(options?: WhatsAppEngineStartOptions): Promise<void> {
    this.startCalls += 1
    this.startOptions.push(options ? { ...options } : undefined)
    await this.startCancelled.promise
    throw new Error("provider start cancelled")
  }

  override async stop(): Promise<void> {
    this.stopCalls += 1
    this.startCancelled.resolve()
    this.active = false
  }
}

class FakeLifecycleRepository {
  readonly updates: Array<{ accountId: string; input: UpdateWhatsAppAccountInput }> = []
  readonly events: EnqueueWhatsAppEventInput[] = []
  readonly durableStatuses: string[] = []
  readonly completeGates: Array<Promise<void>> = []
  readonly completeResults: Array<boolean | Error> = []
  readonly completedAttempts: Array<{
    accountId: string
    authAttemptStartedAt: Date
    connectedAt: Date
    phoneNumber: string
    displayName?: string
  }> = []
  readonly failedAttempts: Array<{
    accountId: string
    authAttemptStartedAt: Date
    failedAt: Date
    error: string
    failureThreshold: 2
    cooldownMs: 21_600_000
  }> = []

  async updateAccountLifecycle(accountId: string, input: UpdateWhatsAppAccountInput): Promise<null> {
    this.updates.push({ accountId, input })
    if (input.status) this.durableStatuses.push(input.status)
    return null
  }

  async enqueueEvent(input: EnqueueWhatsAppEventInput): Promise<EnqueueWhatsAppEventInput> {
    this.events.push(input)
    return input
  }

  async completeAuthenticationAttempt(input: FakeLifecycleRepository["completedAttempts"][number]): Promise<boolean> {
    this.completedAttempts.push(input)
    await this.completeGates.shift()
    const result = this.completeResults.shift()
    if (result instanceof Error) throw result
    const completed = result ?? true
    if (completed) this.durableStatuses.push("connected")
    return completed
  }

  async failAuthenticationAttempt(input: FakeLifecycleRepository["failedAttempts"][number]): Promise<boolean> {
    this.failedAttempts.push(input)
    return true
  }
}

class FailingFirstConnectingRepository extends FakeLifecycleRepository {
  private connectingWrites = 0

  override async updateAccountLifecycle(accountId: string, input: UpdateWhatsAppAccountInput): Promise<null> {
    if (input.status === "connecting" && this.connectingWrites++ === 0) {
      throw new Error("database secret /private/db")
    }
    return super.updateAccountLifecycle(accountId, input)
  }
}

class GatedConnectingRepository extends FakeLifecycleRepository {
  readonly firstConnectingStarted = deferred<void>()
  readonly releaseFirstConnecting = deferred<void>()
  readonly commits: Array<{ call: number; accountId: string; input: UpdateWhatsAppAccountInput }> = []
  private lifecycleCalls = 0
  private connectingWrites = 0

  override async updateAccountLifecycle(accountId: string, input: UpdateWhatsAppAccountInput): Promise<null> {
    const call = ++this.lifecycleCalls
    if (input.status === "connecting" && this.connectingWrites++ === 0) {
      this.firstConnectingStarted.resolve()
      await this.releaseFirstConnecting.promise
    }
    this.updates.push({ accountId, input })
    this.commits.push({ call, accountId, input })
    return null
  }
}

function managerWith(overrides: {
  engine: FakeWhatsAppEngine
  repository: FakeLifecycleRepository
  clock?: WhatsAppSessionClock
  eventIdFactory?: () => string
}) {
  let eventSequence = 0
  return createWhatsAppSessionManager({
    repository: overrides.repository,
    engineFactory: () => overrides.engine,
    credentialStore: { resolvePath: (key) => `/sessions/${key}`, async cleanup() {} },
    clock: overrides.clock ?? fixedClock(),
    eventIdFactory: overrides.eventIdFactory ?? (() => String(++eventSequence)),
  })
}

function fixedClock(): WhatsAppSessionClock {
  return {
    now: () => new Date("2026-07-30T04:00:00.000Z"),
    sleep: async () => undefined,
    schedule: () => {
      const wait = deferred<void>()
      return { promise: wait.promise, cancel: () => wait.resolve() }
    },
  }
}

function controlledSessionClock(iso: string) {
  let now = new Date(iso)
  let cancelled = 0
  const waits: Array<{ milliseconds: number; pending: boolean; resolve(): void }> = []
  return {
    clock: {
      now: () => new Date(now),
      sleep: async () => undefined,
      schedule(milliseconds: number) {
        const gate = deferred<void>()
        const wait = {
          milliseconds,
          pending: true,
          resolve() {
            if (!wait.pending) return
            wait.pending = false
            gate.resolve()
          },
        }
        waits.push(wait)
        return {
          promise: gate.promise,
          cancel() {
            if (!wait.pending) return
            cancelled += 1
            wait.resolve()
          },
        }
      },
    },
    advanceNext() {
      const wait = waits.find((candidate) => candidate.pending)
      if (!wait) return
      now = new Date(now.getTime() + wait.milliseconds)
      wait.resolve()
    },
    advanceAll() {
      for (const wait of waits) wait.resolve()
    },
    scheduledMilliseconds: () => waits.map((wait) => wait.milliseconds),
    cancelledCount: () => cancelled,
  }
}

type TestSessionAccount = WhatsAppSessionAccount & {
  authAttemptStartedAt: Date | null
  authAttemptExpiresAt: Date | null
}

function account(overrides: Partial<TestSessionAccount> = {}): TestSessionAccount {
  return {
    id: "account-1",
    sessionKey: "session-safe",
    credentialStorageKey: "accounts/account-1",
    authAttemptStartedAt: null,
    authAttemptExpiresAt: null,
    ...overrides,
  }
}

function deferred<Value>() {
  let resolvePromise: (value: Value | PromiseLike<Value>) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  const promise = new Promise<Value>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return { promise, resolve: resolvePromise, reject: rejectPromise }
}

async function settlesByNextEventLoopTurn(promise: Promise<unknown>): Promise<boolean> {
  let settled = false
  void promise.then(
    () => { settled = true },
    () => { settled = true },
  )
  await new Promise<void>((resolveTurn) => setImmediate(resolveTurn))
  return settled
}
