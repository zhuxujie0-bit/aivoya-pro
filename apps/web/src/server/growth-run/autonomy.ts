/**
 * growth-run 的自主运行（autonomy）：启动/停止/状态查询接口，轮次调度、
 * 边界判定（预算/联系人数/轮次/时长）与状态持久化。
 *
 * 从 growth-run-api.ts 纯搬迁而来，不改变任何逻辑。
 */

import type { GrowthRunAutonomy, Prisma } from "@prisma/client"
import { createGrowthRunExecution } from "./runs"
import {
  coerceProduct,
  countAutonomyContacts,
  DEFAULT_AUTONOMY_CONTACTS_PER_ROUND,
  DEFAULT_AUTONOMY_INTERVAL_SECONDS,
  DEFAULT_AUTONOMY_MAX_BUDGET_USD,
  DEFAULT_AUTONOMY_MAX_CONTACTS,
  DEFAULT_AUTONOMY_MAX_DURATION_SECONDS,
  DEFAULT_AUTONOMY_MAX_ROUNDS,
  DEFAULT_AUTONOMY_ROUND_BUDGET_USD,
  isRecord,
  json,
  parseJson,
  resolveActor,
  stringValue,
  USD_MICROS,
} from "./shared"
import type { AutonomyConfig, AutonomyStopReason, GrowthRun, GrowthRunContext, GrowthRunEnv } from "./types"

export async function handleAutonomyStart(request: Request, context: GrowthRunContext): Promise<Response> {
  await ensureAutonomyInitialized(context)
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户，无法启动自主运行。" } }, 401)
  }

  const body = parseJson(await request.text())
  const product = coerceProduct(body.product)
  if (!product) {
    return json({ ok: false, error: { message: "缺少有效的产品数据（product）。" } }, 400)
  }
  const parsedConfig = parseAutonomyConfig(body, context.env)
  if ("error" in parsedConfig) {
    return json({ ok: false, error: { message: parsedConfig.error } }, 400)
  }
  const apiKey = stringValue(context.env.OPENAI_API_KEY)
  if (!apiKey) {
    return json({ ok: false, error: { message: "未配置 OpenAI，无法启动自主运行。" } }, 503)
  }
  if (!context.fetch) {
    return json({ ok: false, error: { message: "服务器无法访问模型或数据服务，请稍后重试。" } }, 502)
  }

  return withAutonomyLock(actor.tenantId, context, async () => {
    const existing = await context.prisma.growthRunAutonomy.findUnique({
      where: { tenantId: actor.tenantId },
    })
    if (existing?.status === "running") {
      return json({
        ok: false,
        error: { message: "当前租户的增长工作流已在自主运行。" },
        autonomy: toPublicAutonomyState(existing, context),
      }, 409)
    }
    if (existing && existing.roundsStarted > existing.roundsCompleted) {
      return json({
        ok: false,
        error: { message: "当前轮次仍在收尾，请在收尾完成后重新启动。" },
        autonomy: toPublicAutonomyState(existing, context),
      }, 409)
    }

    clearAutonomyTimer(actor.tenantId, context)
    const startedAt = autonomyNow(context)
    const deadlineAt = new Date(startedAt.getTime() + parsedConfig.config.maxDurationSeconds * 1_000)
    const productJson = product as unknown as Prisma.InputJsonValue
    const record = await context.prisma.growthRunAutonomy.upsert({
      where: { tenantId: actor.tenantId },
      create: {
        tenantId: actor.tenantId,
        actorId: actor.userId,
        status: "running",
        stopReason: null,
        product: productJson,
        ...parsedConfig.config,
        roundsStarted: 0,
        roundsCompleted: 0,
        budgetReservedMicros: 0n,
        contactsUsed: 0,
        startedAt,
        deadlineAt,
        nextRunAt: startedAt,
        lastRunId: null,
        stoppedAt: null,
      },
      update: {
        actorId: actor.userId,
        status: "running",
        stopReason: null,
        product: productJson,
        ...parsedConfig.config,
        roundsStarted: 0,
        roundsCompleted: 0,
        budgetReservedMicros: 0n,
        contactsUsed: 0,
        startedAt,
        deadlineAt,
        nextRunAt: startedAt,
        lastRunId: null,
        stoppedAt: null,
      },
    })
    const sessionCookie = request.headers.get("cookie")
    if (sessionCookie) context.autonomyCookies.set(actor.tenantId, sessionCookie)
    else context.autonomyCookies.delete(actor.tenantId)
    scheduleAutonomyRound(actor.tenantId, startedAt, context)
    return json({ ok: true, autonomy: toPublicAutonomyState(record, context) })
  })
}

