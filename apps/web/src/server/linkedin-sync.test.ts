import { describe, expect, it } from "vitest"
import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  syncLinkedInConversations,
  handleLinkedInConversationReply,
} from "./linkedin-api"
import { createLinkedInProvider } from "./linkedin-provider"

function setup() {
  const repository = createInMemoryLinkedInRepository()
  const ctx = createLinkedInServerContext({
    env: {},
    provider: createLinkedInProvider({ env: {} }),
    repository,
    now: () => "2026-08-03T09:00:00.000Z",
  })
  return { ctx, repository }
}

describe("syncLinkedInConversations", () => {
  it("imports conversations and messages as channel=linkedin", async () => {
    const { ctx } = setup()
    const summary = await syncLinkedInConversations(ctx)
    expect(summary.conversations).toBe(1)
    expect(summary.imported).toBe(2) // two fixture messages
  })

  it("is idempotent across runs", async () => {
    const { ctx } = setup()
    await syncLinkedInConversations(ctx)
    const second = await syncLinkedInConversations(ctx)
    expect(second.imported).toBe(0)
  })
})

describe("handleLinkedInConversationReply", () => {
  it("sends a reply to the conversation counterpart and records it", async () => {
    const { ctx, repository } = setup()
    await syncLinkedInConversations(ctx)
    const conversationId = (await repository.listOutreach("default"), await listConversationIds(repository))[0]!
    const request = new Request("http://localhost/api/v1/conversations/x/reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "好的，明天发您资料。" }),
    })
    const response = await handleLinkedInConversationReply(conversationId, request, ctx)
    const body = await response.json()
    expect(body.ok).toBe(true)
    expect(body.summary.sent).toBe(1)
  })

  it("returns 404 for unknown conversations", async () => {
    const { ctx } = setup()
    const request = new Request("http://localhost/reply", { method: "POST", body: JSON.stringify({ body: "hi" }), headers: { "Content-Type": "application/json" } })
    const response = await handleLinkedInConversationReply("nope", request, ctx)
    expect(response.status).toBe(404)
  })
})

async function listConversationIds(repository: ReturnType<typeof createInMemoryLinkedInRepository>): Promise<string[]> {
  // helper: sync stores conversations; expose via getConversationForReply is awkward,
  // so the in-memory repository gains a test helper `listConversationIds()`.
  return repository.listConversationIds()
}
