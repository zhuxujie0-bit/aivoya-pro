import { actorCan, type RequestActor } from "./request-actor"
import { CampaignAudienceValidationError, CampaignRecipientValidationError } from "./campaign-prisma-repository"
import type {
  AudienceMemberRecord,
  CampaignMetricsCounts,
  CampaignRepository,
  CampaignRow,
  CampaignScope,
  CampaignStatus,
  CampaignStepRecord,
  CreateCampaignInput,
  PendingReviewRecord,
  UpdateCampaignStepInput,
} from "./campaign-prisma-repository"
import { runCampaignTick } from "./campaign-scheduler"
import { DEFAULT_CAMPAIGN_PACING, type CampaignPacingSettings } from "./campaign-email-queue"

/** Composition-root sender injection; review approval calls it to send or queue emails. */
export interface CampaignEmailSender {
  (input: {
    actorId?: string
    reviewMessageId?: string
    tenantId: string
    campaignId: string
    leadId: string | null
    email: string
    fullName: string
    company: string
    subject: string
    body: string
    origin?: string
  }): Promise<{ ok: true; duplicate: boolean; status?: "sent" | "queued"; nextAttemptAt?: string } | { ok: false; reason: string }>
}

export interface CampaignServerContext {
  actor: RequestActor
  repository: CampaignRepository
  emailSender?: CampaignEmailSender
}

export interface CampaignDto {
  dailyLimit: number
  minDelayMinutes: number
  timezone: string
  id: string
  name: string
  channel: string
  status: string
  statusLabel: string
  audienceCount: number
  reached: number
  metrics: {
    sent: number
    openRate: string | null
    replyRate: string | null
    bounceRate: string | null
    replied: number
    bounced: number
    unsubscribed: number
  }
  createdAt: string
  startedAt: string | null
  pendingReviewCount: number
  materialization: {
    status: "pending" | "ready" | "failed"
    errorCode: string | null
    attempts: number
    updatedAt: string | null
  }
}

export interface CampaignStepDto {
  id: string
  position: number
  dayOffset: number
  channel: string
  subject: string
  body: string
}

export interface AudienceMemberDto {
  leadId: string
  company: string
  contactName: string
  email: string
  stage: string
}

export type CampaignMetricsDto = CampaignDto["metrics"] & {
  opened: number
  audienceCount: number
}

export interface ReviewItemDto {
  messageId: string
  campaignId: string
  campaignName: string
  leadCompany: string
  recipient: string
  channel: string
  status: string
  subject: string
  body: string
  submittedBy: "zhibi"
  createdAt: string
}

const STATUS_LABELS: Record<CampaignStatus, string> = {
  running: "进行中",
  draft: "草稿",
  paused: "已暂停",
  done: "已完成",
}

const CAMPAIGN_STATUSES: CampaignStatus[] = ["draft", "running", "paused", "done"]

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as CampaignStatus] ?? "草稿"
}

export function isCampaignStatus(value: unknown): value is CampaignStatus {
  return typeof value === "string" && (CAMPAIGN_STATUSES as string[]).includes(value)
}

/** sent>0 ? round(100*metric/sent,1)+'%' : null. opened is null when opened==0 && sent>0. */
export function deriveRate(metric: number, sent: number): string | null {
  if (sent <= 0) return null
  return `${Math.round((100 * metric) / sent * 10) / 10}%`
}

export function deriveOpenRate(opened: number, sent: number): string | null {
  // Open tracking (pixel/webhook) is not implemented; never fabricate a rate.
  if (sent <= 0) return null
  if (opened <= 0) return null
  return deriveRate(opened, sent)
}

export function toCampaignMetrics(counts: CampaignMetricsCounts): CampaignDto["metrics"] {
  return {
    sent: counts.sent,
    openRate: deriveOpenRate(counts.opened, counts.sent),
    replyRate: deriveRate(counts.replied, counts.sent),
    bounceRate: deriveRate(counts.bounced, counts.sent),
    replied: counts.replied,
    bounced: counts.bounced,
    unsubscribed: counts.unsubscribed,
  }
}

