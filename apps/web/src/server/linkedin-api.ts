import { encryptEmailSecret, type ChannelAccountRecord } from "./email-service"
import { LinkedInProviderError, type LinkedInMessageAttachment, type LinkedInProvider } from "./linkedin-provider"
import type { AttachmentStore } from "./attachment-storage"
import type { ContactRecord, SearchLeadsRepository } from "./search-leads-api"

const TENANT_ID = "default"
const LINKEDIN_PROVIDER_ID = "linkedin"
const DEFAULT_DAILY_LIMIT = 40

export class AccountProviderConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "AccountProviderConflictError"
  }
}

export interface LinkedInServerEnv {
  EMAIL_CREDENTIAL_KEY?: string
}

export interface LinkedInOutreachItem {
  id: string
  conversationId: string
  contactName: string
  profileRef: string
  kind: "invite" | "message"
  text: string
  status: "pending-approval" | "sent" | "rejected"
  createdAt: string
  sentAt?: string
}

export interface LinkedInRepository {
  getAccount(tenantId: string): Promise<ChannelAccountRecord | null>
  saveAccount(tenantId: string, input: { email: string; encryptedSecret: string; dailyLimit: number }): Promise<ChannelAccountRecord>
  updateAccountStatus(tenantId: string, accountId: string, status: string, lastError: string | null): Promise<void>
  deleteAccount(tenantId: string, accountId: string): Promise<void>
  incrementSentToday(tenantId: string, accountId: string, sentAt: Date, count: number): Promise<void>
  findContactByLinkedInUrl(linkedinUrl: string): Promise<ContactRecord | null>
  updateContactEnrichment(contactId: string, input: { fullName?: string; title?: string }, now: string): Promise<ContactRecord | null>
  upsertLinkedInConversation(input: {
    tenantId: string
    channelAccountId?: string
    externalThreadId: string
    customerName: string
    customerHandle: string
    preview: string
    subject: string
    lastMessageAt: Date
  }): Promise<{ id: string }>
  insertLinkedInMessageIfNew(input: {
    tenantId: string
    conversationId: string
    channelAccountId?: string
    direction: "incoming" | "outgoing"
    fromName: string
    toHandle: string
    text: string
    providerMessageId: string
    sentAt: Date
  }): Promise<string | null>
  insertLinkedInAttachments(input: {
    tenantId: string
    messageId: string
    attachments: Array<{ fileName: string; mimeType: string; size: number; storagePath: string }>
  }): Promise<number>
  createOutreach(input: {
    tenantId: string
    contactName: string
    profileRef: string
    kind: "invite" | "message"
    text: string
    channelAccountId?: string
    createdAt: Date
  }): Promise<LinkedInOutreachItem>
  listOutreach(tenantId: string): Promise<LinkedInOutreachItem[]>
  getOutreach(tenantId: string, id: string): Promise<LinkedInOutreachItem | null>
  updateOutreachStatus(tenantId: string, id: string, status: "sent" | "rejected", sentAt?: Date): Promise<void>
  getConversationForReply(tenantId: string, conversationId: string): Promise<{ channel: string; customerHandle: string; customerName: string } | null>
}

export interface LinkedInServerContext {
  env: LinkedInServerEnv
  provider: LinkedInProvider
  repository: LinkedInRepository
  searchLeadsRepository?: SearchLeadsRepository
  attachmentStore?: AttachmentStore
  now: () => string
}

export function createLinkedInServerContext(input: {
  env?: LinkedInServerEnv
  provider?: LinkedInProvider
  repository?: LinkedInRepository
  searchLeadsRepository?: SearchLeadsRepository
  attachmentStore?: AttachmentStore
  now?: () => string
}): LinkedInServerContext {
  return {
    env: input.env ?? {},
    provider: input.provider ?? (() => { throw new Error("LinkedIn provider is required") })(),
    repository: input.repository ?? createInMemoryLinkedInRepository(),
    ...(input.searchLeadsRepository ? { searchLeadsRepository: input.searchLeadsRepository } : {}),
    ...(input.attachmentStore ? { attachmentStore: input.attachmentStore } : {}),
    now: input.now ?? (() => new Date().toISOString()),
  }
}

