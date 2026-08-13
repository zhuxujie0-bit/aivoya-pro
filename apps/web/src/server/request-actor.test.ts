import { describe, expect, it } from "vitest"

import { createDevelopmentActorResolver } from "./request-actor"

describe("development request actor resolver", () => {
  it("resolves the explicitly configured non-production actor", async () => {
    const resolver = createDevelopmentActorResolver({
      NODE_ENV: "development",
      DEVELOPMENT_TENANT_ID: "tenant-a",
      DEVELOPMENT_USER_ID: "sales-a",
      DEVELOPMENT_USER_ROLE: "sales",
    })

    await expect(resolver.resolve(new Request("http://aivoya.test/api/v1/conversations"))).resolves.toEqual({
      tenantId: "tenant-a",
      userId: "sales-a",
      role: "sales",
    })
  })

  it("fails closed when production has no authenticated actor resolver", () => {
    expect(() => createDevelopmentActorResolver({
      NODE_ENV: "production",
      DEVELOPMENT_TENANT_ID: "tenant-a",
      DEVELOPMENT_USER_ID: "sales-a",
      DEVELOPMENT_USER_ROLE: "sales",
    })).toThrow("Production requires an authenticated actor resolver")
  })

  it("requires an explicit development identity", () => {
    expect(() => createDevelopmentActorResolver({ NODE_ENV: "development" }))
      .toThrow("DEVELOPMENT_TENANT_ID must be configured")
  })
})