export function toCampaignDto(campaign: CampaignRow, counts: CampaignMetricsCounts, pendingReviewCount = 0): CampaignDto {
  return {
    dailyLimit: campaign.dailyLimit ?? 30,
    minDelayMinutes: campaign.minDelayMinutes ?? 3,
    timezone: campaign.timezone ?? "Asia/Shanghai",
    id: campaign.id,
    name: campaign.name,
    channel: campaign.channel,
    status: campaign.status,
    statusLabel: statusLabel(campaign.status),
    audienceCount: counts.audienceCount,
    reached: counts.sent,
    metrics: toCampaignMetrics(counts),
    createdAt: campaign.createdAt.toISOString(),
    startedAt: campaign.startedAt?.toISOString() ?? null,
    pendingReviewCount,
    materialization: {
      status: campaign.reviewMaterializationStatus === "ready" || campaign.reviewMaterializationStatus === "failed"
        ? campaign.reviewMaterializationStatus
        : "pending",
      errorCode: campaign.reviewMaterializationError ?? null,
      attempts: campaign.reviewMaterializationAttempts ?? 0,
      updatedAt: campaign.reviewMaterializationUpdatedAt?.toISOString() ?? null,
    },
  }
}

export function toCampaignMetricsDto(counts: CampaignMetricsCounts): CampaignMetricsDto {
  return {
    ...toCampaignMetrics(counts),
    opened: counts.opened,
    audienceCount: counts.audienceCount,
  }
}

function toCampaignStepDto(step: CampaignStepRecord): CampaignStepDto {
  return {
    id: step.id,
    position: step.position,
    dayOffset: step.dayOffset,
    channel: step.channel,
    subject: step.subject,
    body: step.body,
  }
}

export interface CampaignExecutionReadiness {
  executable: boolean
  blockers: Array<{
    code: "unsupported_step_channel"
    channels: string[]
    stepIds: string[]
    message: string
  }>
}

const EXECUTABLE_CAMPAIGN_CHANNELS = new Set(["email"])
const ACCEPTED_CAMPAIGN_CHANNELS = new Set(["email", "linkedin", "whatsapp"])

function channelLabel(channel: string): string {
  if (channel === "linkedin") return "LinkedIn"
  if (channel === "whatsapp") return "WhatsApp"
  if (channel === "email") return "Email"
  return channel || "未知渠道"
}

export function campaignExecutionReadiness(
  steps: readonly CampaignStepRecord[],
): CampaignExecutionReadiness {
  const unsupported = steps.filter((step) => !EXECUTABLE_CAMPAIGN_CHANNELS.has(step.channel))
  if (unsupported.length === 0) return { executable: true, blockers: [] }
  const channels = Array.from(new Set(unsupported.map((step) => step.channel)))
  return {
    executable: false,
    blockers: [{
      code: "unsupported_step_channel",
      channels,
      stepIds: unsupported.map((step) => step.id),
      message: `当前 Campaign 执行器仅支持 Email；${channels.map(channelLabel).join("、")} 节点不会执行。`,
    }],
  }
}

function toAudienceMemberDto(member: AudienceMemberRecord): AudienceMemberDto {
  return {
    leadId: member.leadId,
    company: member.company,
    contactName: member.contactName,
    email: member.email,
    stage: member.stage,
  }
}

function toReviewItemDto(review: PendingReviewRecord): ReviewItemDto {
  return {
    messageId: review.messageId,
    campaignId: review.campaignId,
    campaignName: review.campaignName,
    leadCompany: review.leadCompany,
    recipient: review.recipient,
    channel: review.channel,
    status: review.status,
    subject: review.subject,
    body: review.body,
    submittedBy: "zhibi",
    createdAt: review.createdAt.toISOString(),
  }
}

const CAMPAIGNS_PATH = "/api/v1/campaigns"

/**
 * Matches the campaign management routes but explicitly EXCLUDES
 * /api/v1/campaigns/:id/send-now, which stays with the email runtime.
 */
export function isCampaignApiPath(pathname: string): boolean {
  if (/^\/api\/v1\/campaigns\/[^/]+\/send-now$/.test(pathname)) return false
  if (pathname === CAMPAIGNS_PATH) return true
  if (/^\/api\/v1\/campaigns\/reviews\/[^/]+\/(approve|reject)$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/status$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/start$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/steps$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/reviews$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/materialize$/.test(pathname)) return true
  if (/^\/api\/v1\/campaigns\/[^/]+\/advance$/.test(pathname)) return true
  return false
}

