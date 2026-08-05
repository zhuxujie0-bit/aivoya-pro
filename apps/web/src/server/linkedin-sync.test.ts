import { describe, expect, it } from "vitest"
import {
  createInMemoryLinkedInRepository,
  createLinkedInServerContext,
  syncLinkedInConversations,
  handleLinkedInConversationReply,
} from "./linkedin-api"
import { createLinkedInProvider, type LinkedInProvider } from "./linkedin-provider"
import type { AttachmentStore } from "./attachment-storage"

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

function memoryAttachmentStore(): AttachmentStore & { saved: Array<{ fileName: string; bytes: Uint8Array }> } {
  const saved: Array<{ fileName: string; bytes: Uint8Array }> = []
  return {
    saved,
    async save(input) {
      saved.push(input)
      return { storagePath: `stored/${input.fileName}` }
    },
    async read() { return null },
    async remove() {},
  }
}

function attachmentProvider(overrides: Partial<LinkedInProvider> = {}): LinkedInProvider {
  const base = createLinkedInProvider({ env: {} })
  return {
    ...base,
    async listConversations() {
      return [{
        conversationId: "conv-media",
        counterpartName: "Morgan Chen",
        counterpartProfileUrl: "https://www.linkedin.com/in/morgan-chen",
        preview: "请看附件",
        lastMessageAt: "2026-08-03T08:00:00.000Z",
        unreadCount: 1,
      }]
    },
    async getConversationMessages() {
      return [{
        messageId: "EVT_MEDIA",
        direction: "incoming" as const,
        senderName: "Morgan Chen",
        text: "请看附件",
        sentAt: "2026-08-03T08:00:00.000Z",
        attachments: [
          { type: "file" as const, urn: "urn:li:msg_externalFile:F1", name: "quote.pdf", contentType: "application/pdf" },
          { type: "image" as const, rootUrl: "https://media.licdn.com/dms/", artifact: "800-large" },
        ],
      }]
    },
    async downloadMedia(attachment) {
      if (attachment.urn === "urn:li:msg_externalFile:F1") {
        return { bytes: new Uint8Array([1, 2, 3]), contentType: "application/pdf" }
      }
      return { bytes: new Uint8Array([4, 5]), contentType: "image/png" }
    },
    ...overrides,
  }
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

  it("downloads and stores message attachments at sync time", async () => {
    const repository = createInMemoryLinkedInRepository()
    const store = memoryAttachmentStore()
    const ctx = createLinkedInServerContext({
      env: {},
      provider: attachmentProvider(),
      repository,
      attachmentStore: store,
      now: () => "2026-08-03T09:00:00.000Z",
    })
    const summary = await syncLinkedInConversations(ctx)
    expect(summary.imported).toBe(1)
    expect(store.saved.map((item) => item.fileName)).toEqual(["quote.pdf", "linkedin-photo.png"])
    const attachments = await repository.listStoredAttachments()
    expect(attachments).toEqual([
      expect.objectContaining({ fileName: "quote.pdf", mimeType: "application/pdf", size: 3, storagePath: "stored/quote.pdf" }),
      expect.objectContaining({ fileName: "linkedin-photo.png", mimeType: "image/png", size: 2, storagePath: "stored/linkedin-photo.png" }),
    ])
  })

  it("does not duplicate attachment rows on re-sync", async () => {
    const repository = createInMemoryLinkedInRepository()
    const store = memoryAttachmentStore()
    const ctx = createLinkedInServerContext({
      env: {},
      provider: attachmentProvider(),
      repository,
      attachmentStore: store,
      now: () => "2026-08-03T09:00:00.000Z",
    })
    await syncLinkedInConversations(ctx)
    const downloads = store.saved.length
    const second = await syncLinkedInConversations(ctx)
    expect(second.imported).toBe(0)
    expect(store.saved).toHaveLength(downloads)
    expect(await repository.listStoredAttachments()).toHaveLength(2)
  })

  it("still syncs the message text when media downloads fail", async () => {
    const repository = createInMemoryLinkedInRepository()
    const store = memoryAttachmentStore()
    const ctx = createLinkedInServerContext({
      env: {},
      provider: attachmentProvider({ async downloadMedia() { return null } }),
      repository,
      attachmentStore: store,
      now: () => "2026-08-03T09:00:00.000Z",
    })
    const summary = await syncLinkedInConversations(ctx)
    expect(summary.imported).toBe(1)
    expect(await repository.listStoredAttachments()).toEqual([])
  })

  it("skips attachment downloads entirely without an attachment store", async () => {
    const repository = createInMemoryLinkedInRepository()
    let downloads = 0
    const ctx = createLinkedInServerContext({
      env: {},
      provider: attachmentProvider({
        async downloadMedia(attachment) {
          downloads += 1
          return attachmentProvider().downloadMedia(attachment)
        },
      }),
      repository,
      now: () => "2026-08-03T09:00:00.000Z",
    })
    const summary = await syncLinkedInConversations(ctx)
    expect(summary.imported).toBe(1)
    expect(downloads).toBe(0)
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
