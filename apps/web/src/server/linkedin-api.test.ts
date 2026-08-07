import { describe, expect, it } from "vitest"
import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  handleLinkedInApiRequest,
} from "./linkedin-api"
import { createLinkedInProvider } from "./linkedin-provider"

function context(overrides: Record<string, unknown> = {}) {
  const repository = createInMemoryLinkedInRepository()
  return {
    repository,
    ctx: createLinkedInServerContext({
      env: { EMAIL_CREDENTIAL_KEY: "test-key", ...(overrides.env as Record<string, string> | undefined) },
      provider: (overrides.provider as ReturnType<typeof createLinkedInProvider>) ?? createLinkedInProvider({ env: {} }),
      repository,
      now: () => "2026-08-03T00:00:00.000Z",
      ...("searchLeadsRepository" in overrides ? { searchLeadsRepository: overrides.searchLeadsRepository as never } : {}),
    }),
  }
}

function post(path: string, body: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("account routes", () => {
  it("reports not_configured before any account is saved", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(new Request("http://localhost/api/v1/linkedin/status"), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.status.health).toBe("not_configured")
    expect(body.status.configured).toBe(false)
  })

  it("saves an account with an encrypted secret and reports connected", async () => {
    const { ctx, repository } = context()
    const save = await handleLinkedInApiRequest(post("/api/v1/linkedin/account", { email: "me@example.com", password: "pw" }), ctx)
    expect(save.status).toBe(201)
    const account = await repository.getAccount("default")
    expect(account?.provider).toBe("linkedin")
    expect(account?.email).toBe("me@example.com")
    expect(account?.encryptedSecret).not.toContain("pw")
    const status = await handleLinkedInApiRequest(new Request("http://localhost/api/v1/linkedin/status"), ctx)
    const body = await status.json()
    expect(body.status.health).toBe("connected")
    expect(body.status.email).toBe("me@example.com")
    expect(body.status.dailyLimit).toBe(40)
  })

  it("test connection surfaces provider challenge as 409", async () => {
    const failing = createLinkedInProvider({ env: {} })
    failing.connect = async () => {
      const { LinkedInProviderError } = await import("./linkedin-provider")
      throw new LinkedInProviderError({ category: "challenge_required", message: "challenge" })
    }
    const { ctx } = context({ provider: failing })
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/account/test", { email: "a@b.com", password: "x" }), ctx)
    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body.error.category).toBe("challenge_required")
  })
})

describe("enrich + search routes", () => {
  it("enriches a stored contact by linkedin url", async () => {
    const { ctx, repository } = context()
    await repository.seedContact({
      id: "contact-1",
      companyId: "company-1",
      fullName: "M Chen",
      linkedinUrl: "https://www.linkedin.com/in/morgan-chen",
      verificationStatus: "unknown",
      sourceIds: [],
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
    })
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/enrich-contact", { linkedinUrl: "https://www.linkedin.com/in/morgan-chen" }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.profile.fullName).toBe("Morgan Chen")
    expect(body.contact.title).toBe("Procurement Manager")
    expect(body.contact.fullName).toBe("Morgan Chen")
  })

  it("returns profile with null contact when the url is unknown", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/enrich-contact", { linkedinUrl: "https://www.linkedin.com/in/stranger" }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.contact).toBeNull()
  })

  it("searches people", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/search", { keywords: "buyer auto parts", limit: 2 }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.results.length).toBeGreaterThan(0)
    expect(body.results[0].profileUrl).toContain("linkedin.com/in/")
  })

  it("validates search input", async () => {
    const { ctx } = context()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/search", { keywords: "", limit: 5 }), ctx)
    expect(response.status).toBe(400)
  })
})

describe("outreach approval flow", () => {
  async function savedAccountContext() {
    const { ctx, repository } = context()
    await handleLinkedInApiRequest(post("/api/v1/linkedin/account", { email: "me@example.com", password: "pw", dailyLimit: 2 }), ctx)
    return { ctx, repository }
  }

  it("creates a pending-approval outreach item", async () => {
    const { ctx } = await savedAccountContext()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen",
      profileRef: "https://www.linkedin.com/in/morgan-chen",
      kind: "invite",
      text: "您好，方便连接吗？",
    }), ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.outreach.status).toBe("pending-approval")
    expect(body.outreach.kind).toBe("invite")
  })

  it("rejects invite text over 300 characters", async () => {
    const { ctx } = await savedAccountContext()
    const response = await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "M", profileRef: "https://www.linkedin.com/in/m", kind: "invite", text: "x".repeat(301),
    }), ctx)
    expect(response.status).toBe(400)
  })

  it("approve sends via provider and flips status to sent", async () => {
    const { ctx, repository } = await savedAccountContext()
    const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen", profileRef: "https://www.linkedin.com/in/morgan-chen", kind: "message", text: "您好",
    }), ctx)).json()
    const approve = await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/approve`, {}), ctx)
    const body = await approve.json()
    expect(body.ok).toBe(true)
    const item = await repository.getOutreach("default", created.outreach.id)
    expect(item?.status).toBe("sent")
    expect(item?.sentAt).toBeTruthy()
    const account = await repository.getAccount("default")
    expect(account?.sentToday).toBe(1)
  })

  it("approve returns 429 when the daily cap is reached and nothing sends", async () => {
    const { ctx } = await savedAccountContext() // dailyLimit: 2
    for (let i = 0; i < 2; i += 1) {
      const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
        contactName: `Person ${i}`, profileRef: `https://www.linkedin.com/in/p${i}`, kind: "message", text: "hi",
      }), ctx)).json()
      await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/approve`, {}), ctx)
    }
    const third = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Person 3", profileRef: "https://www.linkedin.com/in/p3", kind: "message", text: "hi",
    }), ctx)).json()
    const approve = await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${third.outreach.id}/approve`, {}), ctx)
    expect(approve.status).toBe(429)
    const body = await approve.json()
    expect(body.error.message).toContain("明日")
  })

  it("reject marks the item rejected", async () => {
    const { ctx, repository } = await savedAccountContext()
    const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen", profileRef: "https://www.linkedin.com/in/morgan-chen", kind: "invite", text: "hi",
    }), ctx)).json()
    await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/reject`, {}), ctx)
    expect((await repository.getOutreach("default", created.outreach.id))?.status).toBe("rejected")
  })

  it("reject returns 409 when the item was already processed", async () => {
    const { ctx } = await savedAccountContext()
    const created = await (await handleLinkedInApiRequest(post("/api/v1/linkedin/outreach", {
      contactName: "Morgan Chen", profileRef: "https://www.linkedin.com/in/morgan-chen", kind: "invite", text: "hi",
    }), ctx)).json()
    const first = await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/reject`, {}), ctx)
    expect(first.status).toBe(200)
    const second = await handleLinkedInApiRequest(post(`/api/v1/linkedin/outreach/${created.outreach.id}/reject`, {}), ctx)
    expect(second.status).toBe(409)
    const body = await second.json()
    expect(body.error.message).toBe("该审批项已处理。")
  })
})
