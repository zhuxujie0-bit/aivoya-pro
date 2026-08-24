import { randomUUID } from "node:crypto"

import type { Prisma, PrismaClient } from "@prisma/client"

import { decodeEmailOpenToken } from "./email-api"

const TRACKING_API_PREFIX = "/api/v1/track/"

// A 1x1 fully transparent GIF. Always returned (even on decode failure) so email
// clients never render a broken image.
const TRANSPARENT_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
)

export interface TrackingServerContext {
  prisma: Pick<PrismaClient, "interactionEvent" | "normalizedOutcomeEvent">
  now?: () => Date
}

export function isTrackingApiPath(pathname: string): boolean {
  return pathname.startsWith(TRACKING_API_PREFIX)
}

export async function handleTrackingApiRequest(
  request: Request,
  context: TrackingServerContext,
): Promise<Response> {
  const pathname = new URL(request.url).pathname
  const openMatch = pathname.match(/^\/api\/v1\/track\/open\/([^/]+)$/)
  if (openMatch && (request.method === "GET" || request.method === "HEAD")) {
    // Never let tracking failures surface as broken images: swallow and pixel.
    try {
      await recordOpen(decodeURIComponent(openMatch[1]!), context)
    } catch {
      // Intentionally ignored — tracking is best-effort.
    }
  }
  return gifResponse()
}

async function recordOpen(token: string, context: TrackingServerContext): Promise<void> {
  const payload = decodeEmailOpenToken(token)
  if (!payload) return
  const now = (context.now ?? (() => new Date()))()
  const providerEventId = `open:${token}`

  await context.prisma.interactionEvent.create({
    data: {
      tenantId: payload.t,
      leadId: payload.l,
      channel: "email",
      type: "opened",
      meta: { campaignId: payload.c, providerMessageId: payload.m } as Prisma.InputJsonValue,
      createdAt: now,
    },
  })

  try {
    await context.prisma.normalizedOutcomeEvent.create({
      data: {
        id: randomUUID(),
        tenantId: payload.t,
        leadId: payload.l,
        campaignId: payload.c,
        channel: "email",
        outcomeType: "opened",
        providerEventId,
        confidence: 1,
        observedAt: now,
        rawEventPayload: { token, providerMessageId: payload.m } as Prisma.InputJsonValue,
        evidenceRefs: [] as unknown as Prisma.InputJsonValue,
        createdAt: now,
      },
    })
  } catch (error) {
    // Repeated opens dedup on the @@unique([tenantId, providerEventId]); ignore
    // the unique-violation replay and rethrow anything unexpected.
    if (!isUniqueConflict(error)) throw error
  }
}

function isUniqueConflict(error: unknown): boolean {
  return Boolean(
    error
      && typeof error === "object"
      && "code" in error
      && (error as { code?: unknown }).code === "P2002",
  )
}

function gifResponse(): Response {
  return new Response(TRANSPARENT_GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(TRANSPARENT_GIF.byteLength),
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      Expires: "0",
    },
  })
}