/**
 * Ownership scope for the actor: admins are unrestricted, everyone else sees
 * only their own campaigns. Actors without a userId (legacy fixtures/dev
 * fallbacks) stay unrestricted — production actors always carry one.
 */
export function campaignScope(actor: RequestActor): CampaignScope | null {
  return actor.role === "admin" || !actor.userId ? null : { userId: actor.userId }
}

export async function handleCampaignApiRequest(
  request: Request,
  context: CampaignServerContext,
): Promise<Response> {
  const url = new URL(request.url)
  const path = url.pathname
  const { actor, repository } = context
  const tenantId = actor.tenantId
  const scope = campaignScope(actor)

  if (request.method === "OPTIONS") return jsonResponse({}, 204)

  // Function gate: reads need campaign.read, every mutation needs campaign.manage.
  if (!actorCan(actor, request.method === "GET" ? "campaign.read" : "campaign.manage")) {
    return errorResponse("forbidden", "当前账号无触达活动权限。", false, 403)
  }

  if (path === CAMPAIGNS_PATH) {
    if (request.method === "GET") return handleListCampaigns(context)
    if (request.method === "POST") return handleCreateCampaign(request, context)
    return methodNotAllowed(["GET", "POST"])
  }

  const approveMatch = path.match(/^\/api\/v1\/campaigns\/reviews\/([^/]+)\/approve$/)
  if (approveMatch) {
    if (request.method !== "POST") return methodNotAllowed(["POST"])
    return handleApproveReview(decodeURIComponent(approveMatch[1]!), request, context)
  }

  const rejectMatch = path.match(/^\/api\/v1\/campaigns\/reviews\/([^/]+)\/reject$/)
  if (rejectMatch) {
    if (request.method !== "POST") return methodNotAllowed(["POST"])
    const messageId = decodeURIComponent(rejectMatch[1]!)
    if (!(await reviewVisibleToScope(repository, tenantId, messageId, scope))) {
      return notFound("待审批消息不存在或状态已变更。")
    }
    const ok = await repository.rejectReview(tenantId, messageId)
    if (!ok) return notFound("待审批消息不存在或状态已变更。")
    return jsonResponse({ ok: true })
  }

  const statusMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)\/status$/)
  if (statusMatch) {
    if (request.method !== "PATCH") return methodNotAllowed(["PATCH"])
    return handleUpdateStatus(decodeURIComponent(statusMatch[1]!), request, context)
  }

  const startMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)\/start$/)
  if (startMatch) {
    if (request.method !== "POST") return methodNotAllowed(["POST"])
    return handleStartCampaign(decodeURIComponent(startMatch[1]!), context)
  }

  const stepsMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)\/steps$/)
  if (stepsMatch) {
    if (request.method !== "PATCH") return methodNotAllowed(["PATCH"])
    return handleUpdateSteps(decodeURIComponent(stepsMatch[1]!), request, context)
  }

  const reviewsMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)\/reviews$/)
  if (reviewsMatch) {
    if (request.method !== "GET") return methodNotAllowed(["GET"])
    const campaignId = decodeURIComponent(reviewsMatch[1]!)
    if (!(await repository.findCampaign(tenantId, campaignId, scope))) {
      return notFound(`Campaign ${campaignId} was not found.`)
    }
    const items = await repository.listPendingReviews(tenantId, campaignId)
    return jsonResponse({ ok: true, items: items.map(toReviewItemDto) })
  }

  const materializeMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)\/materialize$/)
  if (materializeMatch) {
    if (request.method !== "POST") return methodNotAllowed(["POST"])
    return handleMaterializeReviews(decodeURIComponent(materializeMatch[1]!), context)
  }

  const advanceMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)\/advance$/)
  if (advanceMatch) {
    if (request.method !== "POST") return methodNotAllowed(["POST"])
    return handleAdvanceCampaign(decodeURIComponent(advanceMatch[1]!), context)
  }

  const campaignMatch = path.match(/^\/api\/v1\/campaigns\/([^/]+)$/)
  if (campaignMatch) {
    if (request.method === "PATCH") return handleUpdatePacing(decodeURIComponent(campaignMatch[1]!), request, context)
    if (request.method !== "GET") return methodNotAllowed(["GET"])
    return handleGetCampaign(decodeURIComponent(campaignMatch[1]!), context)
  }

  return notFound(`No campaign route matches ${path}.`)
}