export async function handleAutonomyStop(request: Request, context: GrowthRunContext): Promise<Response> {
  await ensureAutonomyInitialized(context)
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }

  return withAutonomyLock(actor.tenantId, context, async () => {
    const existing = await context.prisma.growthRunAutonomy.findUnique({
      where: { tenantId: actor.tenantId },
    })
    if (!existing) {
      return json({ ok: false, error: { message: "当前租户尚未启动自主增长工作流。" } }, 404)
    }
    if (existing.status !== "running") {
      clearAutonomyTimer(actor.tenantId, context)
      return json({ ok: true, autonomy: toPublicAutonomyState(existing, context) })
    }
    const stopped = await stopAutonomy(existing, "manual", context)
    return json({ ok: true, autonomy: toPublicAutonomyState(stopped, context) })
  })
}

export async function handleAutonomyState(request: Request, context: GrowthRunContext): Promise<Response> {
  await ensureAutonomyInitialized(context)
  const actor = await resolveActor(request, context)
  if (!actor) {
    return json({ ok: false, error: { message: "未识别到有效登录租户。" } }, 401)
  }
  const record = await context.prisma.growthRunAutonomy.findUnique({
    where: { tenantId: actor.tenantId },
  })
  if (!record) {
    return json({
      ok: true,
      autonomy: {
        configured: false,
        isRunning: false,
        statusLabel: "尚未启动",
        stopReasonLabel: null,
        triggeredBoundaryLabel: null,
        roundsStarted: 0,
        roundsCompleted: 0,
        roundInProgress: false,
        nextRunAt: null,
        lastRunId: null,
      },
    })
  }
  return json({ ok: true, autonomy: toPublicAutonomyState(record, context) })
}

async function ensureAutonomyInitialized(context: GrowthRunContext): Promise<void> {
  if (!context.autonomyInitialization) {
    context.autonomyInitialization = (async () => {
      try {
        const running = await context.prisma.growthRunAutonomy.findMany({ where: { status: "running" } })
        for (const record of running) {
          // A process restart destroys the in-memory promise for an in-flight round. Replaying it
          // could double-charge providers or duplicate outreach, so recovery fails closed.
          if (record.roundsStarted > record.roundsCompleted) {
            await stopAutonomy(record, "system_error", context)
            continue
          }
          scheduleAutonomyRound(record.tenantId, record.nextRunAt ?? autonomyNow(context), context)
        }
      } catch (error) {
        // The one-shot /jobs API must remain usable even if the autonomy migration has not landed.
        console.error("[growth-run] autonomy initialization failed:", error)
      }
    })()
  }
  await context.autonomyInitialization
}

