import type {
  WhatsAppEngine,
  WhatsAppEngineEventMap,
  WhatsAppEngineEventName,
  WhatsAppEngineInboundMedia,
  WhatsAppEngineListener,
  WhatsAppEngineOutboundMedia,
  WhatsAppEngineStartOptions,
  WhatsAppEngineState,
} from "./whatsapp-engine"
import { sanitizeWhatsAppEngineError } from "./whatsapp-engine"

export interface WhatsAppWebJsClient {
  info?: Record<string, unknown>
  on(event: string, listener: (...args: unknown[]) => unknown): this
  initialize(): Promise<void>
  destroy(): Promise<void>
  logout(): Promise<void>
  sendMessage(recipient: string, content: unknown, options?: Record<string, unknown>): Promise<unknown>
  getState(): Promise<unknown>
}

export interface WhatsAppWebJsModule {
  Client: new (options: Record<string, unknown>) => WhatsAppWebJsClient
  LocalAuth: new (options: { clientId: string; dataPath: string }) => unknown
  MessageMedia: new (mimetype: string, data: string, filename?: string) => unknown
}

export interface WhatsAppWebJsEngineOptions {
  sessionKey: string
  credentialPath: string
  env?: Record<string, string | undefined>
  loadModule?: () => Promise<unknown>
  reportError?: (error: Error) => void
}

type ListenerSets = {
  [Name in WhatsAppEngineEventName]?: Set<WhatsAppEngineListener<Name>>
}

interface PendingStart {
  client: WhatsAppWebJsClient
  generation: number
  cancelled: Promise<void>
  cancel(): void
  cleanupClaimed: boolean
}