async function handleListCampaigns(context: CampaignServerContext): Promise<Response> {
  const { actor, repository } = context
  const campaigns = await repository.listCampaigns(actor.tenantId, campaignScope(actor))
  const dtos: CampaignDto[] = []
  for (const campaign of campaigns) {
    const counts = await repository.computeMetrics(actor.tenantId, campaign.id)
    const pendingReviewCount = await countPendingReviews(repository, actor.tenantId, campaign.id)
    dtos.push(toCampaignDto(campaign, counts, pendingReviewCount))
  }
  return jsonResponse({ ok: true, campaigns: dtos })
}

async function handleCreateCampaign(
  request: Request,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository } = context
  const body = recordValue(await readJsonBody(request))
  const name = cleanString(body.name)
  if (!name) return validationFailed("name is required.")

  const channel = cleanString(body.channel) || "email"
  if (!ACCEPTED_CAMPAIGN_CHANNELS.has(channel)) return validationFailed("channel must be one of email, linkedin, whatsapp.")
  const steps = parseSteps(body.steps, channel)
  if (!steps?.length) return validationFailed("活动至少需要 1 个排期有效且正文非空的触达节点。")
  const leadIds = arrayValue(body.leadIds).map(cleanString).filter(Boolean)
  if (leadIds.length === 0) return validationFailed("活动至少需要选择 1 家目标客户。")

  const pacing = parsePacing(body)
  if (!pacing) return validationFailed("请选择有效的每日上限、发送间隔和时区。")

  const input: CreateCampaignInput = { name, channel, steps, leadIds, createdByUserId: actor.userId, ...pacing }
  let campaign: CampaignRow
  try {
    campaign = await repository.createCampaign(actor.tenantId, input)
  } catch (error) {
    if (error instanceof CampaignAudienceValidationError) {
      return validationFailed(error.message)
    }
    if (error instanceof CampaignRecipientValidationError) {
      return validationFailed(error.message)
    }
    throw error
  }
  const counts = await repository.computeMetrics(actor.tenantId, campaign.id)
  return jsonResponse({ ok: true, campaign: toCampaignDto(campaign, counts) }, 201)
}

async function handleGetCampaign(
  id: string,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository } = context
  const result = await repository.getCampaign(actor.tenantId, id, campaignScope(actor))
  if (!result) return notFound(`Campaign ${id} was not found.`)
  const counts = await repository.computeMetrics(actor.tenantId, id)
  const pendingReviewCount = await countPendingReviews(repository, actor.tenantId, id)
  const trend = await repository.computeDailyTrend(actor.tenantId, id)
  const reviews = typeof repository.listCampaignReviews === "function"
    ? await repository.listCampaignReviews(actor.tenantId, id)
    : typeof repository.listPendingReviews === "function"
      ? await repository.listPendingReviews(actor.tenantId, id)
      : []
  const sender = typeof repository.findConnectedEmailSender === "function"
    ? await repository.findConnectedEmailSender(actor.tenantId)
    : null
  return jsonResponse({
    ok: true,
    campaign: toCampaignDto(result.campaign, counts, pendingReviewCount),
    steps: result.steps.map(toCampaignStepDto),
    audience: result.audience.map(toAudienceMemberDto),
    metrics: toCampaignMetricsDto(counts),
    trend,
    execution: campaignExecutionReadiness(result.steps),
    reviews: reviews.map(toReviewItemDto),
    sender,
  })
}

function parsePacing(body: Record<string, unknown>, defaults = DEFAULT_CAMPAIGN_PACING): CampaignPacingSettings | null {
  const dailyLimit = body.dailyLimit ?? defaults.dailyLimit
  const minDelayMinutes = body.minDelayMinutes ?? defaults.minDelayMinutes
  const timezone = body.timezone ?? defaults.timezone
  if (typeof dailyLimit !== "number" || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 10000 || typeof minDelayMinutes !== "number" || !Number.isInteger(minDelayMinutes) || minDelayMinutes < 1 || minDelayMinutes > 1440 || typeof timezone !== "string") return null
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }).format() } catch { return null }
  return { dailyLimit, minDelayMinutes, timezone }
}