async function executeAutonomyRound(tenantId: string, context: GrowthRunContext): Promise<void> {
  let execution: { run: GrowthRun; completion: Promise<void> } | undefined
  try {
    execution = await withAutonomyLock(tenantId, context, async () => {
      const record = await context.prisma.growthRunAutonomy.findUnique({ where: { tenantId } })
      if (!record || record.status !== "running") return undefined
      // null 表示某个 Web 进程已领取该轮；多实例下不得重复起跑。
      if (record.nextRunAt === null) return undefined
      const boundary = autonomyBoundaryReached(record, autonomyNow(context), true)
      if (boundary) {
        await stopAutonomy(record, boundary, context)
        return undefined
      }

      const product = coerceProduct(record.product)
      const apiKey = stringValue(context.env.OPENAI_API_KEY)
      if (!product || !apiKey || !context.fetch) {
        await stopAutonomy(record, "system_error", context)
        return undefined
      }
      const remainingContacts = Math.max(0, record.maxContacts - record.contactsUsed)
      const claimed = await context.prisma.growthRunAutonomy.updateMany({
        where: { tenantId, status: "running", nextRunAt: record.nextRunAt },
        data: {
          roundsStarted: { increment: 1 },
          budgetReservedMicros: { increment: record.roundBudgetMicros },
          nextRunAt: null,
        },
      })
      if (claimed.count !== 1) return undefined
      const reserved = await context.prisma.growthRunAutonomy.findUnique({ where: { tenantId } })
      if (!reserved) return undefined
      if (reserved.status !== "running") {
        await context.prisma.growthRunAutonomy.update({
          where: { tenantId },
          data: {
            roundsCompleted: { increment: 1 },
            budgetReservedMicros: { increment: -record.roundBudgetMicros },
          },
        })
        return undefined
      }
      const created = await createGrowthRunExecution({
        actor: { tenantId, userId: reserved.actorId },
        product,
        apiKey,
        context,
        sessionCookie: context.autonomyCookies.get(tenantId),
        autonomy: {
          realDataOnly: true,
          contactLimit: Math.min(DEFAULT_AUTONOMY_CONTACTS_PER_ROUND, remainingContacts),
        },
      })
      await context.prisma.growthRunAutonomy.update({
        where: { tenantId },
        data: { lastRunId: created.run.id },
      })
      return created
    })
  } catch (error) {
    console.error("[growth-run] autonomous round launch failed:", error)
    await stopAutonomyForSystemError(tenantId, context)
    return
  }
  if (!execution) return

  await execution.completion
  await completeAutonomyRound(tenantId, execution.run, context)
}

async function completeAutonomyRound(
  tenantId: string,
  run: GrowthRun,
  context: GrowthRunContext,
): Promise<void> {
  try {
    await withAutonomyLock(tenantId, context, async () => {
      const record = await context.prisma.growthRunAutonomy.update({
        where: { tenantId },
        data: {
          roundsCompleted: { increment: 1 },
          contactsUsed: { increment: countAutonomyContacts(run) },
        },
      })
      if (record.status !== "running") return

      const now = autonomyNow(context)
      const boundary = autonomyBoundaryReached(record, now, false)
      if (boundary) {
        await stopAutonomy(record, boundary, context)
        return
      }
      const intervalAt = new Date(now.getTime() + record.intervalSeconds * 1_000)
      const nextRunAt = intervalAt < record.deadlineAt ? intervalAt : record.deadlineAt
      await context.prisma.growthRunAutonomy.update({
        where: { tenantId },
        data: { nextRunAt },
      })
      scheduleAutonomyRound(tenantId, nextRunAt, context)
    })
  } catch (error) {
    console.error("[growth-run] autonomous round completion failed:", error)
    await stopAutonomyForSystemError(tenantId, context)
  }
}

function scheduleAutonomyRound(tenantId: string, dueAt: Date, context: GrowthRunContext): void {
  clearAutonomyTimer(tenantId, context)
  const delay = Math.max(0, Math.min(2_147_483_647, dueAt.getTime() - autonomyNow(context).getTime()))
  const timer = setTimeout(() => {
    context.autonomyTimers.delete(tenantId)
    void executeAutonomyRound(tenantId, context)
  }, delay)
  context.autonomyTimers.set(tenantId, timer)
}

function clearAutonomyTimer(tenantId: string, context: GrowthRunContext): void {
  const timer = context.autonomyTimers.get(tenantId)
  if (timer) clearTimeout(timer)
  context.autonomyTimers.delete(tenantId)
}

