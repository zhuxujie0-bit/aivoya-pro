import { describe, expect, it, vi } from "vitest"
import type { PrismaClient } from "@prisma/client"

import { handleSettingsApiRequest } from "./settings-api"
import type { RequestActor } from "./request-actor"

// The automation settings back the admin-only 合规与安全 section; members must
// not read or toggle them even when they hold business-function grants.

const TENANT = "00000000-0000-4000-8000-000000000001"

function fakePrisma(): PrismaClient {
  return {
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $executeRaw: vi.fn(async () => 0),
        $queryRaw: vi.fn(async () => []),
      })),
  } as unknown as PrismaClient
}

const adminActor: RequestActor = { tenantId: TENANT, userId: "user-admin", role: "admin" }
const memberActor: RequestActor = { tenantId: TENANT, userId: "user-li", role: "sales" }

describe("settings automation admin guard", () => {
  it("rejects non-admin GET and PUT with 403 without touching storage", async () => {
    const prisma = fakePrisma()
    for (const init of [undefined, { method: "PUT", body: JSON.stringify({ inboxAutonomousReply: true }) }] as const) {
      const response = await handleSettingsApiRequest(
        new Request("http://localhost/api/v1/settings/automation", init),
        { actor: memberActor, prisma },
      )
      expect(response.status).toBe(403)
    }
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("lets admins read the flag (unset → false)", async () => {
    const response = await handleSettingsApiRequest(
      new Request("http://localhost/api/v1/settings/automation"),
      { actor: adminActor, prisma: fakePrisma() },
    )
    expect(response.status).toBe(200)
    const body = await response.json() as { ok: boolean; inboxAutonomousReply: boolean }
    expect(body.ok).toBe(true)
    expect(body.inboxAutonomousReply).toBe(false)
  })
})