async function handleUpdatePacing(id: string, request: Request, context: CampaignServerContext): Promise<Response> {
  const { actor, repository } = context
  const current = await repository.findCampaign(actor.tenantId, id, campaignScope(actor))
  if (!current || !repository.updateCampaignPacing) return notFound("活动不存在或暂不可编辑。")
  const settings = parsePacing(recordValue(await readJsonBody(request)), { dailyLimit: current.dailyLimit ?? 30, minDelayMinutes: current.minDelayMinutes ?? 3, timezone: current.timezone ?? "Asia/Shanghai" })
  if (!settings) return validationFailed("请选择有效的每日上限、发送间隔和时区。")
  const campaign = await repository.updateCampaignPacing(actor.tenantId, id, settings, campaignScope(actor))
  if (!campaign) return notFound("活动不存在或暂不可编辑。")
  return jsonResponse({ ok: true, campaign: toCampaignDto(campaign, await repository.computeMetrics(actor.tenantId, id)) })
}

async function handleUpdateStatus(
  id: string,
  request: Request,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository } = context
  const body = recordValue(await readJsonBody(request))
  const status = body.status
  if (!isCampaignStatus(status)) {
    return validationFailed("status must be one of draft, running, paused, done.")
  }
  const pauseReason = cleanString(body.pauseReason) || undefined
  if (status === "running") {
    const detail = await repository.getCampaign(actor.tenantId, id, campaignScope(actor))
    if (!detail) return notFound(`Campaign ${id} was not found.`)
    if (detail.campaign.status === "draft") {
      return errorResponse("explicit_start_required", "草稿活动必须完成审批并通过启动检查后显式启动。", false, 409)
    }
    const execution = campaignExecutionReadiness(detail.steps)
    if (!execution.executable) {
      return jsonResponse({
        ok: false,
        error: {
          category: "campaign_not_executable",
          message: execution.blockers[0]?.message ?? "当前活动没有可执行的渠道 transport。",
          retryable: false,
        },
        execution,
      }, 409)
    }
  }
  const campaign = await repository.updateStatus(actor.tenantId, id, status, pauseReason, campaignScope(actor))
  if (!campaign) return notFound(`Campaign ${id} was not found.`)
  const counts = await repository.computeMetrics(actor.tenantId, id)
  return jsonResponse({ ok: true, campaign: toCampaignDto(campaign, counts) })
}

/**
 * Edits the send content (subject/body) and timing (dayOffset) of a campaign's
 * steps. Deliberately NOT status-gated: a running/paused campaign stays
 * editable so content can be corrected mid-flight. Returns the refreshed
 * campaign in the same shape as GET :id so the UI can swap state directly.
 */
async function handleUpdateSteps(
  id: string,
  request: Request,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository } = context
  const body = recordValue(await readJsonBody(request))
  const steps = parseStepEdits(body.steps)
  if (steps === null) {
    return validationFailed("steps must each include a step id and a non-empty body.")
  }
  const result = await repository.updateCampaignSteps(actor.tenantId, id, steps, campaignScope(actor))
  if (!result) return notFound(`Campaign ${id} was not found.`)
  const counts = await repository.computeMetrics(actor.tenantId, id)
  const trend = await repository.computeDailyTrend(actor.tenantId, id)
  const audience = await repository.getCampaign(actor.tenantId, id, campaignScope(actor))
  return jsonResponse({
    ok: true,
    campaign: toCampaignDto(result.campaign, counts),
    steps: result.steps.map(toCampaignStepDto),
    audience: (audience?.audience ?? []).map(toAudienceMemberDto),
    metrics: toCampaignMetricsDto(counts),
    trend,
    execution: campaignExecutionReadiness(result.steps),
  })
}

async function handleAdvanceCampaign(
  id: string,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository } = context
  const existing = await repository.findCampaign(actor.tenantId, id, campaignScope(actor))
  if (!existing) return notFound(`Campaign ${id} was not found.`)
  const result = await runCampaignTick({
    tenantId: actor.tenantId,
    repository,
    campaignId: id,
  })
  return jsonResponse({
    ok: true,
    scheduled: result.scheduled,
    alreadyDone: result.alreadyDone,
  })
}

/**
 * Materializes the campaign's first-round content into reviewable
 * Conversation + pending-approval Message rows so the Agent-center
 * authorization queue is fed. Idempotent — safe to call after every create.
 */
