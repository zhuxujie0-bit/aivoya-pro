import { randomUUID } from "node:crypto"

import { prisma } from "./db"
import {
  handleWhatsAppApiRequest,
  type WhatsAppApiRepository,
} from "./whatsapp-api"
import { createPrismaWhatsAppRepository } from "./whatsapp-prisma-repository"
import {
  createDevelopmentActorResolver,
  type ActorResolver,
  type DevelopmentActorEnv,
} from "./request-actor"
import type { WhatsAppEventRecord, WhatsAppEventType } from "./whatsapp-types"

export interface WhatsAppRuntimeOptions {
  env?: DevelopmentActorEnv
  actorResolver?: ActorResolver
  repository?: WhatsAppApiRepository
  now?: () => Date
  randomUUID?: () => string
  connectionCodeTtlMs?: number
  workerHeartbeatStaleAfterMs?: number
  findLatestConnectionEvent?: (accountId: string) => Promise<WhatsAppEventRecord | null>
}

export interface WhatsAppRuntime {
  handle(request: Request): Promise<Response>
}

const WHATSAPP_API_PREFIX = "/api/v1/whatsapp"

export function isWhatsAppApiPath(pathname: string): boolean {
  return pathname === WHATSAPP_API_PREFIX || pathname.startsWith(`${WHATSAPP_API_PREFIX}/`)
}

export function createWhatsAppRuntime(options: WhatsAppRuntimeOptions = {}): WhatsAppRuntime {
  const actorResolver = options.actorResolver ?? createDevelopmentActorResolver(options.env ?? {})
  const repository = options.repository ?? createPrismaWhatsAppRepository()
  const now = options.now ?? (() => new Date())
  const findLatestConnectionEvent = options.findLatestConnectionEvent
    ?? findLatestPrismaConnectionEvent

  return {
    async handle(request) {
      try {
        const actor = await actorResolver.resolve(request)
        return handleWhatsAppApiRequest(request, {
          actor,
          repository,
          now,
          randomUUID: options.randomUUID ?? randomUUID,
          connectionCodeTtlMs: options.connectionCodeTtlMs ?? 120_000,
          workerHeartbeatStaleAfterMs: options.workerHeartbeatStaleAfterMs,
          findLatestConnectionEvent,
        })
      } catch {
        return new Response(JSON.stringify({
          ok: false,
          error: {
            code: "unavailable",
            message: "WhatsApp 服务暂时不可用，请稍后重试。",
          },
        }), {
          status: 500,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        })
      }
    },
  }
}

async function findLatestPrismaConnectionEvent(accountId: string): Promise<WhatsAppEventRecord | null> {
  const row = await prisma.whatsAppEvent.findFirst({
    where: {
      accountId,
      type: { in: ["qr", "pairing-code"] },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })
  if (!row) return null
  return {
    ...row,
    type: row.type as WhatsAppEventType,
    status: row.status as WhatsAppEventRecord["status"],
    payload: objectPayload(row.payload),
  }
}

function objectPayload(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}