async function stopAutonomy(
  record: GrowthRunAutonomy,
  reason: AutonomyStopReason,
  context: GrowthRunContext,
): Promise<GrowthRunAutonomy> {
  clearAutonomyTimer(record.tenantId, context)
  context.autonomyCookies.delete(record.tenantId)
  return context.prisma.growthRunAutonomy.update({
    where: { tenantId: record.tenantId },
    data: {
      status: "stopped",
      stopReason: reason,
      nextRunAt: null,
      stoppedAt: autonomyNow(context),
      ...(reason === "system_error" && record.roundsStarted > record.roundsCompleted
        ? { roundsCompleted: record.roundsStarted }
        : {}),
    },
  })
}

async function stopAutonomyForSystemError(tenantId: string, context: GrowthRunContext): Promise<void> {
  try {
    await withAutonomyLock(tenantId, context, async () => {
      const record = await context.prisma.growthRunAutonomy.findUnique({ where: { tenantId } })
      if (record?.status === "running") await stopAutonomy(record, "system_error", context)
    })
  } catch (error) {
    clearAutonomyTimer(tenantId, context)
    console.error("[growth-run] failed to persist autonomous stop:", error)
  }
}

function autonomyBoundaryReached(
  record: GrowthRunAutonomy,
  now: Date,
  beforeRound: boolean,
): AutonomyStopReason | undefined {
  // Budget is deliberately first: when several limits coincide, the most safety-critical
  // boundary is the one shown to the operator.
  const budgetAtLimit = beforeRound
    ? record.budgetReservedMicros + record.roundBudgetMicros > record.maxBudgetMicros
    : record.budgetReservedMicros >= record.maxBudgetMicros
  if (budgetAtLimit) return "max_budget"
  if (record.contactsUsed >= record.maxContacts) return "max_contacts"
  if (record.roundsStarted >= record.maxRounds) return "max_rounds"
  if (now >= record.deadlineAt) return "time_window"
  return undefined
}

function toPublicAutonomyState(record: GrowthRunAutonomy, context: GrowthRunContext): Record<string, unknown> {
  const reason = asAutonomyStopReason(record.stopReason)
  const roundInProgress = record.roundsStarted > record.roundsCompleted
  const isRunning = record.status === "running"
  const now = autonomyNow(context)
  const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - record.startedAt.getTime()) / 1_000))
  return {
    configured: true,
    isRunning,
    statusLabel: isRunning ? "自主运行中" : roundInProgress ? "已停止，当前轮次收尾中" : "已停止",
    stopReasonLabel: reason ? AUTONOMY_STOP_REASON_COPY[reason] : null,
    triggeredBoundaryLabel: reason ? AUTONOMY_BOUNDARY_COPY[reason] : null,
    roundsStarted: record.roundsStarted,
    roundsCompleted: record.roundsCompleted,
    roundInProgress,
    nextRunAt: record.nextRunAt?.toISOString() ?? null,
    lastRunId: record.lastRunId,
    startedAt: record.startedAt.toISOString(),
    deadlineAt: record.deadlineAt.toISOString(),
    stoppedAt: record.stoppedAt?.toISOString() ?? null,
    intervalSeconds: record.intervalSeconds,
    boundaries: [
      { label: "最大轮次", limit: record.maxRounds, used: record.roundsStarted, unit: "轮" },
      {
        label: "最大预算",
        limit: microsToUsd(record.maxBudgetMicros),
        used: microsToUsd(record.budgetReservedMicros),
        unit: "美元",
        accountingLabel: "按单轮估算成本预留",
      },
      { label: "最大联系人数", limit: record.maxContacts, used: record.contactsUsed, unit: "人" },
      {
        label: "运行时长",
        limit: record.maxDurationSeconds,
        used: Math.min(elapsedSeconds, record.maxDurationSeconds),
        unit: "秒",
      },
    ],
  }
}

const AUTONOMY_STOP_REASON_COPY: Record<AutonomyStopReason, string> = {
  manual: "用户已手动停止",
  max_rounds: "已达到最大轮次",
  max_budget: "已达到最大预算",
  max_contacts: "已达到最大联系人数",
  time_window: "已达到运行时长上限",
  system_error: "系统异常，已安全停止",
}