export function isLinkedInApiPath(pathname: string): boolean {
  return pathname === "/api/v1/linkedin" || pathname.startsWith("/api/v1/linkedin/")
}

export async function handleLinkedInApiRequest(request: Request, context: LinkedInServerContext): Promise<Response> {
  const url = new URL(request.url)
  const pathname = url.pathname.replace(/\/+$/, "")
  try {
    if (pathname === "/api/v1/linkedin/status" && request.method === "GET") return handleStatus(context)
    if (pathname === "/api/v1/linkedin/account/test" && request.method === "POST") return handleAccountTest(request, context)
    if (pathname === "/api/v1/linkedin/account" && request.method === "POST") return handleAccountSave(request, context)
    if (pathname === "/api/v1/linkedin/account" && request.method === "DELETE") return handleAccountDelete(context)
    if (pathname === "/api/v1/linkedin/enrich-contact" && request.method === "POST") return handleEnrichContact(request, context)
    if (pathname === "/api/v1/linkedin/search" && request.method === "POST") return handleSearch(request, context)
    if (pathname === "/api/v1/linkedin/search/save" && request.method === "POST") return handleSearchSave(request, context)
    if (pathname === "/api/v1/linkedin/outreach" && request.method === "POST") return handleOutreachCreate(request, context)
    if (pathname === "/api/v1/linkedin/outreach" && request.method === "GET") return handleOutreachList(context)
    if (pathname === "/api/v1/linkedin/sync" && request.method === "POST") {
      return json({ ok: true, summary: await syncLinkedInConversations(context) })
    }
    const outreachAction = pathname.match(/^\/api\/v1\/linkedin\/outreach\/([^/]+)\/(approve|reject)$/)
    if (outreachAction && request.method === "POST") {
      return outreachAction[2] === "approve"
        ? handleOutreachApprove(decodeURIComponent(outreachAction[1]!), context)
        : handleOutreachReject(decodeURIComponent(outreachAction[1]!), context)
    }
    return json({ ok: false, error: { message: "LinkedIn 接口不存在" } }, 404)
  } catch (error) {
    return providerErrorResponse(error)
  }
}

async function handleStatus(context: LinkedInServerContext): Promise<Response> {
  const account = await context.repository.getAccount(TENANT_ID)
  if (!account) {
    return json({ ok: true, status: { configured: false, health: "not_configured", sidecar: await sidecarState(context) } })
  }
  try {
    const session = await context.provider.getSessionStatus()
    return json({
      ok: true,
      status: {
        configured: true,
        health: account.status === "challenge_required" ? "challenge_required" : session.connected ? "connected" : "error",
        email: account.email,
        sentToday: account.sentToday,
        dailyLimit: account.dailyLimit,
        sidecar: "up",
        ...(session.connected ? {} : { message: "已保存账号但 helper 未登录，请重新连接。" }),
      },
    })
  } catch (error) {
    if (error instanceof LinkedInProviderError && error.category === "challenge_required") {
      return json({ ok: true, status: { configured: true, health: "challenge_required", email: account.email, sentToday: account.sentToday, dailyLimit: account.dailyLimit, sidecar: "up", message: "LinkedIn 需要安全验证，请在浏览器登录 LinkedIn 后重新连接。" } })
    }
    return json({ ok: true, status: { configured: true, health: "offline", email: account.email, sentToday: account.sentToday, dailyLimit: account.dailyLimit, sidecar: "down", message: "LinkedIn helper 未运行，请在电脑上启动 linkedin-sidecar。" } })
  }
}

async function sidecarState(context: LinkedInServerContext): Promise<"up" | "down"> {
  try {
    await context.provider.getSessionStatus()
    return "up"
  } catch {
    return "down"
  }
}

async function handleAccountTest(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const email = stringValue(body.email)
  const password = stringValue(body.password)
  if (!email || !password) return json({ ok: false, error: { message: "请输入 LinkedIn 登录邮箱和密码。" } }, 400)
  try {
    await context.provider.connect({ email, password })
    return json({ ok: true })
  } catch (error) {
    if (error instanceof LinkedInProviderError) {
      const status = error.category === "challenge_required" ? 409 : error.category === "authentication_failed" ? 401 : 502
      return json({ ok: false, error: { category: error.category, message: chineseProviderMessage(error) } }, status)
    }
    throw error
  }
}

