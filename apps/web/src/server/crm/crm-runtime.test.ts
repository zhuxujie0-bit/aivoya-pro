import { describe, expect, it, vi } from "vitest"

import { createCrmRuntime, isCrmRuntimePath } from "./crm-runtime"
import type { CrmActionRepository } from "./crm-api"

describe("CRM-lite runtime", () => {
  it("keeps tenant explicit while routing CRM requests", async () => {
    const listWorkspaceMembers = vi.fn(async () => [])
    const repository = {
      listWorkspaceMembers,
    } as unknown as CrmActionRepository
    const runtime = createCrmRuntime({ repository, tenantId: "tenant-runtime" })

    const response = await runtime.handle(new Request("https://aivoya.test/api/v1/workspace-members"))

    expect(response.status).toBe(200)
    expect(listWorkspaceMembers).toHaveBeenCalledWith("tenant-runtime")
    expect(isCrmRuntimePath("/api/v1/leads/lead-1/customer-360")).toBe(true)
    expect(isCrmRuntimePath("/api/v1/leads")).toBe(false)
  })

  it("rejects unauthenticated requests instead of falling back to a default tenant", async () => {
    // Regression: the resolver failure used to be swallowed, leaving actorRole
    // undefined so the admin gates short-circuited. An anonymous request reached
    // the member roster and lead-ownership reassignment against tenant "default".
    const listWorkspaceMembers = vi.fn(async () => [])
    const assignOwner = vi.fn()
    const repository = { listWorkspaceMembers, assignOwner } as unknown as CrmActionRepository
    const runtime = createCrmRuntime({
      repository,
      actorResolver: { async resolve() { throw new Error("AUTH_REQUIRED") } },
    })

    const read = await runtime.handle(new Request("https://aivoya.test/api/v1/workspace-members"))
    expect(read.status).toBe(401)
    expect(await read.json()).toMatchObject({ ok: false, error: { code: "unauthorized" } })
    expect(listWorkspaceMembers).not.toHaveBeenCalled()

    const write = await runtime.handle(
      new Request("https://aivoya.test/api/v1/leads/lead-1/owner", {
        method: "PUT",
        headers: { "Idempotency-Key": "key-1", "Content-Type": "application/json" },
        body: JSON.stringify({ ownerMemberId: "member-1" }),
      }),
    )
    expect(write.status).toBe(401)
    expect(assignOwner).not.toHaveBeenCalled()
  })
})
