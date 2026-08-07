import { describe, expect, it, vi } from "vitest"

import type { WhatsAppEngineEventMap } from "./whatsapp-engine"
import {
  createWhatsAppWebJsEngine,
  type WhatsAppWebJsClient,
  type WhatsAppWebJsModule,
} from "./whatsapp-webjs-engine"

describe("whatsapp-web.js engine adapter", () => {
  it("loads whatsapp-web.js and constructs its client only when started", async () => {
    const fixture = webJsFixture()
    const loadModule = vi.fn(async () => fixture.module)
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      env: {
        WHATSAPP_BROWSER_EXECUTABLE_PATH: "/opt/chromium",
        WHATSAPP_BROWSER_ARGS: "--no-sandbox,--disable-dev-shm-usage",
      },
      loadModule,
    })

    expect(loadModule).not.toHaveBeenCalled()
    expect(fixture.clients).toHaveLength(0)

    await engine.start()

    expect(loadModule).toHaveBeenCalledTimes(1)
    expect(fixture.authOptions).toEqual([{ clientId: "aivoya", dataPath: "/safe/sessions/account-1" }])
    expect(fixture.clientOptions[0]).toMatchObject({
      puppeteer: {
        headless: true,
        executablePath: "/opt/chromium",
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      },
    })
    expect(fixture.clientOptions[0]).not.toHaveProperty("pairWithPhoneNumber")
    expect(fixture.clients[0].initialize).toHaveBeenCalledTimes(1)
  })

  it("loads whatsapp-web.js when Node exposes its CommonJS exports under default", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => ({ default: fixture.module }),
    })

    await engine.start()

    expect(fixture.authOptions).toEqual([{ clientId: "aivoya", dataPath: "/safe/sessions/account-1" }])
    expect(fixture.clients).toHaveLength(1)
    expect(fixture.clients[0].initialize).toHaveBeenCalledTimes(1)
  })

  it("initiates phone pairing through the supported client option and translates its code", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    const codes: WhatsAppEngineEventMap["pairing-code"][] = []
    engine.on("pairing-code", (event) => { codes.push(event) })

    await engine.start({ pairingPhoneNumber: "+1 (555) 123-4567" })
    expect(fixture.clientOptions[0]).toMatchObject({
      pairWithPhoneNumber: { phoneNumber: "15551234567", showNotification: true },
    })
    await fixture.clients[0].emit("code", "PAIR1234")

    expect(codes).toEqual([{ sessionKey: "session-safe", code: "PAIR1234" }])
  })

  it("translates provider events through an allowlisted engine contract", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    const received: Partial<{ [Name in keyof WhatsAppEngineEventMap]: WhatsAppEngineEventMap[Name] }> = {}
    for (const name of ["qr", "pairing-code", "ready", "state", "message", "ack", "disconnected", "auth-failure"] as const) {
      engine.on(name, (event) => { received[name] = event as never })
    }
    await engine.start()
    const client = fixture.clients[0]

    await client.emit("qr", "secret-qr")
    await client.emit("code", "87654321")
    client.info = { wid: { user: "15551234567" }, pushname: "Provider Name", tenantId: "provider-tenant" }
    await client.emit("ready")
    await client.emit("change_state", "CONNECTED")
    await client.emit("message", {
      id: { _serialized: "message-1" },
      from: "15559876543@c.us",
      body: "Need a quote",
      timestamp: 1_775_078_340,
      fromMe: false,
      hasMedia: false,
      type: "chat",
      _data: { notifyName: "Buyer", tenantId: "attacker-tenant" },
      ownerUserId: "attacker-owner",
    })
    await client.emit("message_ack", {
      id: { _serialized: "message-2" },
      timestamp: 1_775_078_400,
      body: "must not cross acknowledgment boundary",
      tenantId: "attacker-tenant",
    }, 2)
    await client.emit("disconnected", "NAVIGATION")
    await client.emit("auth_failure", "credentials at /safe/sessions/account-1 rejected")

    expect(received).toEqual({
      qr: { sessionKey: "session-safe", qr: "secret-qr" },
      "pairing-code": { sessionKey: "session-safe", code: "87654321" },
      ready: { sessionKey: "session-safe", phoneNumber: "+15551234567", displayName: "Provider Name" },
      state: { sessionKey: "session-safe", state: "CONNECTED" },
      message: {
        sessionKey: "session-safe",
        providerMessageId: "message-1",
        chatId: "15559876543@c.us",
        senderHandle: "15559876543@c.us",
        senderName: "Buyer",
        body: "Need a quote",
        occurredAt: new Date("2026-04-01T21:19:00.000Z"),
        fromMe: false,
        hasMedia: false,
        messageType: "chat",
      },
      ack: {
        sessionKey: "session-safe",
        providerMessageId: "message-2",
        ack: 2,
        occurredAt: new Date("2026-04-01T21:20:00.000Z"),
      },
      disconnected: { sessionKey: "session-safe", reason: "WhatsApp session disconnected" },
      "auth-failure": { sessionKey: "session-safe", error: "WhatsApp authentication failed" },
    })
    expect(JSON.stringify(received)).not.toContain("attacker")
    expect(JSON.stringify(received.ack)).not.toContain("must not cross")
    expect(JSON.stringify(received)).not.toContain("/safe/sessions")
  })

  it("translates send, state, stop, and logout without exposing provider errors", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    await engine.start()
    const client = fixture.clients[0]
    client.getState.mockResolvedValue("CONNECTED")
    client.sendMessage.mockResolvedValue({ id: { _serialized: "sent-1" } })

    await expect(engine.getState()).resolves.toBe("CONNECTED")
    await expect(engine.sendText("15551234567@c.us", "Hello buyer")).resolves.toEqual({ providerMessageId: "sent-1" })
    await engine.stop()
    expect(client.destroy).toHaveBeenCalledTimes(1)

    await engine.start()
    const replacement = fixture.clients[1]
    replacement.logout.mockRejectedValue(new Error("credential /safe/sessions/account-1 secret"))
    const failure = await engine.logout().catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe("WhatsApp engine logout failed")
    expect((failure as Error).message).not.toContain("credential")
  })

  it("sends media through MessageMedia with an optional caption", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    await engine.start()
    const client = fixture.clients[0]
    client.sendMessage.mockResolvedValue({ id: { _serialized: "sent-media-1" } })

    await expect(engine.sendMedia("15551234567@c.us", {
      fileName: "quote.pdf",
      mimeType: "application/pdf",
      data: "cXVvdGU=",
    }, "Here is the quote")).resolves.toEqual({ providerMessageId: "sent-media-1" })

    expect(fixture.mediaArgs).toEqual([["application/pdf", "cXVvdGU=", "quote.pdf"]])
    expect(client.sendMessage).toHaveBeenCalledWith(
      "15551234567@c.us",
      expect.any(Object),
      { caption: "Here is the quote" },
    )

    client.sendMessage.mockClear()
    await engine.sendMedia("15551234567@c.us", {
      fileName: "photo.png",
      mimeType: "image/png",
      data: "cGhvdG8=",
    })

    expect(client.sendMessage).toHaveBeenCalledWith("15551234567@c.us", expect.any(Object), {})
  })

  it("sanitizes media send failures without exposing provider details", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    await engine.start()
    fixture.clients[0].sendMessage.mockRejectedValue(new Error("credential /safe/sessions rejected"))

    const failure = await engine.sendMedia("15551234567@c.us", {
      fileName: "quote.pdf",
      mimeType: "application/pdf",
      data: "cXVvdGU=",
    }).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe("WhatsApp engine send failed")
    expect((failure as Error).message).not.toContain("/safe/sessions")
  })

  it("uses a group message author as sender while retaining the remote group chat", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    let received: WhatsAppEngineEventMap["message"] | undefined
    engine.on("message", (event) => { received = event })
    await engine.start()

    await fixture.clients[0].emit("message", {
      id: { _serialized: "group-message-1" },
      from: "120363000000000000@g.us",
      author: "15559876543@c.us",
      body: "Group inquiry",
      timestamp: 1_775_078_400,
      fromMe: false,
      hasMedia: false,
      type: "chat",
    })

    expect(received).toMatchObject({
      chatId: "120363000000000000@g.us",
      senderHandle: "15559876543@c.us",
    })
  })

  it("downloads media for inbound media messages and forwards it with the event", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    let received: WhatsAppEngineEventMap["message"] | undefined
    engine.on("message", (event) => { received = event })
    await engine.start()

    await fixture.clients[0].emit("message", {
      id: { _serialized: "media-message-1" },
      from: "15559876543@c.us",
      body: "See attached",
      timestamp: 1_775_078_400,
      fromMe: false,
      hasMedia: true,
      type: "image",
      downloadMedia: async () => ({ mimetype: "image/jpeg", data: "aGVsbG8=", filename: "photo.jpg" }),
    })

    expect(received).toMatchObject({
      providerMessageId: "media-message-1",
      hasMedia: true,
      messageType: "image",
      media: { mimeType: "image/jpeg", data: "aGVsbG8=", fileName: "photo.jpg" },
    })
  })

  it("forwards media messages without media contents when the download fails", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    let received: WhatsAppEngineEventMap["message"] | undefined
    engine.on("message", (event) => { received = event })
    await engine.start()

    await fixture.clients[0].emit("message", {
      id: { _serialized: "media-message-2" },
      from: "15559876543@c.us",
      body: "",
      timestamp: 1_775_078_400,
      fromMe: false,
      hasMedia: true,
      type: "image",
      downloadMedia: async () => { throw new Error("provider media store unavailable") },
    })

    expect(received).toMatchObject({
      providerMessageId: "media-message-2",
      hasMedia: true,
      messageType: "image",
    })
    expect(received?.media).toBeUndefined()
  })

  it("stops a pending start immediately and ignores late provider events", async () => {
    const fixture = webJsFixture()
    const initialize = deferred<void>()
    fixture.initializeGates.push(initialize.promise)
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    const ready = vi.fn()
    engine.on("ready", ready)

    const starting = engine.start()
    await vi.waitFor(() => expect(fixture.clients).toHaveLength(1))
    const pendingClient = fixture.clients[0]
    const stopping = engine.stop()
    const stopSettledBeforeInitialize = await settlesByNextEventLoopTurn(stopping)
    initialize.resolve()
    const startFailure = await starting.catch((error: unknown) => error)
    await stopping
    pendingClient.info = { wid: { user: "15551234567" }, pushname: "Too late" }
    await pendingClient.emit("ready")
    await flushAsyncEvents()

    expect(stopSettledBeforeInitialize).toBe(true)
    expect(startFailure).toEqual(new Error("WhatsApp engine start failed"))
    expect(pendingClient.destroy).toHaveBeenCalledTimes(1)
    expect(ready).not.toHaveBeenCalled()
    await expect(engine.getState()).rejects.toThrow("WhatsApp engine is not started")
  })

  it("waits for an in-flight replacement before logout returns", async () => {
    const fixture = webJsFixture()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
    })
    await engine.start()
    const replacementInitialize = deferred<void>()
    fixture.initializeGates.push(replacementInitialize.promise)
    const restarting = engine.start()
    await vi.waitFor(() => expect(fixture.clients).toHaveLength(2))
    const replacement = fixture.clients[1]

    let operationSettled = false
    const terminating = engine.logout().then(() => { operationSettled = true })
    await Promise.resolve()
    expect(operationSettled).toBe(false)

    replacementInitialize.resolve()
    await Promise.all([restarting, terminating])
    expect(replacement.active).toBe(false)
    await expect(engine.getState()).rejects.toThrow("WhatsApp engine is not started")
  })

  it("catches rejected async event listeners and reports only a sanitized error", async () => {
    const fixture = webJsFixture()
    const reportError = vi.fn()
    const engine = createWhatsAppWebJsEngine({
      sessionKey: "session-safe",
      credentialPath: "/safe/sessions/account-1",
      loadModule: async () => fixture.module,
      reportError,
    })
    engine.on("message", async () => {
      throw new Error("repository leaked tenant-secret and full body")
    })
    await engine.start()
    const unhandled: unknown[] = []
    const captureUnhandled = (reason: unknown) => { unhandled.push(reason) }
    process.on("unhandledRejection", captureUnhandled)

    try {
      fixture.clients[0].emitWithoutAwait("message", {
        id: { _serialized: "message-1" },
        from: "15559876543@c.us",
        body: "full sensitive body",
        timestamp: 1_775_078_400,
        fromMe: false,
        hasMedia: false,
        type: "chat",
      })
      await flushAsyncEvents()

      expect(unhandled).toEqual([])
      expect(reportError).toHaveBeenCalledTimes(1)
      expect(reportError.mock.calls[0][0]).toMatchObject({ message: "WhatsApp engine event handler failed" })
      expect(JSON.stringify(reportError.mock.calls)).not.toContain("tenant-secret")
      expect(JSON.stringify(reportError.mock.calls)).not.toContain("full sensitive body")
    } finally {
      process.off("unhandledRejection", captureUnhandled)
    }
  })
})

