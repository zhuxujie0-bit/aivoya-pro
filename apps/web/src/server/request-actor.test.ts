import { describe, expect, it } from "vitest"

import { createAuthenticatedActorResolver, createDevelopmentActorResolver, tenantAutomationActor } from "./request-actor"

describe("tenant automation actor", () => {
  it("creates a production-safe, tenant-scoped sales service identity", () => {
    expect(tenantAutomationActor("tenant-prod")).toEqual({
      tenantId: "tenant-prod",
      userId: "system:inbox-automation",
      role: "sales",
      permissions: ["inbox.read", "inbox.manage"],
    })
    expect(() => tenantAutomationActor(" ")).toThrow("tenantId is required")
  })
})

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

describe("authenticated request actor resolver", () => {
  it("resolves the production actor from the API session cookie", async () => {
    const resolver = createAuthenticatedActorResolver({
      apiBaseUrl: "http://127.0.0.1:3355",
      fetch: async (input, init) => {
        expect(String(input)).toBe("http://127.0.0.1:3355/api/v1/me")
        expect(new Headers(init?.headers).get("cookie")).toBe("__Host-aivoya_session=session-token")
        return new Response(JSON.stringify({
          user: {
            id: "11111111-1111-4111-8111-111111111111",
            email: "owner@example.com",
            displayName: "Owner",
            locale: "zh-CN",
          },
          tenant: {
            id: "22222222-2222-4222-8222-222222222222",
            slug: "example",
            name: "Example",
            timezone: "Asia/Shanghai",
            locale: "zh-CN",
            accountManagerName: null,
            accountManagerEmail: null,
          },
          membership: {
            id: "33333333-3333-4333-8333-333333333333",
            roles: ["tenant_admin"],
          },
          permissions: [],
          subscription: null,
          entitlements: [],
          sessionExpiresAt: "2026-09-18T00:00:00.000Z",
        }), { status: 200, headers: { "Content-Type": "application/json" } })
      },
    })

    await expect(resolver.resolve(new Request("https://aivoya.szyqai.com/api/v1/search-jobs", {
      headers: { cookie: "__Host-aivoya_session=session-token" },
    }))).resolves.toEqual({
      tenantId: "22222222-2222-4222-8222-222222222222",
      userId: "11111111-1111-4111-8111-111111111111",
      role: "admin",
      permissions: [],
    })
  })

  it("maps a reviewer without inbox.manage to a non-send-capable viewer", async () => {
    const resolver = createAuthenticatedActorResolver({
      apiBaseUrl: "http://127.0.0.1:3355",
      fetch: async () => new Response(JSON.stringify({
        user: { id: "11111111-1111-4111-8111-111111111111", email: "reviewer@example.com", displayName: "Reviewer", locale: "zh-CN" },
        tenant: { id: "22222222-2222-4222-8222-222222222222", slug: "example", name: "Example", timezone: "Asia/Shanghai", locale: "zh-CN", accountManagerName: null, accountManagerEmail: null },
        membership: { id: "33333333-3333-4333-8333-333333333333", roles: ["reviewer"] },
        permissions: ["inbox.read"], subscription: null, entitlements: [], sessionExpiresAt: "2026-09-18T00:00:00.000Z",
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    })
    await expect(resolver.resolve(new Request("https://aivoya.test", { headers: { cookie: "session=x" } }))).resolves.toMatchObject({ role: "viewer" })
  })

  it("rejects a request without a valid API session", async () => {
    const resolver = createAuthenticatedActorResolver({
      apiBaseUrl: "http://127.0.0.1:3355",
      fetch: async () => new Response(JSON.stringify({ code: "AUTH_REQUIRED" }), { status: 401 }),
    })

    await expect(resolver.resolve(new Request("https://aivoya.szyqai.com/api/v1/search-jobs")))
      .rejects.toThrow("AUTH_REQUIRED")
  })
})
