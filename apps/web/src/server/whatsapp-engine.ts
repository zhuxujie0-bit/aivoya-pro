export type WhatsAppEngineState = string | null

export interface WhatsAppEngineInboundMedia {
  mimeType: string
  data: string
  fileName: string | null
}

export interface WhatsAppEngineOutboundMedia {
  fileName: string
  mimeType: string
  /** Base64-encoded media bytes. */
  data: string
}

export interface WhatsAppEngineEventMap {
  qr: { sessionKey: string; qr: string }
  "pairing-code": { sessionKey: string; code: string }
  ready: { sessionKey: string; phoneNumber: string | null; displayName: string | null }
  state: { sessionKey: string; state: string }
  disconnected: { sessionKey: string; reason: string }
  "auth-failure": { sessionKey: string; error: string }
  message: {
    sessionKey: string
    providerMessageId: string
    chatId: string
    senderHandle: string
    senderName?: string
    body: string
    occurredAt: Date
    fromMe: boolean
    hasMedia: boolean
    messageType: string
    media?: WhatsAppEngineInboundMedia
  }
  ack: {
    sessionKey: string
    providerMessageId: string
    ack: number
    occurredAt: Date
  }
}

export type WhatsAppEngineEventName = keyof WhatsAppEngineEventMap
export type WhatsAppEngineListener<Name extends WhatsAppEngineEventName> = (
  event: WhatsAppEngineEventMap[Name],
) => void | Promise<void>

export interface WhatsAppEngine {
  on<Name extends WhatsAppEngineEventName>(name: Name, listener: WhatsAppEngineListener<Name>): () => void
  start(options?: WhatsAppEngineStartOptions): Promise<void>
  stop(): Promise<void>
  logout(): Promise<void>
  sendText(recipient: string, text: string): Promise<{ providerMessageId: string }>
  sendMedia(
    recipient: string,
    media: WhatsAppEngineOutboundMedia,
    caption?: string,
  ): Promise<{ providerMessageId: string }>
  getState(): Promise<WhatsAppEngineState>
}

export interface WhatsAppEngineStartOptions {
  pairingPhoneNumber?: string
}

export interface WhatsAppEngineFactoryInput {
  sessionKey: string
  credentialPath: string
}

export type WhatsAppEngineFactory = (input: WhatsAppEngineFactoryInput) => WhatsAppEngine

export function sanitizeWhatsAppEngineError(operation: string): Error {
  return new Error(`WhatsApp engine ${operation} failed`)
}