const AUTONOMY_BOUNDARY_COPY: Record<AutonomyStopReason, string | null> = {
  manual: null,
  max_rounds: "最大轮次",
  max_budget: "最大预算",
  max_contacts: "最大联系人数",
  time_window: "运行时长",
  system_error: null,
}

function asAutonomyStopReason(value: string | null): AutonomyStopReason | undefined {
  return value && value in AUTONOMY_STOP_REASON_COPY ? value as AutonomyStopReason : undefined
}

function parseAutonomyConfig(
  body: Record<string, unknown>,
  env: GrowthRunEnv,
): { config: AutonomyConfig } | { error: string } {
  const boundaries = isRecord(body.boundaries) ? body.boundaries : {}
  const envRoundBudget = numericValue(env.GROWTH_RUN_ROUND_BUDGET_USD) ?? DEFAULT_AUTONOMY_ROUND_BUDGET_USD
  const fields = [
    parseBoundedNumber(boundaries.maxRounds, DEFAULT_AUTONOMY_MAX_ROUNDS, 1, 1000, true, "最大轮次"),
    parseBoundedNumber(boundaries.maxBudgetUsd, DEFAULT_AUTONOMY_MAX_BUDGET_USD, 0.01, 100_000, false, "最大预算"),
    parseBoundedNumber(boundaries.maxContacts, DEFAULT_AUTONOMY_MAX_CONTACTS, 1, 100_000, true, "最大联系人数"),
    parseBoundedNumber(boundaries.maxDurationSeconds, DEFAULT_AUTONOMY_MAX_DURATION_SECONDS, 1, 7 * 24 * 60 * 60, true, "运行时长"),
    parseBoundedNumber(body.intervalSeconds, DEFAULT_AUTONOMY_INTERVAL_SECONDS, 1, 24 * 60 * 60, true, "轮次间隔"),
    parseBoundedNumber(body.estimatedRoundCostUsd, envRoundBudget, 0.01, 10_000, false, "单轮估算成本"),
  ] as const
  const invalid = fields.find((field) => "error" in field)
  if (invalid && "error" in invalid) return { error: invalid.error }
  const [maxRounds, maxBudgetUsd, maxContacts, maxDurationSeconds, intervalSeconds, roundBudgetUsd] = fields
    .map((field) => "value" in field ? field.value : 0)
  if (roundBudgetUsd > maxBudgetUsd) {
    return { error: "最大预算不得低于单轮估算成本。" }
  }
  return {
    config: {
      intervalSeconds,
      maxRounds,
      maxBudgetMicros: usdToMicros(maxBudgetUsd),
      roundBudgetMicros: usdToMicros(roundBudgetUsd),
      maxContacts,
      maxDurationSeconds,
    },
  }
}

function parseBoundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  integer: boolean,
  label: string,
): { value: number } | { error: string } {
  if (value === undefined || value === null || value === "") return { value: fallback }
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < min || parsed > max || (integer && !Number.isInteger(parsed))) {
    return { error: `${label}配置无效，允许范围为 ${min} 至 ${max}${integer ? " 的整数" : ""}。` }
  }
  return { value: parsed }
}

function numericValue(value: string | undefined): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function usdToMicros(value: number): bigint {
  return BigInt(Math.round(value * USD_MICROS))
}

function microsToUsd(value: bigint): number {
  return Number(value) / USD_MICROS
}

function autonomyNow(context: GrowthRunContext): Date {
  const now = new Date(context.now())
  return Number.isNaN(now.getTime()) ? new Date() : now
}

async function withAutonomyLock<T>(
  tenantId: string,
  context: GrowthRunContext,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = context.autonomyOperations.get(tenantId) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const queued = previous.catch(() => undefined).then(() => gate)
  context.autonomyOperations.set(tenantId, queued)
  await previous.catch(() => undefined)
  try {
    return await operation()
  } finally {
    release()
    if (context.autonomyOperations.get(tenantId) === queued) {
      context.autonomyOperations.delete(tenantId)
    }
  }
}