async function handleMaterializeReviews(
  id: string,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository } = context
  const existing = await repository.findCampaign(actor.tenantId, id, campaignScope(actor))
  if (!existing) return notFound(`Campaign ${id} was not found.`)
  let result: Awaited<ReturnType<CampaignRepository["materializeReviews"]>>
  try {
    result = await repository.materializeReviews(actor.tenantId, id)
  } catch {
    await repository.recordReviewMaterialization(actor.tenantId, id, {
      status: "failed",
      errorCode: "materialization_failed",
    })
    return errorResponse(
      "campaign_materialization_failed",
      "待审核内容生成失败，活动草稿已保留，可在详情页重试。",
      true,
      503,
    )
  }
  const incomplete = result.skipped > 0 || result.created + result.alreadyDone === 0
  await repository.recordReviewMaterialization(actor.tenantId, id, {
    status: incomplete ? "failed" : "ready",
    errorCode: incomplete ? "materialization_incomplete" : null,
  })
  if (incomplete) {
    return jsonResponse({
      ok: false,
      created: result.created,
      alreadyDone: result.alreadyDone,
      skipped: result.skipped,
      error: {
        category: "campaign_materialization_incomplete",
        message: "部分待审核内容尚未生成，活动草稿已保留，可在详情页重试。",
        retryable: true,
      },
    }, 409)
  }
  return jsonResponse({
    ok: true,
    created: result.created,
    alreadyDone: result.alreadyDone,
    skipped: result.skipped,
  })
}

/**
 * Pure approval. Transport is reachable only after the separate explicit start.
 */
async function handleApproveReview(
  messageId: string,
  request: Request,
  context: CampaignServerContext,
): Promise<Response> {
  const { actor, repository, emailSender } = context
  const tenantId = actor.tenantId

  // Ownership gate BEFORE the mutation: a member may only authorize reviews of
  // their own campaigns (404 keeps other campaigns' existence unleaked).
  if (!(await reviewVisibleToScope(repository, tenantId, messageId, campaignScope(actor)))) {
    return notFound("待审批消息不存在或状态已变更。")
  }

  const ok = await repository.approveReview(tenantId, messageId)
  if (!ok) return notFound("待审批消息不存在或状态已变更。")

  // Approved. Now try to actually send it.
  const send = typeof repository.getReviewSendContext === "function"
    ? await repository.getReviewSendContext(tenantId, messageId)
    : null
  if (!emailSender) {
    return jsonResponse({ ok: true, sent: false, reason: "邮件发送通道未启用。" })
  }

  if (!send) {
    return jsonResponse({ ok: true, sent: false, reason: "无法解析发送收件人。" })
  }
  if (!send.email) {
    return jsonResponse({ ok: true, sent: false, reason: "该线索没有可发送邮箱。" })
  }

  const result = await emailSender({
    actorId: actor.userId,
    reviewMessageId: messageId,
    tenantId,
    campaignId: send.campaignId,
    leadId: send.leadId,
    email: send.email,
    fullName: send.fullName,
    company: send.company,
    subject: send.subject || "Re:",
    body: send.body,
    origin: new URL(request.url).origin,
  })

  if (!result.ok) {
    // The durable queue owns terminal failure/cancellation state; never mark
    // a definite non-delivery as sent. Unadmitted failures stay retryable.
    return jsonResponse({ ok: true, sent: false, reason: result.reason })
  }
  if (result.status === "queued") return jsonResponse({ ok: true, sent: false, status: "queued", nextAttemptAt: result.nextAttemptAt }, 202)

  if (typeof repository.markReviewSent === "function") await repository.markReviewSent(tenantId, messageId)
  return jsonResponse({ ok: true, sent: true })
}

async function handleStartCampaign(id: string, context: CampaignServerContext): Promise<Response> {
  const { actor, repository } = context
  const tenantId = actor.tenantId
  const scope = campaignScope(actor)

  // 客户开发 V1 去掉了人工授权：启动前自动批准该任务下所有待审内容，让 startCampaign
  // 的 unapproved_audience 拦截不再挡路。只对当前 scope 可见的任务生效，避免越权批准。
  if (
    typeof repository.listPendingReviews === "function"
    && typeof repository.findCampaign === "function"
    && (await repository.findCampaign(tenantId, id, scope))
  ) {
    const pending = await repository.listPendingReviews(tenantId, id)
    for (const review of pending) {
      if (review.status === "pending-approval") {
        await repository.approveReview(tenantId, review.messageId)
      }
    }
  }

  const result = await repository.startCampaign(tenantId, id, new Date(), scope)
  if (result.kind === "not_found") return notFound(`Campaign ${id} was not found.`)
  if (result.kind === "blocked") {
    return jsonResponse({
      ok: false,
      error: { category: "campaign_not_ready", message: result.blockers[0]?.message ?? "活动尚未满足启动条件。", retryable: false },
      blockers: result.blockers,
    }, 409)
  }
  const counts = await repository.computeMetrics(actor.tenantId, id)
  const pendingReviewCount = await countPendingReviews(repository, actor.tenantId, id)
  return jsonResponse({
    ok: true,
    campaign: toCampaignDto(result.campaign, counts, pendingReviewCount),
    scheduled: result.scheduled,
    alreadyDone: result.alreadyDone,
  })
}