export function createWhatsAppWebJsEngine(options: WhatsAppWebJsEngineOptions): WhatsAppEngine {
  const listeners: ListenerSets = {}
  const loadModule = options.loadModule ?? loadWhatsAppWebJs
  let client: WhatsAppWebJsClient | undefined
  let loadedModule: WhatsAppWebJsModule | undefined
  let pendingStart: PendingStart | undefined
  let lifecycleGeneration = 0
  let lifecycleQueue = Promise.resolve()

  return {
    on<Name extends WhatsAppEngineEventName>(name: Name, listener: WhatsAppEngineListener<Name>) {
      const eventListeners = listeners[name] ?? new Set<WhatsAppEngineListener<Name>>()
      eventListeners.add(listener)
      listeners[name] = eventListeners as ListenerSets[Name]
      return () => eventListeners.delete(listener)
    },

    start(startOptions) {
      const generation = ++lifecycleGeneration
      return enqueueLifecycle(async () => {
        if (generation !== lifecycleGeneration) throw sanitizeWhatsAppEngineError("start")
        await destroyCurrentClients()
        let nextClient: WhatsAppWebJsClient | undefined
        let currentStart: PendingStart | undefined
        try {
          const module = normalizeWhatsAppWebJsModule(await loadModule())
          if (generation !== lifecycleGeneration) throw new Error("start cancelled")
          loadedModule = module
          const authStrategy = new module.LocalAuth({ clientId: "aivoya", dataPath: options.credentialPath })
          nextClient = new module.Client({
            authStrategy,
            puppeteer: puppeteerOptions(options.env ?? process.env),
            ...pairingClientOptions(startOptions),
          })
          currentStart = pendingClientStart(nextClient, generation)
          pendingStart = currentStart
          bindProviderEvents(nextClient, generation)
          const initialization = nextClient.initialize().then(
            () => "initialized" as const,
            () => "failed" as const,
          )
          const outcome = await Promise.race([
            initialization,
            currentStart.cancelled.then(() => "cancelled" as const),
          ])
          if (outcome !== "initialized" || generation !== lifecycleGeneration) {
            throw new Error("start cancelled")
          }
          if (pendingStart === currentStart) pendingStart = undefined
          client = nextClient
        } catch {
          if (pendingStart === currentStart) pendingStart = undefined
          if (nextClient && !currentStart?.cleanupClaimed) await destroyQuietly(nextClient)
          if (client === nextClient) client = undefined
          throw sanitizeWhatsAppEngineError("start")
        }
      })
    },

    stop() {
      lifecycleGeneration += 1
      const stoppedClients = takeCurrentClients()
      return Promise.all(stoppedClients.map((stoppedClient) => stoppedClient.destroy()))
        .then(() => undefined)
        .catch(() => { throw sanitizeWhatsAppEngineError("stop") })
    },

    logout() {
      return enqueueLifecycle(async () => {
        lifecycleGeneration += 1
        const loggedOutClients = takeCurrentClients()
        let logoutFailed = false
        for (const loggedOutClient of loggedOutClients) {
          try {
            await loggedOutClient.logout()
          } catch {
            logoutFailed = true
          } finally {
            await destroyQuietly(loggedOutClient)
          }
        }
        if (logoutFailed) throw sanitizeWhatsAppEngineError("logout")
      })
    },

    async sendText(recipient, text) {
      const activeClient = requireClient(client)
      try {
        const message = await activeClient.sendMessage(recipient, text)
        const providerMessageId = serializedMessageId(message)
        if (!providerMessageId) throw new Error("missing provider message ID")
        return { providerMessageId }
      } catch {
        throw sanitizeWhatsAppEngineError("send")
      }
    },

    async sendMedia(recipient, media, caption) {
      const activeClient = requireClient(client)
      try {
        const messageMedia = createMessageMedia(loadedModule, media)
        const message = await activeClient.sendMessage(
          recipient,
          messageMedia,
          caption ? { caption } : {},
        )
        const providerMessageId = serializedMessageId(message)
        if (!providerMessageId) throw new Error("missing provider message ID")
        return { providerMessageId }
      } catch {
        throw sanitizeWhatsAppEngineError("send")
      }
    },

    async getState(): Promise<WhatsAppEngineState> {
      const activeClient = requireClient(client)
      try {
        const state = await activeClient.getState()
        return typeof state === "string" ? state : null
      } catch {
        throw sanitizeWhatsAppEngineError("state")
      }
    },
  }

  function bindProviderEvents(activeClient: WhatsAppWebJsClient, generation: number): void {
    const bind = (event: string, listener: (...args: unknown[]) => void | Promise<void>) => {
      onProvider(activeClient, event, listener, generation)
    }
    bind("qr", (value) => forward("qr", {
      sessionKey: options.sessionKey,
      qr: typeof value === "string" ? value : "",
    }))
    bind("code", (value) => forward("pairing-code", {
      sessionKey: options.sessionKey,
      code: typeof value === "string" ? value : "",
    }))
    bind("ready", () => {
      const info = activeClient.info
      const user = nestedString(info, "wid", "user")
      return forward("ready", {
        sessionKey: options.sessionKey,
        phoneNumber: user ? normalizePhoneNumber(user) : null,
        displayName: stringField(info, "pushname"),
      })
    })
    bind("change_state", (value) => forward("state", {
      sessionKey: options.sessionKey,
      state: typeof value === "string" ? value : "UNKNOWN",
    }))
    bind("disconnected", () => forward("disconnected", {
      sessionKey: options.sessionKey,
      reason: "WhatsApp session disconnected",
    }))
    bind("auth_failure", () => forward("auth-failure", {
      sessionKey: options.sessionKey,
      error: "WhatsApp authentication failed",
    }))
    bind("message", async (value) => {
      const message = record(value)
      const chatId = stringField(message, "from") ?? ""
      const senderName = nestedString(message, "_data", "notifyName")
      const hasMedia = message.hasMedia === true
      const media = hasMedia ? await downloadMessageMedia(message) : undefined
      return forward("message", {
        sessionKey: options.sessionKey,
        providerMessageId: serializedMessageId(message) ?? "",
        chatId,
        senderHandle: stringField(message, "author") ?? chatId,
        ...(senderName ? { senderName } : {}),
        body: stringField(message, "body") ?? "",
        occurredAt: providerDate(message.timestamp),
        fromMe: message.fromMe === true,
        hasMedia,
        messageType: stringField(message, "type") ?? "unknown",
        ...(media ? { media } : {}),
      })
    })
    bind("message_ack", (value, acknowledgement) => {
      const message = record(value)
      return forward("ack", {
        sessionKey: options.sessionKey,
        providerMessageId: serializedMessageId(message) ?? "",
        ack: typeof acknowledgement === "number" ? acknowledgement : 0,
        occurredAt: providerDate(message.timestamp),
      })
    })
  }

  function onProvider(
    activeClient: WhatsAppWebJsClient,
    event: string,
    listener: (...args: unknown[]) => void | Promise<void>,
    generation: number,
  ): void {
    activeClient.on(event, (...args) => {
      void Promise.resolve()
        .then(() => {
          if (!isCurrentProviderClient(activeClient, generation)) return
          return listener(...args)
        })
        .catch(() => reportEventHandlerFailure())
    })
  }

  async function forward<Name extends WhatsAppEngineEventName>(
    name: Name,
    event: WhatsAppEngineEventMap[Name],
  ): Promise<void> {
    const eventListeners = listeners[name] as Set<WhatsAppEngineListener<Name>> | undefined
    if (!eventListeners) return
    await Promise.all([...eventListeners].map((listener) => listener(event)))
  }

  function enqueueLifecycle<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = lifecycleQueue.then(operation, operation)
    lifecycleQueue = result.then(() => undefined, () => undefined)
    return result
  }

  function takeCurrentClients(): WhatsAppWebJsClient[] {
    const pending = pendingStart
    if (pending) {
      pending.cleanupClaimed = true
      pending.cancel()
    }
    const current = [client, pending?.client].filter((value): value is WhatsAppWebJsClient => Boolean(value))
    client = undefined
    pendingStart = undefined
    return [...new Set(current)]
  }

  async function destroyCurrentClients(): Promise<void> {
    await Promise.all(takeCurrentClients().map(destroyQuietly))
  }

  function isCurrentProviderClient(activeClient: WhatsAppWebJsClient, generation: number): boolean {
    return generation === lifecycleGeneration
      && (client === activeClient || pendingStart?.client === activeClient)
  }

  function pendingClientStart(activeClient: WhatsAppWebJsClient, generation: number): PendingStart {
    let cancelled = false
    let resolveCancelled!: () => void
    const cancelledPromise = new Promise<void>((resolve) => {
      resolveCancelled = resolve
    })
    return {
      client: activeClient,
      generation,
      cancelled: cancelledPromise,
      cleanupClaimed: false,
      cancel() {
        if (cancelled) return
        cancelled = true
        resolveCancelled()
      },
    }
  }

  function reportEventHandlerFailure(): void {
    try {
      options.reportError?.(sanitizeWhatsAppEngineError("event handler"))
    } catch {
      // Reporting failures must not become process-level unhandled rejections.
    }
  }
}

