import type { LiveConversationRecord } from "./inbound-email-prisma-repository"
import type { GenerateConversationDraftResult } from "./inbound-email-draft"
import type { EmailSyncSummary } from "./inbound-email-sync"

export interface InboundEmailSyncStatus {
  running: boolean
  lastRunAt: string | null
  summaries: EmailSyncSummary[]
}

export interface InboundEmailApiContext {
  tenantId: string
  syncNow(): Promise<EmailSyncSummary[]>
  getStatus(): InboundEmailSyncStatus
  listConversations(tenantId: string): Promise<LiveConversationRecord[]>
  generateDraft(conversationId: string): Promise<GenerateConversationDraftResult>
}

const INBOUND_PATHS = new Set([
  "/api/v1/email-sync",
  "/api/v1/email-sync/status",
  "/api/v1/conversations",
])

export function isInboundEmailApiPath(pathname: string): boolean {
  return INBOUND_PATHS.has(pathname) || draftConversationId(pathname) !== null
}

export async function handleInboundEmailApiRequest(
  request: Request,
  context: InboundEmailApiContext,
): Promise<Response> {
  const pathname = new URL(request.url).pathname
  try {
    if (pathname === "/api/v1/email-sync" && request.method === "POST") {
      return json({ ok: true, summaries: await context.syncNow() })
    }
    if (pathname === "/api/v1/email-sync/status" && request.method === "GET") {
      return json({ ok: true, status: context.getStatus() })
    }
    if (pathname === "/api/v1/conversations" && request.method === "GET") {
      return json({ ok: true, conversations: await context.listConversations(context.tenantId) })
    }
    const conversationId = draftConversationId(pathname)
    if (conversationId && request.method === "POST") {
      const result = await context.generateDraft(conversationId)
      if (result.status === "generated") return json({ ok: true, draft: result.draft })
      if (result.status === "not-found") {
        return json({ ok: false, error: { message: "未找到该邮件会话。" } }, 404)
      }
      if (result.status === "no-incoming") {
        return json({ ok: false, error: { message: "收到客户来信后才能生成建议回复。" } }, 409)
      }
      return json({ ok: false, error: { message: "AI 建议回复暂时生成失败，请稍后重试。" } }, 503)
    }
    return json({ ok: false, error: { message: "邮件接口不存在。" } }, 404)
  } catch {
    return json({ ok: false, error: { message: "邮件同步暂时不可用，请稍后重试。" } }, 503)
  }
}

function draftConversationId(pathname: string): string | null {
  const match = /^\/api\/v1\/conversations\/([^/]+)\/draft$/.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  })
}