async function handleAccountSave(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const email = stringValue(body.email)
  const password = stringValue(body.password)
  if (!email || !password) return json({ ok: false, error: { message: "请输入 LinkedIn 登录邮箱和密码。" } }, 400)
  const dailyLimitRaw = Number(body.dailyLimit)
  const dailyLimit = Number.isFinite(dailyLimitRaw) ? Math.max(1, Math.min(100, Math.round(dailyLimitRaw))) : DEFAULT_DAILY_LIMIT
  try {
    await context.provider.connect({ email, password })
  } catch (error) {
    if (error instanceof LinkedInProviderError) {
      const status = error.category === "challenge_required" ? 409 : error.category === "authentication_failed" ? 401 : 502
      return json({ ok: false, error: { category: error.category, message: chineseProviderMessage(error) } }, status)
    }
    throw error
  }
  let account
  try {
    account = await context.repository.saveAccount(TENANT_ID, {
      email,
      encryptedSecret: encryptEmailSecret(password, context.env.EMAIL_CREDENTIAL_KEY),
      dailyLimit,
    })
  } catch (error) {
    if (error instanceof AccountProviderConflictError) {
      return json({ ok: false, error: { message: error.message } }, 400)
    }
    throw error
  }
  return json({ ok: true, account: { id: account.id, email: account.email, dailyLimit: account.dailyLimit, status: account.status } }, 201)
}

async function handleAccountDelete(context: LinkedInServerContext): Promise<Response> {
  const account = await context.repository.getAccount(TENANT_ID)
  if (account) {
    await context.provider.disconnect().catch(() => undefined)
    await context.repository.deleteAccount(TENANT_ID, account.id)
  }
  return json({ ok: true })
}

async function handleEnrichContact(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const linkedinUrl = stringValue(body.linkedinUrl)
  if (!linkedinUrl) return json({ ok: false, error: { message: "缺少 linkedinUrl。" } }, 400)
  const profile = await context.provider.getProfile(linkedinUrl)
  const existing = await context.repository.findContactByLinkedInUrl(linkedinUrl)
  const contact = existing
    ? await context.repository.updateContactEnrichment(existing.id, {
        fullName: profile.fullName || existing.fullName,
        ...(profile.title ? { title: profile.title } : {}),
      }, context.now())
    : null
  return json({ ok: true, profile, contact })
}

async function handleSearch(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const keywords = stringValue(body.keywords)
  if (!keywords) return json({ ok: false, error: { message: "请输入搜索关键词。" } }, 400)
  const limitRaw = Number(body.limit)
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(25, Math.round(limitRaw))) : 10
  const results = await context.provider.searchPeople({ keywords, limit })
  return json({ ok: true, results })
}

async function handleSearchSave(request: Request, context: LinkedInServerContext): Promise<Response> {
  if (!context.searchLeadsRepository) {
    return json({ ok: false, error: { message: "线索存储未启用（需要 DATABASE_URL）。" } }, 503)
  }
  const body = await readJson(request)
  const fullName = stringValue(body.fullName)
  const profileUrl = stringValue(body.profileUrl)
  if (!fullName || !profileUrl) return json({ ok: false, error: { message: "缺少联系人姓名或 LinkedIn 链接。" } }, 400)
  const now = context.now()
  const companyName = stringValue(body.companyName) ?? stringValue(body.headline)?.split(/\s+(?:at|@|·)\s+/i).pop() ?? "未知公司"
  const normalizedName = companyName.trim().toLowerCase()
  const { company } = await context.searchLeadsRepository.upsertCompany({
    name: companyName,
    normalizedName,
    sourceIds: [],
    createdAt: now,
    updatedAt: now,
  } as never)
  const { contact, duplicate } = await context.searchLeadsRepository.upsertContact({
    companyId: company.id,
    fullName,
    linkedinUrl: profileUrl,
    verificationStatus: "unknown",
    sourceIds: [],
  } as never)
  const { lead } = await context.searchLeadsRepository.upsertLead({
    companyId: company.id,
    contactId: contact.id,
    stage: "new",
    sourceIds: [],
    evidenceIds: [],
    scores: { credibility: 0, maturity: 0, priority: 0, reasons: ["LinkedIn 搜索导入"] },
    verificationStatus: "unknown",
  } as never)
  return json({ ok: true, leadId: lead.id, contactId: contact.id, companyId: company.id, duplicate })
}

