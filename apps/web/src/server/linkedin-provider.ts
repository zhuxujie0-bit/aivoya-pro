export type LinkedInErrorCategory =
  | "authentication_failed"
  | "challenge_required"
  | "not_connected"
  | "rate_limited"
  | "provider_unavailable"
  | "validation_failed"
  | "record_not_found"
  | "unknown_provider_error"

export interface LinkedInProviderEnv {
  LINKEDIN_PROVIDER?: string
  LINKEDIN_SIDECAR_URL?: string
}

export interface LinkedInProfile {
  publicId: string
  fullName: string
  headline: string
  title?: string
  companyName?: string
  about?: string
  location?: string
  profileUrl: string
}

export interface LinkedInPersonResult {
  publicId: string
  fullName: string
  headline: string
  profileUrl: string
}

export interface LinkedInConversationSummary {
  conversationId: string
  counterpartName: string
  counterpartProfileUrl: string
  preview: string
  lastMessageAt: string
  unreadCount: number
}

export interface LinkedInMessageAttachment {
  type: "file" | "image"
  urn?: string
  name?: string
  byteSize?: number
  contentType?: string
  rootUrl?: string
  artifact?: string
}

export interface LinkedInMessageItem {
  messageId: string
  direction: "incoming" | "outgoing"
  senderName: string
  text: string
  sentAt: string
  attachments?: LinkedInMessageAttachment[]
}

export interface LinkedInSessionStatus {
  connected: boolean
  email?: string
  since?: string
}

export class LinkedInProviderError extends Error {
  category: LinkedInErrorCategory
  statusCode?: number

  constructor(input: { category: LinkedInErrorCategory; message: string; statusCode?: number }) {
    super(input.message)
    this.name = "LinkedInProviderError"
    this.category = input.category
    this.statusCode = input.statusCode
  }
}

export interface LinkedInProvider {
  mode: "mock" | "live"
  getSessionStatus(): Promise<LinkedInSessionStatus>
  connect(input: { email: string; password: string }): Promise<void>
  disconnect(): Promise<void>
  getProfile(ref: string): Promise<LinkedInProfile>
  searchPeople(input: { keywords: string; limit: number }): Promise<LinkedInPersonResult[]>
  listConversations(): Promise<LinkedInConversationSummary[]>
  getConversationMessages(conversationId: string): Promise<LinkedInMessageItem[]>
  /** Downloads media bytes via the sidecar. Returns null when the media is unavailable. */
  downloadMedia(attachment: LinkedInMessageAttachment): Promise<{ bytes: Uint8Array; contentType: string } | null>
  sendMessage(input: { profileRef: string; text: string }): Promise<{ messageId: string; sentAt: string }>
  sendInvite(input: { profileRef: string; message?: string }): Promise<void>
}

export interface LinkedInProviderContext {
  env: LinkedInProviderEnv
  fetch?: typeof fetch
  now?: () => string
}

const DEFAULT_SIDECAR_URL = "http://127.0.0.1:8100"

export function createLinkedInProvider(context: LinkedInProviderContext): LinkedInProvider {
  if ((context.env.LINKEDIN_PROVIDER ?? "mock").trim().toLowerCase() === "live") {
    return createLiveProvider(context)
  }
  return createMockProvider()
}

export function normalizeLinkedInProfile(payload: unknown): LinkedInProfile {
  const record = asRecord(payload)
  const publicId = stringValue(record.public_id) ?? ""
  return {
    publicId,
    fullName: stringValue(record.full_name) ?? "",
    headline: stringValue(record.headline) ?? "",
    ...(stringValue(record.title) ? { title: stringValue(record.title) } : {}),
    ...(stringValue(record.company_name) ? { companyName: stringValue(record.company_name) } : {}),
    ...(stringValue(record.about) ? { about: stringValue(record.about) } : {}),
    ...(stringValue(record.location) ? { location: stringValue(record.location) } : {}),
    profileUrl: stringValue(record.profile_url) ?? `https://www.linkedin.com/in/${publicId}`,
  }
}

