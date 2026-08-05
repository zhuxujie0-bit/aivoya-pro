import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"

export type EmailProviderId = "alibaba-mail" | "tencent-exmail" | "netease-mail" | "gmail" | "outlook" | "custom-smtp"
export type EmailSecurityMode = "ssl" | "starttls"

export interface EmailProviderPreset {
  id: EmailProviderId
  label: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  security: EmailSecurityMode
  dailyLimit: number
  minDelayMinutes: number
}

export interface NormalizedEmailConnectionInput {
  providerId: EmailProviderId
  email: string
  username: string
  authSecret: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  security: EmailSecurityMode
  dailyLimit: number
  minDelayMinutes: number
  replySyncEnabled: boolean
}

export interface ChannelAccountRecord {
  id: string
  tenantId: string
  provider: string
  email: string
  displayName: string
  status: string
  authMode: string
  smtpHost: string | null
  smtpPort: number | null
  imapHost: string | null
  imapPort: number | null
  security: string
  username: string
  encryptedSecret: string
  dailyLimit: number
  minDelayMinutes: number
  replySyncEnabled: boolean
  sentToday: number
  sentTodayDate: string
  lastSentAt: Date | null
  timezone: string
  lastError: string | null
  lastTestAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface EmailRecipient {
  leadId?: string
  email: string
  fullName: string
  company: string
}

export interface EmailContent {
  subject: string
  body: string
}

export interface EmailSenderSummary {
  id: string
  email: string
  status: string
  dailyLimit: number
  sentToday: number
}

export interface EmailReadinessInput {
  selectedLeadCount: number
  emailLeadCount: number
  sequenceStepCount: number
  sender?: EmailSenderSummary | null
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ENCRYPTION_ALGORITHM = "aes-256-gcm"
const ENCRYPTION_VERSION = "v1"

export const EMAIL_PROVIDER_PRESETS: readonly EmailProviderPreset[] = [
  {
    id: "alibaba-mail",
    label: "阿里企业邮箱",
    smtpHost: "smtp.qiye.aliyun.com",
    smtpPort: 465,
    imapHost: "imap.qiye.aliyun.com",
    imapPort: 993,
    security: "ssl",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "tencent-exmail",
    label: "腾讯企业邮",
    smtpHost: "smtp.exmail.qq.com",
    smtpPort: 465,
    imapHost: "imap.exmail.qq.com",
    imapPort: 993,
    security: "ssl",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "netease-mail",
    label: "网易企业邮箱",
    smtpHost: "smtp.qiye.163.com",
    smtpPort: 465,
    imapHost: "imap.qiye.163.com",
    imapPort: 993,
    security: "ssl",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "gmail",
    label: "Gmail SMTP",
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    imapHost: "imap.gmail.com",
    imapPort: 993,
    security: "ssl",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "outlook",
    label: "Outlook / Microsoft 365",
    smtpHost: "smtp.office365.com",
    smtpPort: 587,
    imapHost: "outlook.office365.com",
    imapPort: 993,
    security: "starttls",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "custom-smtp",
    label: "自定义 SMTP",
    smtpHost: "",
    smtpPort: 465,
    imapHost: "",
    imapPort: 993,
    security: "ssl",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
]

export function providerById(id: EmailProviderId): EmailProviderPreset {
  return EMAIL_PROVIDER_PRESETS.find((provider) => provider.id === id) ?? EMAIL_PROVIDER_PRESETS[0]!
}

export function normalizeEmailConnectionInput(value: Record<string, unknown>): NormalizedEmailConnectionInput {
  const providerId = parseProviderId(value.providerId)
  const defaults = providerById(providerId)
  const email = stringValue(value.email).toLowerCase()
  const authSecret = stringValue(value.authSecret)
  const smtpHost = stringValue(value.smtpHost) || defaults.smtpHost
  const imapHost = stringValue(value.imapHost) || defaults.imapHost

  if (!EMAIL_RE.test(email)) {
    throw new Error("请输入有效邮箱地址")
  }
  if (!authSecret) {
    throw new Error("请输入邮箱授权码或客户端安全密码")
  }
  if (!smtpHost) {
    throw new Error("请输入 SMTP 服务器地址")
  }

  return {
    providerId,
    email,
    username: stringValue(value.username) || email,
    authSecret,
    smtpHost,
    smtpPort: intInRange(value.smtpPort, 1, 65535, defaults.smtpPort),
    imapHost,
    imapPort: intInRange(value.imapPort, 1, 65535, defaults.imapPort),
    security: value.security === "starttls" ? "starttls" : "ssl",
    dailyLimit: intInRange(value.dailyLimit, 1, 300, defaults.dailyLimit),
    minDelayMinutes: intInRange(value.minDelayMinutes, 1, 120, defaults.minDelayMinutes),
    replySyncEnabled: typeof value.replySyncEnabled === "boolean" ? value.replySyncEnabled : true,
  }
}

export function publicChannelAccount(record: ChannelAccountRecord) {
  return {
    id: record.id,
    providerId: record.provider,
    email: record.email,
    displayName: record.displayName,
    status: record.status,
    authMode: record.authMode,
    smtpHost: record.smtpHost ?? "",
    smtpPort: record.smtpPort ?? 465,
    imapHost: record.imapHost ?? "",
    imapPort: record.imapPort ?? 993,
    security: record.security,
    dailyLimit: record.dailyLimit,
    minDelayMinutes: record.minDelayMinutes,
    replySyncEnabled: record.replySyncEnabled,
    sentToday: record.sentToday,
    sentTodayDate: record.sentTodayDate,
    lastSentAt: record.lastSentAt?.toISOString() ?? null,
    timezone: record.timezone,
    lastError: record.lastError,
    lastTestAt: record.lastTestAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  }
}

export function encryptEmailSecret(secret: string, keyMaterial?: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ENCRYPTION_ALGORITHM, keyFromMaterial(keyMaterial), iv)
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return [
    ENCRYPTION_VERSION,
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":")
}

export function decryptEmailSecret(payload: string, keyMaterial?: string): string {
  const [version, iv, tag, encrypted] = payload.split(":")
  if (version !== ENCRYPTION_VERSION || !iv || !tag || !encrypted) {
    throw new Error("Unsupported encrypted email credential format")
  }
  const decipher = createDecipheriv(ENCRYPTION_ALGORITHM, keyFromMaterial(keyMaterial), Buffer.from(iv, "base64url"))
  decipher.setAuthTag(Buffer.from(tag, "base64url"))
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64url")),
    decipher.final(),
  ]).toString("utf8")
}