async function loadWhatsAppWebJs(): Promise<unknown> {
  return await import("whatsapp-web.js")
}

function normalizeWhatsAppWebJsModule(value: unknown): WhatsAppWebJsModule {
  const namespace = record(value)
  const direct = hasWhatsAppWebJsConstructors(namespace) ? namespace : record(namespace.default)
  if (!hasWhatsAppWebJsConstructors(direct)) throw new Error("Invalid whatsapp-web.js module")
  return direct as unknown as WhatsAppWebJsModule
}

function hasWhatsAppWebJsConstructors(value: Record<string, unknown>): boolean {
  return typeof value.Client === "function" && typeof value.LocalAuth === "function"
}

function puppeteerOptions(env: Record<string, string | undefined>): Record<string, unknown> {
  const executablePath = env.WHATSAPP_BROWSER_EXECUTABLE_PATH?.trim()
  const args = (env.WHATSAPP_BROWSER_ARGS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
  return {
    headless: env.WHATSAPP_BROWSER_HEADLESS?.trim().toLowerCase() !== "false",
    ...(executablePath ? { executablePath } : {}),
    args,
  }
}

function pairingClientOptions(options: WhatsAppEngineStartOptions | undefined): Record<string, unknown> {
  if (!options?.pairingPhoneNumber) return {}
  const phoneNumber = options.pairingPhoneNumber.replace(/\D/g, "")
  if (!/^\d{8,15}$/.test(phoneNumber)) throw new Error("Invalid pairing phone number")
  return { pairWithPhoneNumber: { phoneNumber, showNotification: true } }
}

async function destroyQuietly(client: WhatsAppWebJsClient): Promise<void> {
  try {
    await client.destroy()
  } catch {
    // Cleanup errors are deliberately not logged because provider errors may contain credential paths.
  }
}

function requireClient(client: WhatsAppWebJsClient | undefined): WhatsAppWebJsClient {
  if (!client) throw new Error("WhatsApp engine is not started")
  return client
}

function createMessageMedia(
  module: WhatsAppWebJsModule | undefined,
  media: WhatsAppEngineOutboundMedia,
): unknown {
  if (!module || typeof module.MessageMedia !== "function") {
    throw new Error("whatsapp-web.js MessageMedia is unavailable")
  }
  return new module.MessageMedia(media.mimeType, media.data, media.fileName)
}

async function downloadMessageMedia(
  message: Record<string, unknown>,
): Promise<WhatsAppEngineInboundMedia | undefined> {
  if (typeof message.downloadMedia !== "function") return undefined
  try {
    const downloaded = record(await (message.downloadMedia as () => Promise<unknown>)())
    const mimeType = stringField(downloaded, "mimetype")
    const data = stringField(downloaded, "data")
    if (!mimeType || !data) return undefined
    return { mimeType, data, fileName: stringField(downloaded, "filename") }
  } catch {
    // A failed media download must not drop the message; normalization falls back to a placeholder.
    return undefined
  }
}

function serializedMessageId(value: unknown): string | null {
  return nestedString(record(value), "id", "_serialized")
}

function providerDate(value: unknown): Date {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value * 1_000) : new Date(0)
}

function normalizePhoneNumber(value: string): string {
  return value.startsWith("+") ? value : `+${value}`
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {}
}

function stringField(value: unknown, key: string): string | null {
  const field = record(value)[key]
  return typeof field === "string" ? field : null
}

function nestedString(value: unknown, parent: string, key: string): string | null {
  return stringField(record(value)[parent], key)
}