class FakeWebJsClient implements WhatsAppWebJsClient {
  info: Record<string, unknown> | undefined
  active = false
  readonly listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
  readonly initialize
  readonly destroy
  readonly logout
  readonly sendMessage = vi.fn(async () => ({ id: { _serialized: "sent-default" } }))
  readonly getState = vi.fn(async () => "UNPAIRED")

  constructor(initializeGate?: Promise<void>) {
    this.initialize = vi.fn(async () => { await initializeGate; this.active = true })
    this.destroy = vi.fn(async () => { this.active = false })
    this.logout = vi.fn(async () => { this.active = false })
  }

  on(event: string, listener: (...args: unknown[]) => unknown): this {
    const listeners = this.listeners.get(event) ?? []
    listeners.push(listener)
    this.listeners.set(event, listeners)
    return this
  }

  async emit(event: string, ...args: unknown[]): Promise<void> {
    await Promise.all((this.listeners.get(event) ?? []).map((listener) => listener(...args)))
  }

  emitWithoutAwait(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args)
  }
}

function webJsFixture() {
  const clients: FakeWebJsClient[] = []
  const authOptions: unknown[] = []
  const clientOptions: Array<Record<string, unknown>> = []
  const initializeGates: Array<Promise<void> | undefined> = []
  const mediaArgs: Array<[string, string, string | undefined]> = []
  class LocalAuth {
    constructor(options: unknown) { authOptions.push(options) }
  }
  class Client {
    constructor(options: Record<string, unknown>) {
      clientOptions.push(options)
      const client = new FakeWebJsClient(initializeGates.shift())
      clients.push(client)
      return client
    }
  }
  class MessageMedia {
    constructor(mimetype: string, data: string, filename?: string) {
      mediaArgs.push([mimetype, data, filename])
    }
  }
  return {
    clients,
    authOptions,
    clientOptions,
    initializeGates,
    mediaArgs,
    module: { Client, LocalAuth, MessageMedia } as unknown as WhatsAppWebJsModule,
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

async function flushAsyncEvents(): Promise<void> {
  await new Promise<void>((resolveFlush) => setImmediate(resolveFlush))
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
