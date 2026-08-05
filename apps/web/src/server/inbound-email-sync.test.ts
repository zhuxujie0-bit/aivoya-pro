import { describe, expect, it, vi } from "vitest"

import { encryptEmailSecret, type ChannelAccountRecord } from "./email-service"
import type { RawInboundEmail } from "./inbound-email-message"
import type { EmailSyncStateRecord } from "./inbound-email-prisma-repository"
import {
  syncInboundEmail,
  type ImapFetchRequest,
  type ImapTransport,
  type SyncInboundEmailRepository,
} from "./inbound-email-sync"

describe("inbound email synchronization", () => {
  it("bootstraps seven days, imports messages, drafts them, and closes the session", async () => {
    const repository = fakeRepository()
    const fetchRequests: ImapFetchRequest[] = []
    const close = vi.fn(async () => undefined)
    const transport = fakeTransport({
      uidValidity: "9001",
      messages: [rawEmail("42")],
      fetchRequests,
      close,
    })
    const ai = vi.fn(async () => ({
      intent: "要资料" as const,
      confidence: 0.91,
      language: "English",
      aiNote: "Catalog requested.",
      paragraphs: ["I can share the catalog."],
    }))

    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport,
      credentialKey: "test-key",
      ai,
      now: () => new Date("2026-07-29T09:00:00.000Z"),
      aiEnv: {},
    })

    expect(fetchRequests).toEqual([{ since: new Date("2026-07-22T09:00:00.000Z"), uids: [] }])
    expect(summary).toEqual({ accountId: "account-1", imported: 1, duplicates: 0, failed: 0, drafted: 1 })
    expect(repository.savedStates.at(-1)).toMatchObject({
      uidValidity: "9001",
      highestUid: "42",
      retryUids: [],
      lastError: null,
    })
    expect(repository.savedDrafts).toHaveLength(1)
    expect(close).toHaveBeenCalledOnce()
  })

  it("fetches retry UIDs plus newer UIDs and keeps failed imports retryable", async () => {
    const repository = fakeRepository({
      state: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "9001",
        highestUid: "6",
        retryUids: ["5"],
        lastSuccessAt: null,
        lastError: null,
      },
      failUids: new Set(["7"]),
    })
    const fetchRequests: ImapFetchRequest[] = []
    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({
        uidValidity: "9001",
        messages: [rawEmail("5"), rawEmail("7"), rawEmail("8")],
        fetchRequests,
      }),
      credentialKey: "test-key",
      ai: async () => null,
      now: () => new Date("2026-07-29T09:00:00.000Z"),
      aiEnv: {},
    })

    expect(fetchRequests).toEqual([{ uids: ["5"], greaterThanUid: "6" }])
    expect(summary).toMatchObject({ imported: 2, failed: 1, drafted: 0 })
    expect(repository.savedStates.at(-1)).toMatchObject({ highestUid: "8", retryUids: ["7"] })
  })

  it("suppresses duplicates without invoking AI and clears successful retries", async () => {
    const repository = fakeRepository({
      state: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "9001",
        highestUid: "42",
        retryUids: ["41"],
        lastSuccessAt: null,
        lastError: null,
      },
      duplicateUids: new Set(["42"]),
    })
    const ai = vi.fn(async () => null)
    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({ uidValidity: "9001", messages: [rawEmail("41"), rawEmail("42")] }),
      credentialKey: "test-key",
      ai,
      now: () => new Date("2026-07-29T09:00:00.000Z"),
      aiEnv: {},
    })

    expect(summary).toMatchObject({ imported: 1, duplicates: 1, failed: 0, drafted: 0 })
    expect(repository.savedStates.at(-1)?.retryUids).toEqual([])
    expect(ai).toHaveBeenCalledOnce()
  })

  it("resets progress and bootstraps when UIDVALIDITY changes", async () => {
    const repository = fakeRepository({
      state: {
        tenantId: "default",
        channelAccountId: "account-1",
        mailboxName: "INBOX",
        uidValidity: "old",
        highestUid: "500",
        retryUids: ["499"],
        lastSuccessAt: null,
        lastError: null,
      },
    })
    const fetchRequests: ImapFetchRequest[] = []
    await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({ uidValidity: "new", messages: [], fetchRequests }),
      credentialKey: "test-key",
      ai: async () => null,
      now: () => new Date("2026-07-29T09:00:00.000Z"),
      aiEnv: {},
    })

    expect(fetchRequests).toEqual([{ since: new Date("2026-07-22T09:00:00.000Z"), uids: [] }])
    expect(repository.savedStates.at(-1)).toMatchObject({ uidValidity: "new", highestUid: "0", retryUids: [] })
  })
})

