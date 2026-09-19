import { isEmailSyntaxValid } from "../lib/email/email-syntax"
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"

export type EmailProviderId = "alibaba-mail" | "tencent-exmail" | "tencent-qq-mail" | "netease-mail" | "gmail" | "outlook" | "custom-smtp"
export type EmailSecurityMode = "ssl" | "starttls"

export interface EmailProviderPreset {
  id: EmailProviderId
  label: string
  smtp: { host: string; port: number; security: EmailSecurityMode }
  imap: { host: string; port: number | null }
  authMode: "app-password"
  status: "supported" | "unsupported"
  instructions: string
  /**
   * 开启 IMAP/SMTP、生成授权码的官方页面。说明文字告诉用户"去设置里开"，
   * 但那一步在另一个网站的另一个页面，让人自己找是没必要的摩擦。
   * 没有稳定官方入口的服务商留空，界面就只显示文字。
   */
  helpUrl?: string
  dailyLimit: number
  minDelayMinutes: number
}

export interface NormalizedEmailConnectionInput {
  providerId: EmailProviderId
  email: string
  username: string
  authSecret: string
  authMode: "app-password"
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number | null
  security: EmailSecurityMode
  dailyLimit: number
  minDelayMinutes: number
  replySyncEnabled: boolean
}

export interface ChannelAccountRecord {
  id: string
  tenantId: string
  ownerUserId: string | null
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

export type EmailServerProtocol = "smtp" | "imap"
export type EmailHostResolver = (hostname: string) => Promise<readonly { address: string; family: number }[]>

export const EMAIL_ERROR_CODES = [
  "EMAIL_AUTHENTICATION_FAILED",
  "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE",
  "EMAIL_ACCOUNT_NOT_CONNECTED",
] as const

export type EmailErrorCode = typeof EMAIL_ERROR_CODES[number]

export function isEmailErrorCode(value: string | null): value is EmailErrorCode {
  return value !== null && EMAIL_ERROR_CODES.includes(value as EmailErrorCode)
}

export function classifyEmailError(error: unknown): EmailErrorCode | null {
  const record = error && typeof error === "object" ? error as Record<string, unknown> : {}
  const code = typeof record.code === "string" ? record.code.toUpperCase() : ""
  if (
    code === "EAUTH"
    || code === "AUTHENTICATIONFAILED"
    || record.responseCode === 535
    || record.authenticationFailed === true
  ) return "EMAIL_AUTHENTICATION_FAILED"
  if (
    ["ETIMEDOUT", "ESOCKETTIMEDOUT", "ECONNECTION", "ESOCKET", "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "EPIPE", "ENETUNREACH", "EHOSTUNREACH"].includes(code)
    || record.name === "TimeoutError"
    || (typeof record.message === "string" && /timed? ?out|connection reset/i.test(record.message))
  ) return "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE"
  return null
}

export function emailErrorMessage(code: EmailErrorCode, protocol: EmailServerProtocol = "smtp"): string {
  if (code === "EMAIL_AUTHENTICATION_FAILED") {
    return protocol === "imap"
      ? "邮箱收信认证失败，请重新配置邮箱授权码。"
      : "邮箱服务器拒绝登录。请确认邮箱地址、第三方客户端安全密码和 SMTP 权限。"
  }
  if (code === "EMAIL_CONNECTION_TEMPORARILY_UNAVAILABLE") {
    return protocol === "imap" ? "收信服务暂时不可用，请稍后重试。" : "邮件服务暂时不可用，请稍后重试。"
  }
  return "请先配置并连接一个可用的发信邮箱。"
}

export class EmailConfigurationError extends Error {
  readonly code: "email_provider_unsupported" | "email_port_not_allowed" | "email_endpoint_not_allowed" | "email_endpoint_unreachable"

  constructor(
    code: "email_provider_unsupported" | "email_port_not_allowed" | "email_endpoint_not_allowed" | "email_endpoint_unreachable",
    message: string,
  ) {
    super(message)
    this.name = "EmailConfigurationError"
    this.code = code
  }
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

const ENCRYPTION_ALGORITHM = "aes-256-gcm"
const ENCRYPTION_VERSION = "v1"
let developmentCredentialWarningWritten = false

export const EMAIL_PROVIDER_PRESETS: readonly EmailProviderPreset[] = [
  {
    id: "alibaba-mail",
    label: "阿里企业邮箱",
    smtp: { host: "smtp.qiye.aliyun.com", port: 465, security: "ssl" },
    imap: { host: "imap.qiye.aliyun.com", port: 993 },
    authMode: "app-password",
    status: "supported",
    instructions: "需在阿里企业邮箱后台开启 SMTP/IMAP，并生成客户端授权码。",
    helpUrl: "https://help.aliyun.com/zh/mail/support/what-is-the-server-address-of-the-alibaba-cloud-email-service",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "tencent-exmail",
    label: "腾讯企业邮",
    smtp: { host: "smtp.exmail.qq.com", port: 465, security: "ssl" },
    imap: { host: "imap.exmail.qq.com", port: 993 },
    authMode: "app-password",
    status: "supported",
    instructions: "需在腾讯企业邮后台开启 SMTP/IMAP，并生成客户端专用密码。",
    helpUrl: "https://exmail.qq.com/qy_mng_logic/doc#10036",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    // 腾讯企业邮指向 exmail.qq.com，@qq.com 个人邮箱连不上。国内起步阶段用个人邮箱
    // 发信是最常见的情况，缺这一项客户只能自己猜出「自定义 SMTP + smtp.qq.com」。
    id: "tencent-qq-mail",
    label: "QQ 邮箱（个人）",
    smtp: { host: "smtp.qq.com", port: 465, security: "ssl" },
    imap: { host: "imap.qq.com", port: 993 },
    authMode: "app-password",
    status: "supported",
    instructions: "在 QQ 邮箱「设置 → 账户」开启 IMAP/SMTP 服务，按短信提示生成 16 位授权码；登录密码不可用。",
    helpUrl: "https://service.mail.qq.com/detail/0/75",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "netease-mail",
    label: "网易企业邮箱",
    smtp: { host: "smtp.qiye.163.com", port: 465, security: "ssl" },
    imap: { host: "imap.qiye.163.com", port: 993 },
    authMode: "app-password",
    status: "supported",
    instructions: "需在网易企业邮箱后台开启 SMTP/IMAP，并生成客户端授权密码。",
    helpUrl: "https://help.mail.163.com/faqDetail.do?code=d7a5dc8471cd0c0e8b4b8f4f8e49998b374173cfe9171305fa1ce630d7f67ac2a5feb28b66796d3b",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "gmail",
    label: "Gmail SMTP",
    smtp: { host: "smtp.gmail.com", port: 465, security: "ssl" },
    imap: { host: "imap.gmail.com", port: 993 },
    authMode: "app-password",
    status: "supported",
    instructions: "需先开启 Google 两步验证，再创建应用专用密码；普通账户密码不可用。",
    helpUrl: "https://support.google.com/accounts/answer/185833",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "outlook",
    label: "Outlook / Microsoft 365",
    smtp: { host: "smtp.office365.com", port: 587, security: "starttls" },
    imap: { host: "outlook.office365.com", port: 993 },
    authMode: "app-password",
    status: "unsupported",
    instructions: "暂不支持，需 OAuth；当前版本不提供 Microsoft 365 OAuth 接入。",
    helpUrl: "https://support.microsoft.com/office/pop-imap-and-smtp-settings-8361e398-8af4-4e97-b147-6c6c4ac95353",
    dailyLimit: 40,
    minDelayMinutes: 6,
  },
  {
    id: "custom-smtp",
    label: "自定义 SMTP",
    smtp: { host: "", port: 465, security: "ssl" },
    imap: { host: "", port: null },
    authMode: "app-password",
    status: "supported",
    instructions: "填写服务商提供的 SMTP 参数；IMAP 可留空以关闭收信同步。",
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
  if (defaults.status === "unsupported") {
    throw new EmailConfigurationError("email_provider_unsupported", defaults.instructions)
  }
  const custom = providerId === "custom-smtp"
  const smtpHost = normalizeHostname(custom ? stringValue(value.smtpHost) : defaults.smtp.host)
  const imapHost = normalizeHostname(custom ? stringValue(value.imapHost) : defaults.imap.host)
  const smtpPort = custom
    ? allowedPort(value.smtpPort, [25, 465, 587], defaults.smtp.port, "SMTP")
    : defaults.smtp.port
  const imapPort = imapHost
    ? custom
      ? allowedPort(value.imapPort, [143, 993], 993, "IMAP")
      : defaults.imap.port
    : null
  const security = custom
    ? smtpPort === 465 ? "ssl" : "starttls"
    : defaults.smtp.security

  if (!isEmailSyntaxValid(email)) {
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
    authMode: defaults.authMode,
    smtpHost,
    smtpPort,
    imapHost,
    imapPort,
    security,
    dailyLimit: intInRange(value.dailyLimit, 1, 300, defaults.dailyLimit),
    minDelayMinutes: intInRange(value.minDelayMinutes, 1, 120, defaults.minDelayMinutes),
    replySyncEnabled: Boolean(imapHost && imapPort) && (typeof value.replySyncEnabled === "boolean" ? value.replySyncEnabled : true),
  }
}

export async function validateEmailServerEndpoint(
  host: string,
  port: number,
  protocol: EmailServerProtocol,
  resolver: EmailHostResolver = resolveHost,
): Promise<{ host: string; servername?: string }> {
  const normalizedHost = normalizeHostname(host)
  allowedPort(port, protocol === "smtp" ? [25, 465, 587] : [143, 993], port, protocol.toUpperCase())
  if (!normalizedHost || isForbiddenHostname(normalizedHost)) throw endpointNotAllowed()

  const literalFamily = isIP(normalizedHost)
  if (literalFamily) {
    if (isForbiddenIp(normalizedHost, literalFamily)) throw endpointNotAllowed()
    return { host: normalizedHost }
  }

  let addresses: readonly { address: string; family: number }[]
  try {
    addresses = await resolver(normalizedHost)
  } catch {
    throw new EmailConfigurationError("email_endpoint_unreachable", "无法解析邮件服务器地址。")
  }
  if (!addresses.length || addresses.some(({ address, family }) => !isIP(address) || isForbiddenIp(address, family))) {
    throw endpointNotAllowed()
  }
  return { host: addresses[0]!.address, servername: normalizedHost }
}

export function resolveEmailCredentialKey(
  keyMaterial: string | undefined,
  env: { NODE_ENV?: string; APP_ENV?: string } = {
    NODE_ENV: process.env.NODE_ENV,
    APP_ENV: process.env.APP_ENV,
  },
  warn: (message: string) => void = console.warn,
): string {
  const configured = keyMaterial?.trim() || process.env.EMAIL_CREDENTIAL_KEY?.trim()
  if (configured) return configured
  if (env.NODE_ENV === "production" || env.APP_ENV === "production") {
    throw new Error("EMAIL_CREDENTIAL_KEY must be configured in production")
  }
  if (!developmentCredentialWarningWritten) {
    warn("[email] EMAIL_CREDENTIAL_KEY is missing; using the development-only fallback key.")
    developmentCredentialWarningWritten = true
  }
  return "development-email-credential-key"
}

export function publicChannelAccount(record: ChannelAccountRecord) {
  return {
    id: record.id,
    ownerUserId: record.ownerUserId,
    providerId: record.provider,
    email: record.email,
    displayName: record.displayName,
    status: record.status,
    authMode: record.authMode,
    smtpHost: record.smtpHost ?? "",
    smtpPort: record.smtpPort ?? 465,
    imapHost: record.imapHost ?? "",
    imapPort: record.imapPort,
    security: record.security,
    dailyLimit: record.dailyLimit,
    minDelayMinutes: record.minDelayMinutes,
    replySyncEnabled: record.replySyncEnabled,
    sentToday: record.sentToday,
    sentTodayDate: record.sentTodayDate,
    lastSentAt: record.lastSentAt?.toISOString() ?? null,
    timezone: record.timezone,
    lastError: isEmailErrorCode(record.lastError) ? record.lastError : null,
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

export function todayKey(date: Date, timezone = "UTC"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date)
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
  const source = resolveEmailCredentialKey(material)
  return createHash("sha256").update(source).digest()
}

function parseProviderId(value: unknown): EmailProviderId {
  const raw = stringValue(value)
  return EMAIL_PROVIDER_PRESETS.some((provider) => provider.id === raw) ? raw as EmailProviderId : "alibaba-mail"
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function normalizeHostname(value: string): string {
  const trimmed = value.trim().toLowerCase().replace(/\.$/, "")
  return trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed
}

function allowedPort(value: unknown, allowed: readonly number[], fallback: number, label: string): number {
  const parsed = value === "" || value === null || value === undefined ? fallback : Number(value)
  if (!Number.isInteger(parsed) || !allowed.includes(parsed)) {
    const choices = allowed.length === 2 ? `${allowed[0]} 或 ${allowed[1]}` : `${allowed.slice(0, -1).join("、")} 或 ${allowed.at(-1)}`
    throw new EmailConfigurationError("email_port_not_allowed", `${label} 端口仅支持 ${choices}。`)
  }
  return parsed
}

async function resolveHost(hostname: string) {
  return lookup(hostname, { all: true, verbatim: true })
}

function isForbiddenHostname(hostname: string): boolean {
  return hostname === "localhost"
    || [".localhost", ".local", ".internal", ".invalid"].some((suffix) => hostname.endsWith(suffix))
}

const FORBIDDEN_IPS = new BlockList()
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) FORBIDDEN_IPS.addSubnet(network, prefix, "ipv4")
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32],
] as const) FORBIDDEN_IPS.addSubnet(network, prefix, "ipv6")

function isForbiddenIp(address: string, family: number): boolean {
  if (family === 6 && address.toLowerCase().startsWith("::")) return true
  return FORBIDDEN_IPS.check(address, family === 6 ? "ipv6" : "ipv4")
}

function endpointNotAllowed(): EmailConfigurationError {
  return new EmailConfigurationError("email_endpoint_not_allowed", "邮件服务器地址不允许连接本机、内网或保留网络。")
}

function intInRange(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}
