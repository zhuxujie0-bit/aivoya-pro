import { describe, expect, it, vi } from "vitest"

import { createWebsiteBackfillRuntime } from "./website-backfill-runtime"

describe("website social-link reads", () => {
  it("restricts the domain lookup to the authenticated tenant", async () => {
    let tenantId = "tenant-a"
    const findFirst = vi.fn(async ({ where }: { where: { tenantId: string; domain: string } }) => (
      where.tenantId === "tenant-a"
        ? {
            socialLinks: { linkedin: "https://linkedin.com/company/tenant-a" },
            socialEnrichmentStatus: "found",
            socialEnrichmentCheckedAt: new Date("2026-09-05T00:00:00.000Z"),
            socialEnrichmentRetryAt: new Date("2026-10-05T00:00:00.000Z"),
          }
        : null
    ))
    const runtime = createWebsiteBackfillRuntime({
      prisma: { company: { findFirst } } as never,
      actorResolver: { resolve: vi.fn(async () => ({ tenantId, userId: "user", role: "sales" as const })) },
    })

    const first = await runtime.handle(new Request("https://aivoya.test/api/v1/companies/social-links?domain=example.com&tenantId=tenant-b"))
    expect(await first.json()).toMatchObject({
      socialLinks: { linkedin: "https://linkedin.com/company/tenant-a" },
      status: "found",
    })
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: "tenant-a", domain: "example.com" },
    }))

    tenantId = "tenant-b"
    const second = await runtime.handle(new Request("https://aivoya.test/api/v1/companies/social-links?domain=example.com"))
    expect(await second.json()).toMatchObject({ socialLinks: {}, status: "never_checked" })
    expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { tenantId: "tenant-b", domain: "example.com" },
    }))
  })
})