function createLiveProvider(context: LinkedInProviderContext): LinkedInProvider {
  const baseUrl = (context.env.LINKEDIN_SIDECAR_URL ?? DEFAULT_SIDECAR_URL).replace(/\/+$/, "")
  const now = context.now ?? (() => new Date().toISOString())

  async function call<T>(path: string, init?: RequestInit, map: (payload: unknown) => T = (p) => p as T): Promise<T> {
    if (!context.fetch) {
      throw new LinkedInProviderError({ category: "provider_unavailable", message: "No server-side fetch available for LinkedIn sidecar." })
    }
    let response: Response
    try {
      response = await context.fetch(`${baseUrl}${path}`, {
        ...init,
        headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
      })
    } catch {
      throw new LinkedInProviderError({ category: "provider_unavailable", message: "LinkedIn sidecar is unreachable.", statusCode: 502 })
    }
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      const category = stringValue(asRecord(asRecord(payload).error).category) ?? "unknown_provider_error"
      const message = stringValue(asRecord(asRecord(payload).error).message) ?? `LinkedIn sidecar returned HTTP ${response.status}.`
      throw new LinkedInProviderError({ category: category as LinkedInErrorCategory, message, statusCode: response.status })
    }
    return map(payload)
  }

  return {
    mode: "live",
    async getSessionStatus() {
      return call("/session/status", undefined, (payload) => {
        const record = asRecord(payload)
        return {
          connected: record.connected === true,
          ...(stringValue(record.email) ? { email: stringValue(record.email) } : {}),
          ...(stringValue(record.since) ? { since: stringValue(record.since) } : {}),
        }
      })
    },
    async connect(input) {
      await call("/session", { method: "POST", body: JSON.stringify({ email: input.email, password: input.password }) })
    },
    async disconnect() {
      await call("/session", { method: "DELETE" })
    },
    async getProfile(ref) {
      return call(`/profile?ref=${encodeURIComponent(ref)}`, undefined, normalizeLinkedInProfile)
    },
    async searchPeople(input) {
      const limit = Math.max(1, Math.min(100, Math.round(input.limit)))
      return call(`/search/people?keywords=${encodeURIComponent(input.keywords)}&limit=${limit}`, undefined, (payload) =>
        arrayValue(asRecord(payload).results).map((item) => {
          const record = asRecord(item)
          return {
            publicId: stringValue(record.public_id) ?? "",
            fullName: stringValue(record.full_name) ?? "",
            headline: stringValue(record.headline) ?? "",
            profileUrl: stringValue(record.profile_url) ?? "",
          }
        }))
    },
    async listConversations() {
      return call("/conversations", undefined, (payload) =>
        arrayValue(asRecord(payload).conversations).map((item) => {
          const record = asRecord(item)
          return {
            conversationId: stringValue(record.conversation_id) ?? "",
            counterpartName: stringValue(record.counterpart_name) ?? "",
            counterpartProfileUrl: stringValue(record.counterpart_profile_url) ?? "",
            preview: stringValue(record.preview) ?? "",
            lastMessageAt: stringValue(record.last_message_at) ?? now(),
            unreadCount: numberValue(record.unread_count) ?? 0,
          }
        }))
    },
    async getConversationMessages(conversationId) {
      return call(`/conversations/${encodeURIComponent(conversationId)}/messages`, undefined, (payload) =>
        arrayValue(asRecord(payload).messages).map((item) => {
          const record = asRecord(item)
          return {
            messageId: stringValue(record.message_id) ?? "",
            direction: stringValue(record.direction) === "outgoing" ? "outgoing" as const : "incoming" as const,
            senderName: stringValue(record.sender_name) ?? "",
            text: stringValue(record.text) ?? "",
            sentAt: stringValue(record.sent_at) ?? now(),
            ...(normalizeAttachments(record.attachments).length ? { attachments: normalizeAttachments(record.attachments) } : {}),
          }
        }))
    },
    async downloadMedia(attachment) {
      if (!context.fetch) return null
      const params = new URLSearchParams()
      if (attachment.urn) params.set("urn", attachment.urn)
      else if (attachment.rootUrl && attachment.artifact) {
        params.set("root_url", attachment.rootUrl)
        params.set("artifact", attachment.artifact)
      } else return null
      let response: Response
      try {
        response = await context.fetch(`${baseUrl}/media/download?${params.toString()}`)
      } catch {
        return null
      }
      if (!response.ok) return null
      const bytes = new Uint8Array(await response.arrayBuffer())
      const contentType = response.headers.get("Content-Type")?.split(";")[0]?.trim() || "application/octet-stream"
      return { bytes, contentType }
    },
    async sendMessage(input) {
      return call("/messages", { method: "POST", body: JSON.stringify({ profile_ref: input.profileRef, text: input.text }) }, (payload) => {
        const record = asRecord(payload)
        return { messageId: stringValue(record.message_id) ?? "", sentAt: stringValue(record.sent_at) ?? now() }
      })
    },
    async sendInvite(input) {
      await call("/invites", { method: "POST", body: JSON.stringify({ profile_ref: input.profileRef, message: input.message ?? null }) })
    },
  }
}

