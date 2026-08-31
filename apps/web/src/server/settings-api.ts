import type { PrismaClient } from "@prisma/client"

import type { RequestActor } from "./request-actor"
import {
  INBOX_AUTONOMOUS_REPLY_FLAG,
  getFeatureFlag,
  setFeatureFlag,
} from "./tenant-feature-flag-repository"

/**
 * Tenant automation settings — currently the 主动回复·自动跟进 (autonomous inbound
 * reply) switch, persisted per-tenant in `tenant_feature_flags` so it is toggled
 * from 系统设置 rather than hardcoded in env. The inbound email runtime reads the
 * same flag (see resolveAutonomousReplyEnabled) when deciding whether to auto-reply.
 */

const AUTOMATION_PATH = "/api/v1/settings/automation"

export function isSettingsApiPath(pathname: string): boolean {
  return pathname === AUTOMATION_PATH
}

export interface SettingsServerContext {
  actor: RequestActor
  prisma: PrismaClient
}

export async function handleSettingsApiRequest(
  request: Request,
  context: SettingsServerContext,
): Promise<Response> {
  const url = new URL(request.url)
  if (url.pathname !== AUTOMATION_PATH) return notFound(`No settings route matches ${url.pathname}.`)

  if (request.method === "OPTIONS") return jsonResponse({}, 204)

  const { actor, prisma } = context

  // Tenant automation settings are admin-only (合规与安全 section of 系统设置).
  if (actor.role !== "admin") {
    return errorResponse("forbidden", "仅管理员可访问自动化设置。", false, 403)
  }

  if (request.method === "GET") {
    const stored = await getFeatureFlag(actor.tenantId, INBOX_AUTONOMOUS_REPLY_FLAG, prisma)
    return jsonResponse({ ok: true, inboxAutonomousReply: stored ?? false })
  }

  if (request.method === "PUT" || request.method === "POST") {
    const body = recordValue(await readJsonBody(request))
    const value = body.inboxAutonomousReply
    if (typeof value !== "boolean") {
      return validationFailed("inboxAutonomousReply must be a boolean.")
    }
    await setFeatureFlag(actor.tenantId, INBOX_AUTONOMOUS_REPLY_FLAG, value, prisma)
    return jsonResponse({ ok: true, inboxAutonomousReply: value })
  }

  return methodNotAllowed(["GET", "PUT"])
}

// --- local helpers (mirroring campaign-api response conventions) ---

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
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
      "Access-Control-Allow-Methods": "GET,PUT,POST,OPTIONS",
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
