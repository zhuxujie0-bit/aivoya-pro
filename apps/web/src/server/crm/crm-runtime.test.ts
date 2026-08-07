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
})
