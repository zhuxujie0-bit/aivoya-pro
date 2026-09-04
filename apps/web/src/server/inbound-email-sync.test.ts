import { describe, expect, it, vi } from "vitest"

import type { SalesEmailProcessingResult } from "./email/sales-email-processing"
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
  it("bootstraps seven days, counts an accepted message, and closes the session", async () => {
    const repository = fakeRepository()
    const fetchRequests: ImapFetchRequest[] = []
    const close = vi.fn(async () => undefined)
    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({
        uidValidity: "9001",
        messages: [rawEmail("42")],
        fetchRequests,
        close,
      }),
      credentialKey: "test-key",
      processEmail: async () => accepted("42"),
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(fetchRequests).toEqual([{ uids: [], greaterThanUid: "0" }])
    expect(summary).toEqual({
      accountId: "account-1",
      accepted: 1,
      uncertain: 0,
      excluded: 0,
      duplicate: 0,
      failed: 0,
    })
    expect(repository.savedStates.at(-1)).toMatchObject({
      uidValidity: "9001",
      highestUid: "42",
      retryUids: [],
      lastError: null,
    })
    expect(close).toHaveBeenCalledOnce()
  })

  it("counts every route and keeps failed processing retryable", async () => {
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
        updatedAt: new Date("2026-07-29T08:00:00.000Z"),
      },
    })
    const fetchRequests: ImapFetchRequest[] = []
    const results = new Map<string, SalesEmailProcessingResult | Error>([
      ["5", {
        status: "uncertain",
        category: "uncertain",
        decisionId: "decision-5",
        conversationId: "conversation-5",
      }],
      ["7", new Error("processing failed")],
      ["8", {
        status: "excluded",
        category: "marketing_newsletter",
        decisionId: "decision-8",
      }],
      ["9", { status: "duplicate" }],
      ["10", accepted("10")],
    ])

    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({
        uidValidity: "9001",
        messages: ["5", "7", "8", "9", "10"].map(rawEmail),
        fetchRequests,
      }),
      credentialKey: "test-key",
      processEmail: async ({ message }) => {
        const result = results.get(message.uid)
        if (result instanceof Error) throw result
        if (!result) throw new Error("missing fixture")
        return result
      },
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(fetchRequests).toEqual([{ uids: ["5"], greaterThanUid: "6" }])
    expect(summary).toEqual({
      accountId: "account-1",
      accepted: 1,
      uncertain: 1,
      excluded: 1,
      duplicate: 1,
      failed: 1,
    })
    expect(repository.savedStates.at(-1)).toMatchObject({
      highestUid: "10",
      retryUids: ["7"],
      lastError: "Inbound message processing failed",
    })
  })

  it("clears successful retries after the processor reports a duplicate", async () => {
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
        updatedAt: new Date("2026-07-29T08:00:00.000Z"),
      },
    })
    let processCalls = 0
    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({
        uidValidity: "9001",
        messages: [rawEmail("41")],
      }),
      credentialKey: "test-key",
      processEmail: async () => {
        processCalls += 1
        return { status: "duplicate" }
      },
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(summary).toMatchObject({ duplicate: 1, failed: 0 })
    expect(repository.savedStates.at(-1)?.retryUids).toEqual([])
    expect(processCalls).toBe(1)
  })

  it("terminalizes a requested retry UID that the mailbox no longer returns", async () => {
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
        updatedAt: new Date("2026-07-29T08:00:00.000Z"),
      },
    })

    await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({ uidValidity: "9001", messages: [] }),
      credentialKey: "test-key",
      processEmail: async () => { throw new Error("missing UID must not be processed") },
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(repository.unrecoverableBatches).toEqual([["41"]])
    expect(repository.savedStates.at(-1)?.retryUids).toEqual([])
  })

  it("passes parsed mail to the classify-first processor before any sync success is recorded", async () => {
    const repository = fakeRepository()
    const events: string[] = []
    const originalCommit = repository.commitSyncProgress
    repository.commitSyncProgress = async (state) => {
      events.push("sync-state")
      return originalCommit(state)
    }

    await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({
        uidValidity: "9001",
        messages: [rawEmail("43")],
      }),
      credentialKey: "test-key",
      processEmail: async ({ tenantId, channelAccountId, message }) => {
        events.push("process")
        expect({ tenantId, channelAccountId, uid: message.uid }).toEqual({
          tenantId: "default",
          channelAccountId: "account-1",
          uid: "43",
        })
        return {
          status: "uncertain",
          category: "uncertain",
          decisionId: "decision-43",
          conversationId: "conversation-43",
        }
      },
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(events).toEqual(["process", "sync-state"])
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
        updatedAt: new Date("2026-07-29T08:00:00.000Z"),
      },
    })
    const fetchRequests: ImapFetchRequest[] = []
    await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: fakeTransport({
        uidValidity: "new",
        messages: [],
        fetchRequests,
      }),
      credentialKey: "test-key",
      processEmail: async () => {
        throw new Error("empty mailbox must not invoke processing")
      },
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(fetchRequests).toEqual([{ uids: [], greaterThanUid: "0" }])
    expect(repository.savedStates.at(-1)).toMatchObject({
      uidValidity: "new",
      highestUid: "0",
      retryUids: [],
    })
    expect(repository.unrecoverableBatches).toEqual([["499"]])
  })

  it("reports a stale checkpoint and leaves fetched retries queued", async () => {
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
        updatedAt: new Date("2026-07-29T08:00:00.000Z"),
      },
    })
    repository.commitSyncProgress = async () => ({ status: "stale" })
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)

    try {
      const summary = await syncInboundEmail({
        tenantId: "default",
        account: account(),
        repository,
        transport: fakeTransport({
          uidValidity: "9001",
          messages: [rawEmail("41")],
        }),
        credentialKey: "test-key",
        processEmail: async () => ({ status: "duplicate" }),
        now: () => new Date("2026-07-29T09:00:00.000Z"),
      })

      expect(summary).toMatchObject({
        duplicate: 1,
        failed: 1,
        error: "Inbound email sync checkpoint became stale",
      })
      expect(repository.savedStates).toEqual([])
      await expect(repository.getSyncState("default", "account-1", "INBOX")).resolves.toMatchObject({
        retryUids: ["41"],
      })
    } finally {
      consoleError.mockRestore()
    }
  })

  it("marks an account as errored on IMAP authentication failure without escaping the sync", async () => {
    const repository = fakeRepository()
    const authenticationError = Object.assign(new Error("provider response contains secret"), {
      code: "AUTHENTICATIONFAILED",
    })

    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: { async connect() { throw authenticationError } },
      credentialKey: "test-key",
      processEmail: async () => accepted("never"),
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(summary).toMatchObject({ accountId: "account-1", failed: 1, error: "IMAP authentication failed" })
    expect(repository.accountErrors).toEqual([{
      tenantId: "default",
      accountId: "account-1",
      code: "EMAIL_AUTHENTICATION_FAILED",
    }])
    expect(JSON.stringify(summary)).not.toContain("provider response contains secret")
  })

  it("also classifies the IMAP EAUTH variant as an authentication failure", async () => {
    const repository = fakeRepository()
    const summary = await syncInboundEmail({
      tenantId: "default",
      account: account(),
      repository,
      transport: { async connect() { throw Object.assign(new Error("authentication rejected"), { code: "EAUTH" }) } },
      credentialKey: "test-key",
      processEmail: async () => accepted("never"),
      now: () => new Date("2026-07-29T09:00:00.000Z"),
    })

    expect(summary.error).toBe("IMAP authentication failed")
    expect(repository.accountErrors).toEqual([{
      tenantId: "default",
      accountId: "account-1",
      code: "EMAIL_AUTHENTICATION_FAILED",
    }])
  })

  it("does not mark IMAP timeout or connection reset as authentication failure", async () => {
    for (const error of [
      Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }),
      Object.assign(new Error("connection reset by peer"), { code: "ECONNRESET" }),
    ]) {
      const repository = fakeRepository()
      const summary = await syncInboundEmail({
        tenantId: "default",
        account: account(),
        repository,
        transport: { async connect() { throw error } },
        credentialKey: "test-key",
        processEmail: async () => accepted("never"),
        now: () => new Date("2026-07-29T09:00:00.000Z"),
      })

      expect(summary.error).toBe("IMAP connection temporarily unavailable")
      expect(repository.accountErrors).toEqual([])
    }
  })
})