function fakeRepository(options: {
  state?: EmailSyncStateRecord
  failUids?: Set<string>
  duplicateUids?: Set<string>
} = {}): SyncInboundEmailRepository & {
  savedStates: Array<Parameters<SyncInboundEmailRepository["saveSyncState"]>[0]>
  savedDrafts: Array<Parameters<SyncInboundEmailRepository["saveAiDraft"]>[0]>
} {
  const savedStates: Array<Parameters<SyncInboundEmailRepository["saveSyncState"]>[0]> = []
  const savedDrafts: Array<Parameters<SyncInboundEmailRepository["saveAiDraft"]>[0]> = []
  return {
    savedStates,
    savedDrafts,
    async listSyncableAccounts() { return [] },
    async listLiveConversations() { return [] },
    async getConversationChannel() { return "email" },
    async getSyncState() { return options.state ?? null },
    async saveSyncState(state) { savedStates.push(state) },
    async hasMailboxMessage(identity) { return options.duplicateUids?.has(identity.uid) ?? false },
    async findConversationForInbound() { return null },
    async persistInboundMessage(input) {
      if (options.failUids?.has(input.message.uid)) throw new Error("raw provider secret should not be persisted")
      return { conversationId: `conversation-${input.message.uid}`, inserted: true }
    },
    async loadConversationMessages() { return [] },
    async loadEvidenceForSender() { return { evidence: [] } },
    async saveAiDraft(input) { savedDrafts.push(input) },
  }
}

function fakeTransport(input: {
  uidValidity: string
  messages: RawInboundEmail[]
  fetchRequests?: ImapFetchRequest[]
  close?: () => Promise<void>
}): ImapTransport {
  return {
    async connect(_account, secret) {
      expect(secret).toBe("mailbox-secret")
      return {
        uidValidity: input.uidValidity,
        async *fetch(request) {
          input.fetchRequests?.push(request)
          yield* input.messages
        },
        close: input.close ?? (async () => undefined),
      }
    },
  }
}

function account(): ChannelAccountRecord {
  const now = new Date("2026-07-29T09:00:00.000Z")
  return {
    id: "account-1",
    tenantId: "default",
    provider: "alibaba-mail",
    email: "winston@szyqai.com",
    displayName: "Winston",
    status: "connected",
    authMode: "smtp",
    smtpHost: "smtp.qiye.aliyun.com",
    smtpPort: 465,
    imapHost: "imap.qiye.aliyun.com",
    imapPort: 993,
    security: "ssl",
    username: "winston@szyqai.com",
    encryptedSecret: encryptEmailSecret("mailbox-secret", "test-key"),
    dailyLimit: 40,
    minDelayMinutes: 6,
    replySyncEnabled: true,
    sentToday: 0,
    sentTodayDate: "",
    lastSentAt: null,
    timezone: "Asia/Shanghai",
    lastError: null,
    lastTestAt: now,
    createdAt: now,
    updatedAt: now,
  }
}

function rawEmail(uid: string): RawInboundEmail {
  return {
    uid,
    uidValidity: "9001",
    mailboxName: "INBOX",
    internalDate: new Date("2026-07-29T01:00:00.000Z"),
    source: new TextEncoder().encode([
      "From: Postmaster <postmaster@szyqai.com>",
      "To: Winston <winston@szyqai.com>",
      `Subject: Message ${uid}`,
      `Message-ID: <message-${uid}@szyqai.com>`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      `Body ${uid}`,
    ].join("\r\n")),
  }
}