const INVITE_TEXT_LIMIT = 300

async function handleOutreachCreate(request: Request, context: LinkedInServerContext): Promise<Response> {
  const body = await readJson(request)
  const contactName = stringValue(body.contactName)
  const profileRef = stringValue(body.profileRef)
  const text = stringValue(body.text)
  const kind = body.kind === "invite" ? "invite" : body.kind === "message" ? "message" : null
  if (!contactName || !profileRef || !text || !kind) {
    return json({ ok: false, error: { message: "缺少联系人、LinkedIn 链接或文案。" } }, 400)
  }
  if (kind === "invite" && text.length > INVITE_TEXT_LIMIT) {
    return json({ ok: false, error: { message: `邀请附言不能超过 ${INVITE_TEXT_LIMIT} 字符（当前 ${text.length}）。` } }, 400)
  }
  const account = await context.repository.getAccount(TENANT_ID)
  const outreach = await context.repository.createOutreach({
    tenantId: TENANT_ID,
    contactName,
    profileRef,
    kind,
    text,
    ...(account ? { channelAccountId: account.id } : {}),
    createdAt: new Date(context.now()),
  })
  return json({ ok: true, outreach }, 201)
}

async function handleOutreachList(context: LinkedInServerContext): Promise<Response> {
  return json({ ok: true, items: await context.repository.listOutreach(TENANT_ID) })
}

async function handleOutreachApprove(id: string, context: LinkedInServerContext): Promise<Response> {
  const item = await context.repository.getOutreach(TENANT_ID, id)
  if (!item) return json({ ok: false, error: { message: "未找到该审批项。" } }, 404)
  if (item.status !== "pending-approval") return json({ ok: false, error: { message: "该审批项已处理。" } }, 409)
  const account = await context.repository.getAccount(TENANT_ID)
  if (!account) return json({ ok: false, error: { message: "请先在系统设置中连接 LinkedIn 账号。" } }, 400)
  if (account.status === "challenge_required") {
    return json({ ok: false, error: { message: "LinkedIn 需要安全验证，请重新连接后再发送。" } }, 409)
  }
  const now = new Date(context.now())
  const sentToday = account.sentTodayDate === now.toISOString().slice(0, 10) ? account.sentToday : 0
  if (sentToday >= account.dailyLimit) {
    return json({ ok: false, error: { message: "今日 LinkedIn 发送额度已用完，请明日再发送。" } }, 429)
  }
  try {
    if (item.kind === "invite") {
      await context.provider.sendInvite({ profileRef: item.profileRef, message: item.text })
    } else {
      await context.provider.sendMessage({ profileRef: item.profileRef, text: item.text })
    }
  } catch (error) {
    if (error instanceof LinkedInProviderError && error.category === "challenge_required") {
      await context.repository.updateAccountStatus(TENANT_ID, account.id, "challenge_required", error.message)
    }
    throw error
  }
  await context.repository.updateOutreachStatus(TENANT_ID, id, "sent", now)
  await context.repository.incrementSentToday(TENANT_ID, account.id, now, 1)
  const updated = await context.repository.getOutreach(TENANT_ID, id)
  return json({ ok: true, outreach: updated })
}

async function handleOutreachReject(id: string, context: LinkedInServerContext): Promise<Response> {
  const item = await context.repository.getOutreach(TENANT_ID, id)
  if (!item) return json({ ok: false, error: { message: "未找到该审批项。" } }, 404)
  if (item.status !== "pending-approval") return json({ ok: false, error: { message: "该审批项已处理。" } }, 409)
  await context.repository.updateOutreachStatus(TENANT_ID, id, "rejected")
  return json({ ok: true })
}