function fakeRepository(options: {
  state?: EmailSyncStateRecord
} = {}): SyncInboundEmailRepository & {
  savedStates: EmailSyncStateRecord[]
  unrecoverableBatches: string[][]
  accountErrors: Array<{ tenantId: string; accountId: string; code: string }>
} {
  const savedStates: EmailSyncStateRecord[] = []
  const unrecoverableBatches: string[][] = []
  const accountErrors: Array<{ tenantId: string; accountId: string; code: string }> = []
  let current = options.state ?? null
  return {
    savedStates,
    unrecoverableBatches,
    accountErrors,
    async markChannelAccountError(tenantId, accountId, code) {
      accountErrors.push({ tenantId, accountId, code })
    },
    async getSyncState() { return current },
    async commitSyncProgress(input) {
      const previous = current
      if (!input.observedState) {
        if (previous) return { status: "stale" }
      } else if (
        !previous
        || previous.uidValidity !== input.observedState.uidValidity
        || (
          input.uidValidity !== input.observedState.uidValidity
          && previous.updatedAt.getTime() !== input.observedState.updatedAt.getTime()
        )
      ) {
        return { status: "stale" }
      }
      const continuing = previous?.uidValidity === input.uidValidity
      const successful = new Set(input.successfulRetryUids)
      const unrecoverableRetryUids = input.unrecoverableRetryUids ?? []
      const unrecoverable = new Set(unrecoverableRetryUids)
      unrecoverableBatches.push(unrecoverableRetryUids)
      const retryUids = [
        ...(continuing ? previous.retryUids.filter((uid) => !successful.has(uid) && !unrecoverable.has(uid)) : []),
        ...input.failedUids,
      ].filter((uid, index, values) => values.indexOf(uid) === index)
      current = {
        tenantId: input.tenantId,
        channelAccountId: input.channelAccountId,
        mailboxName: input.mailboxName,
        uidValidity: input.uidValidity,
        highestUid: continuing && BigInt(previous.highestUid) > BigInt(input.highestUid)
          ? previous.highestUid
          : input.highestUid,
        retryUids,
        lastSuccessAt: input.lastSuccessAt,
        lastError: input.lastError,
        updatedAt: input.lastSuccessAt,
      }
      savedStates.push(current)
      return { status: "committed" }
    },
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

function accepted(uid: string): SalesEmailProcessingResult {
  return {
    status: "accepted",
    category: "qualified_prospect",
    decisionId: `decision-${uid}`,
    conversationId: `conversation-${uid}`,
    leadId: `lead-${uid}`,
    draftEligible: true,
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
    source: Buffer.from([
      `Message-ID: <message-${uid}@example.com>`,
      "From: Buyer <buyer@example.com>",
      "To: Sales <winston@szyqai.com>",
      "Subject: Need pricing",
      "Date: Wed, 29 Jul 2026 09:00:00 +0000",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Please share pricing and MOQ.",
    ].join("\r\n")),
    internalDate: new Date("2026-07-29T09:00:00.000Z"),
  }
}