function createMockProvider(): LinkedInProvider {
  const fixtureProfile: LinkedInProfile = {
    publicId: "morgan-chen",
    fullName: "Morgan Chen",
    headline: "Procurement Manager at AutoParts Co",
    title: "Procurement Manager",
    companyName: "AutoParts Co",
    about: "Buying interior parts.",
    location: "Detroit, Michigan",
    profileUrl: "https://www.linkedin.com/in/morgan-chen",
  }
  return {
    mode: "mock",
    async getSessionStatus() {
      return { connected: true, email: "demo@example.com" }
    },
    async connect() {},
    async disconnect() {},
    async getProfile(ref) {
      return { ...fixtureProfile, publicId: ref.split("/").filter(Boolean).pop() ?? ref, profileUrl: `https://www.linkedin.com/in/${ref.split("/").filter(Boolean).pop() ?? ref}` }
    },
    async searchPeople(input) {
      return [
        { publicId: "morgan-chen", fullName: "Morgan Chen", headline: `Procurement Manager — ${input.keywords}`, profileUrl: "https://www.linkedin.com/in/morgan-chen" },
        { publicId: "jane-doe", fullName: "Jane Doe", headline: "Sourcing Director", profileUrl: "https://www.linkedin.com/in/jane-doe" },
      ].slice(0, input.limit)
    },
    async listConversations() {
      return [{
        conversationId: "mock-conv-1",
        counterpartName: "Morgan Chen",
        counterpartProfileUrl: "https://www.linkedin.com/in/morgan-chen",
        preview: "可以，请发资料。",
        lastMessageAt: "2026-08-03T08:00:00.000Z",
        unreadCount: 1,
      }]
    },
    async getConversationMessages(conversationId) {
      return [
        { messageId: `${conversationId}-m1`, direction: "outgoing" as const, senderName: "Me", text: "您好，方便连接吗？", sentAt: "2026-08-03T07:59:00.000Z" },
        { messageId: `${conversationId}-m2`, direction: "incoming" as const, senderName: "Morgan Chen", text: "可以，请发资料。", sentAt: "2026-08-03T08:00:00.000Z" },
      ]
    },
    async sendMessage(input) {
      return { messageId: `mock-msg-${input.profileRef}`, sentAt: "2026-08-03T09:00:00.000Z" }
    },
    async downloadMedia() {
      return null
    },
    async sendInvite() {},
  }
}

function normalizeAttachments(value: unknown): LinkedInMessageAttachment[] {
  const result: LinkedInMessageAttachment[] = []
  for (const item of arrayValue(value)) {
    const record = asRecord(item)
    const type = stringValue(record.type)
    if (type !== "file" && type !== "image") continue
    const attachment: LinkedInMessageAttachment = { type }
    if (stringValue(record.urn)) attachment.urn = stringValue(record.urn)
    if (stringValue(record.name)) attachment.name = stringValue(record.name)
    if (numberValue(record.byte_size)) attachment.byteSize = numberValue(record.byte_size)
    if (stringValue(record.content_type)) attachment.contentType = stringValue(record.content_type)
    if (stringValue(record.root_url)) attachment.rootUrl = stringValue(record.root_url)
    if (stringValue(record.artifact)) attachment.artifact = stringValue(record.artifact)
    if (!attachment.urn && !(attachment.rootUrl && attachment.artifact)) continue
    result.push(attachment)
  }
  return result
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}
