import type { PrismaClient } from "@prisma/client"

import type { ActorResolver, RequestActor } from "./request-actor"

export const AUTONOMOUS_REPLY_RUNS_PATH = "/api/v1/inbox/autonomous-reply-runs"

export interface AutonomousReplyRunsContext {
  prisma: PrismaClient
  actorResolver: ActorResolver
}

export function isAutonomousReplyRunsApiPath(pathname: string): boolean {
  return pathname === AUTONOMOUS_REPLY_RUNS_PATH
}

export async function handleAutonomousReplyRunsRequest(
  request: Request,
  context: AutonomousReplyRunsContext,
): Promise<Response> {
  if (!isAutonomousReplyRunsApiPath(new URL(request.url).pathname)) return json({ ok: false, error: { message: "接口不存在。" } }, 404)
  if (request.method !== "GET") return json({ ok: false, error: { message: "仅支持 GET。" } }, 405)

  let actor: RequestActor
  try {
    actor = await context.actorResolver.resolve(request)
  } catch {
    return json({ ok: false, error: { code: "unauthorized", message: "请先登录。" } }, 401)
  }

  const url = new URL(request.url)
  const conversationId = url.searchParams.get("conversationId")?.trim() || undefined
  const limit = parseLimit(url.searchParams.get("limit"))

  try {
    const rows = await context.prisma.autonomousReplyRun.findMany({
      where: {
        tenantId: actor.tenantId,
        ...(conversationId ? { conversationId } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        tenantId: true,
        conversationId: true,
        messageUid: true,
        leadId: true,
        status: true,
        reason: true,
        inboundVerdict: true,
        inboundReason: true,
        sendPreflightOk: true,
        sendPreflightReason: true,
        draftVerdict: true,
        draftReason: true,
        attachmentDecision: true,
        attachmentReasons: true,
        draftBody: true,
        draftLanguage: true,
        draftChars: true,
        draftMs: true,
        totalMs: true,
        createdAt: true,
      },
    })

    return json({
      ok: true,
      runs: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
      })),
    })
  } catch (error) {
    console.warn("[autonomous-reply-runs] query failed", error)
    return json({ ok: false, error: { message: "自动回复运行记录暂时不可用，请稍后重试。" } }, 500)
  }
}

function parseLimit(value: string | null): number {
  if (value === null || value.trim() === "") return 50
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return 50
  return Math.min(200, Math.max(1, parsed))
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