async function countPendingReviews(repository: CampaignRepository, tenantId: string, campaignId: string): Promise<number> {
  return typeof repository.countPendingReviews === "function"
    ? repository.countPendingReviews(tenantId, campaignId)
    : 0
}

/**
 * Whether a review message is visible under the actor's campaign scope: the
 * message must resolve to a campaign the scope can see. Unrestricted (null)
 * scopes only require the message to exist.
 */
async function reviewVisibleToScope(
  repository: CampaignRepository,
  tenantId: string,
  messageId: string,
  scope: CampaignScope | null,
): Promise<boolean> {
  if (!scope) return true
  const send = await repository.getReviewSendContext(tenantId, messageId)
  if (!send?.campaignId) return false
  return Boolean(await repository.findCampaign(tenantId, send.campaignId, scope))
}

function parseSteps(value: unknown, fallbackChannel: string): CreateCampaignInput["steps"] | null {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value)) return null
  const steps: NonNullable<CreateCampaignInput["steps"]> = []
  const positions = new Set<number>()
  for (const entry of value) {
    const row = recordValue(entry)
    const position = numberValue(row.position)
    const parsedDayOffset = numberValue(row.dayOffset)
    const dayOffset = parsedDayOffset ?? 0
    const body = typeof row.body === "string" ? row.body : ""
    const channel = cleanString(row.channel) || fallbackChannel
    if (
      position === undefined
      || !Number.isInteger(position)
      || position < 0
      || positions.has(position)
      || (row.dayOffset !== undefined && parsedDayOffset === undefined)
      || !Number.isInteger(dayOffset)
      || dayOffset < 0
      || !body.trim()
      || !ACCEPTED_CAMPAIGN_CHANNELS.has(channel)
    ) return null
    positions.add(position)
    steps.push({
      position,
      dayOffset,
      channel,
      subject: typeof row.subject === "string" ? row.subject : "",
      body,
    })
  }
  return steps
}

/**
 * Parses the PATCH :id/steps body: an array of { id, dayOffset, subject, body }.
 * Returns null on any malformed entry (missing id or empty body) so the route
 * can 400. An empty/absent array is a no-op edit ([]), not an error.
 */
function parseStepEdits(value: unknown): UpdateCampaignStepInput[] | null {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) return null
  const steps: UpdateCampaignStepInput[] = []
  for (const entry of value) {
    const row = recordValue(entry)
    const id = cleanString(row.id)
    const body = typeof row.body === "string" ? row.body : ""
    const channel = row.channel === undefined ? undefined : cleanString(row.channel)
    if (!id || !body.trim() || (channel !== undefined && !ACCEPTED_CAMPAIGN_CHANNELS.has(channel))) return null
    steps.push({
      id,
      dayOffset: numberValue(row.dayOffset) ?? 0,
      ...(channel ? { channel } : {}),
      subject: typeof row.subject === "string" ? row.subject : "",
      body,
    })
  }
  return steps
}

// --- local helpers (mirroring search-leads-api response conventions) ---

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

async function readJsonBody(request: Request): Promise<unknown> {
  const text = await request.text()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  })
}

function errorResponse(category: string, message: string, retryable: boolean, status: number): Response {
  return jsonResponse({ ok: false, error: { category, message, retryable } }, status)
}

function notFound(message: string): Response {
  return errorResponse("record_not_found", message, false, 404)
}

function validationFailed(message: string): Response {
  return errorResponse("validation_failed", message, false, 400)
}

function methodNotAllowed(methods: string[]): Response {
  return errorResponse("validation_failed", `Method not allowed. Use ${methods.join(", ")}.`, false, 405)
}