function providerErrorResponse(error: unknown): Response {
  if (error instanceof LinkedInProviderError) {
    const status = error.category === "challenge_required" ? 409
      : error.category === "authentication_failed" || error.category === "not_connected" ? 401
      : error.category === "record_not_found" ? 404
      : error.category === "validation_failed" ? 422
      : error.category === "rate_limited" ? 429
      : 502
    return json({ ok: false, error: { category: error.category, message: chineseProviderMessage(error) } }, status)
  }
  return json({ ok: false, error: { message: error instanceof Error ? error.message : "LinkedIn 服务暂时不可用。" } }, 500)
}

function chineseProviderMessage(error: LinkedInProviderError): string {
  switch (error.category) {
    case "challenge_required": return "LinkedIn 需要安全验证。请在浏览器中登录 LinkedIn 完成验证后重试连接。"
    case "authentication_failed": return "LinkedIn 登录失败，请检查邮箱和密码。"
    case "not_connected": return "LinkedIn helper 尚未登录，请先连接账号。"
    case "provider_unavailable": return "LinkedIn helper 未运行，请在电脑上启动 linkedin-sidecar 后重试。"
    case "rate_limited": return "操作太频繁，请稍后再试。"
    default: return error.message
  }
}

export async function syncLinkedInConversations(context: LinkedInServerContext): Promise<{ imported: number; conversations: number }> {
  const conversations = await context.provider.listConversations()
  const account = await context.repository.getAccount(TENANT_ID)
  let imported = 0
  for (const conversation of conversations) {
    const stored = await context.repository.upsertLinkedInConversation({
      tenantId: TENANT_ID,
      ...(account ? { channelAccountId: account.id } : {}),
      externalThreadId: conversation.conversationId,
      customerName: conversation.counterpartName,
      customerHandle: conversation.counterpartProfileUrl,
      preview: conversation.preview,
      subject: "LinkedIn 会话",
      lastMessageAt: new Date(conversation.lastMessageAt),
    })
    const messages = await context.provider.getConversationMessages(conversation.conversationId)
    for (const message of messages) {
      const messageId = await context.repository.insertLinkedInMessageIfNew({
        tenantId: TENANT_ID,
        conversationId: stored.id,
        direction: message.direction,
        fromName: message.senderName,
        toHandle: conversation.counterpartProfileUrl,
        text: message.text,
        providerMessageId: message.messageId,
        sentAt: new Date(message.sentAt),
      })
      if (!messageId) continue
      imported += 1
      await syncMessageAttachments(context, messageId, message.attachments)
    }
  }
  return { imported, conversations: conversations.length }
}

/** Download + persist message media at sync time. Failures skip the attachment, never the message. */
async function syncMessageAttachments(
  context: LinkedInServerContext,
  messageId: string,
  attachments: LinkedInMessageAttachment[] | undefined,
): Promise<void> {
  if (!attachments?.length || !context.attachmentStore) return
  const stored: Array<{ fileName: string; mimeType: string; size: number; storagePath: string }> = []
  for (const attachment of attachments) {
    try {
      const media = await context.provider.downloadMedia(attachment)
      if (!media || !media.bytes.length) continue
      const fileName = attachment.name
        ?? (attachment.type === "image" ? `linkedin-photo${imageExtension(media.contentType)}` : "linkedin-file")
      const saved = await context.attachmentStore.save({ fileName, bytes: media.bytes })
      stored.push({
        fileName,
        mimeType: media.contentType || attachment.contentType || "application/octet-stream",
        size: media.bytes.length,
        storagePath: saved.storagePath,
      })
    } catch (error) {
      console.warn("[linkedin] attachment download failed, skipping:", error instanceof Error ? error.message : error)
    }
  }
  if (!stored.length) return
  try {
    await context.repository.insertLinkedInAttachments({ tenantId: TENANT_ID, messageId, attachments: stored })
  } catch (error) {
    console.warn("[linkedin] attachment persistence failed, skipping:", error instanceof Error ? error.message : error)
  }
}