export function buildEmailPreview(input: EmailContent & { recipient: EmailRecipient }) {
  const firstName = input.recipient.fullName.split(/\s+/).find(Boolean) ?? input.recipient.fullName
  return {
    subject: renderTemplate(input.subject, input.recipient, firstName),
    text: renderTemplate(input.body, input.recipient, firstName),
  }
}

export function emailCampaignReadiness(input: EmailReadinessInput) {
  const blockers: string[] = []
  const warnings: string[] = []
  const remainingCapacity = input.sender ? Math.max(0, input.sender.dailyLimit - input.sender.sentToday) : 0

  if (input.selectedLeadCount <= 0) blockers.push("请先选择至少一条线索")
  if (input.emailLeadCount <= 0) blockers.push("所选线索没有可发送邮箱")
  if (input.sequenceStepCount <= 0) blockers.push("请先设置至少一封邮件")
  if (!input.sender) {
    blockers.push("请先选择一个已连接的发信邮箱")
  } else {
    if (input.sender.status !== "connected" && input.sender.status !== "warming") {
      blockers.push("发信邮箱不可用，请重新连接")
    }
    if (remainingCapacity <= 0) {
      blockers.push("该邮箱今日发信额度已用完")
    } else if (input.emailLeadCount > remainingCapacity) {
      blockers.push("本次线索数超过该邮箱今日剩余额度")
    }
    if (input.sender.status === "warming") {
      warnings.push("该邮箱仍在预热中，请控制低量发送")
    }
  }

  return {
    canSend: blockers.length === 0,
    blockers,
    warnings,
    remainingCapacity,
  }
}

export function todayKey(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function htmlFromPlainText(text: string): string {
  return `<p>${escapeHtml(text).replace(/\n/g, "<br />")}</p>`
}

function renderTemplate(template: string, recipient: EmailRecipient, firstName: string): string {
  return template
    .replaceAll("{{firstName}}", firstName)
    .replaceAll("{{fullName}}", recipient.fullName)
    .replaceAll("{{company}}", recipient.company)
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function keyFromMaterial(material?: string): Buffer {
  const source = material || process.env.EMAIL_CREDENTIAL_KEY || "development-email-credential-key"
  return createHash("sha256").update(source).digest()
}

function parseProviderId(value: unknown): EmailProviderId {
  const raw = stringValue(value)
  return EMAIL_PROVIDER_PRESETS.some((provider) => provider.id === raw) ? raw as EmailProviderId : "alibaba-mail"
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function intInRange(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}