function imageExtension(contentType: string): string {
  const subtype = contentType.split("/")[1]?.toLowerCase()
  return subtype && /^[a-z0-9]+$/.test(subtype) ? `.${subtype.replace("jpeg", "jpg")}` : ".jpg"
}

export async function handleLinkedInConversationReply(conversationId: string, request: Request, context: LinkedInServerContext): Promise<Response> {
  const conversation = await context.repository.getConversationForReply(TENANT_ID, conversationId)
  if (!conversation) return json({ ok: false, error: { message: "未找到该会话。" } }, 404)
  if (conversation.channel !== "linkedin") return json({ ok: false, error: { message: "该会话不是 LinkedIn 渠道。" } }, 400)
  const body = await readJson(request)
  const text = stringValue(body.body)
  if (!text) return json({ ok: false, error: { message: "请输入回复内容。" } }, 400)
  const account = await context.repository.getAccount(TENANT_ID)
  if (account && account.status === "challenge_required") {
    return json({ ok: false, error: { message: "LinkedIn 需要安全验证，请重新连接后再发送。" } }, 409)
  }
  const result = await context.provider.sendMessage({ profileRef: conversation.customerHandle, text })
  const now = new Date(context.now())
  await context.repository.insertLinkedInMessageIfNew({
    tenantId: TENANT_ID,
    conversationId,
    direction: "outgoing",
    fromName: "我",
    toHandle: conversation.customerHandle,
    text,
    providerMessageId: result.messageId || `local-${now.getTime()}`,
    sentAt: now,
  })
  if (account) await context.repository.incrementSentToday(TENANT_ID, account.id, now, 1)
  return json({ ok: true, summary: { sent: 1 } })
}

export function createInMemoryLinkedInRepository(): LinkedInRepository & {
  seedContact(contact: ContactRecord): Promise<void>
  listConversationIds(): Promise<string[]>
  listStoredAttachments(): Promise<Array<{ tenantId: string; messageId: string; fileName: string; mimeType: string; size: number; storagePath: string }>>
} {
  let account: ChannelAccountRecord | null = null
  const contacts = new Map<string, ContactRecord>()
  const conversations = new Map<string, { id: string; tenantId: string; channel: string; externalThreadId: string; customerName: string; customerHandle: string; subject: string; preview: string; lastMessageAt: Date }>()
  const messages: Array<LinkedInOutreachItem & { tenantId: string }> = []
  const syncedMessages = new Map<string, string>()
  const storedAttachments: Array<{ tenantId: string; messageId: string; fileName: string; mimeType: string; size: number; storagePath: string }> = []
  let counter = 0
  const nextId = (prefix: string) => `${prefix}-${++counter}`

  return {
    async seedContact(contact) { contacts.set(contact.id, contact) },
    async listConversationIds() { return [...conversations.keys()] },
    async listStoredAttachments() { return [...storedAttachments] },
    async getAccount(tenantId) { return account && account.tenantId === tenantId ? account : null },
    async saveAccount(tenantId, input) {
      const now = new Date()
      account = {
        id: account?.id ?? nextId("linkedin-account"),
        tenantId,
        ownerUserId: account?.ownerUserId ?? null,
        provider: LINKEDIN_PROVIDER_ID,
        email: input.email,
        displayName: input.email,
        status: "connected",
        authMode: "password",
        smtpHost: null,
        smtpPort: null,
        imapHost: null,
        imapPort: null,
        security: "ssl",
        username: input.email,
        encryptedSecret: input.encryptedSecret,
        dailyLimit: input.dailyLimit,
        minDelayMinutes: 6,
        replySyncEnabled: true,
        sentToday: account?.sentToday ?? 0,
        sentTodayDate: account?.sentTodayDate ?? "",
        lastSentAt: account?.lastSentAt ?? null,
        timezone: "Asia/Shanghai",
        lastError: null,
        lastTestAt: now,
        createdAt: account?.createdAt ?? now,
        updatedAt: now,
      }
      return account
    },
    async updateAccountStatus(tenantId, accountId, status, lastError) {
      if (account && account.tenantId === tenantId && account.id === accountId) account = { ...account, status, lastError }
    },
    async deleteAccount(tenantId, accountId) {
      if (account && account.tenantId === tenantId && account.id === accountId) account = null
    },
    async incrementSentToday(tenantId, accountId, sentAt, count) {
      if (!account || account.tenantId !== tenantId || account.id !== accountId) return
      const day = sentAt.toISOString().slice(0, 10)
      account = { ...account, sentTodayDate: day, sentToday: account.sentTodayDate === day ? account.sentToday + count : count, lastSentAt: sentAt }
    },
    async findContactByLinkedInUrl(linkedinUrl) {
      const normalized = linkedinUrl.trim().toLowerCase().replace(/\/+$/, "")
      return [...contacts.values()].find((contact) => contact.linkedinUrl?.trim().toLowerCase().replace(/\/+$/, "") === normalized) ?? null
    },
    async updateContactEnrichment(contactId, input, now) {
      const existing = contacts.get(contactId)
      if (!existing) return null
      const updated = { ...existing, ...(input.fullName ? { fullName: input.fullName } : {}), ...(input.title ? { title: input.title } : {}), updatedAt: now }
      contacts.set(contactId, updated)
      return updated
    },
    async upsertLinkedInConversation(input) {
      const key = `${input.tenantId}:linkedin:${input.externalThreadId}`
      const existing = [...conversations.values()].find((row) => `${row.tenantId}:linkedin:${row.externalThreadId}` === key)
      if (existing) {
        conversations.set(existing.id, { ...existing, preview: input.preview, lastMessageAt: input.lastMessageAt })
        return { id: existing.id }
      }
      const id = nextId("conversation")
      conversations.set(id, { id, tenantId: input.tenantId, channel: "linkedin", externalThreadId: input.externalThreadId, customerName: input.customerName, customerHandle: input.customerHandle, subject: input.subject, preview: input.preview, lastMessageAt: input.lastMessageAt })
      return { id }
    },
    async insertLinkedInMessageIfNew(input) {
      if (!input.providerMessageId) return null
      const key = `${input.tenantId}:${input.conversationId}:${input.providerMessageId}`
      if (syncedMessages.has(key)) return null
      const id = nextId("message")
      syncedMessages.set(key, id)
      return id
    },
    async insertLinkedInAttachments(input) {
      const existing = storedAttachments.filter((row) => row.messageId === input.messageId)
      if (existing.length) return 0
      for (const attachment of input.attachments) {
        storedAttachments.push({ tenantId: input.tenantId, messageId: input.messageId, ...attachment })
      }
      return input.attachments.length
    },
    async createOutreach(input) {
      const conversation = await this.upsertLinkedInConversation({
        tenantId: input.tenantId,
        externalThreadId: `outreach:${input.profileRef}`,
        customerName: input.contactName,
        customerHandle: input.profileRef,
        preview: input.text.slice(0, 80),
        subject: input.kind,
        lastMessageAt: input.createdAt,
      })
      const item: LinkedInOutreachItem & { tenantId: string } = {
        id: nextId("outreach"),
        tenantId: input.tenantId,
        conversationId: conversation.id,
        contactName: input.contactName,
        profileRef: input.profileRef,
        kind: input.kind,
        text: input.text,
        status: "pending-approval",
        createdAt: input.createdAt.toISOString(),
      }
      messages.push(item)
      return item
    },
    async listOutreach(tenantId) { return messages.filter((message) => message.tenantId === tenantId) },
    async getOutreach(tenantId, id) { return messages.find((message) => message.tenantId === tenantId && message.id === id) ?? null },
    async updateOutreachStatus(tenantId, id, status, sentAt) {
      const index = messages.findIndex((message) => message.tenantId === tenantId && message.id === id)
      if (index >= 0) messages[index] = { ...messages[index]!, status, ...(sentAt ? { sentAt: sentAt.toISOString() } : {}) }
    },
    async getConversationForReply(tenantId, conversationId) {
      const row = conversations.get(conversationId)
      return row && row.tenantId === tenantId ? { channel: row.channel, customerHandle: row.customerHandle, customerName: row.customerName } : null
    },
  }
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json()
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
