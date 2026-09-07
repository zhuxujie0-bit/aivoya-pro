import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"

import { createImapTransport, type ImapClientFactory } from "./inbound-email-imap"
import type { ChannelAccountRecord } from "./email-service"

describe("production IMAP transport", () => {
  it("connects securely, locks INBOX, fetches bootstrap mail, and logs out", async () => {
    const release = vi.fn()
    const search = vi.fn(async () => [41, 42])
    const fetch = vi.fn(async function* () {
      yield { uid: 41, source: Buffer.from("message-41"), internalDate: new Date("2026-07-28T00:00:00Z") }
      yield { uid: 42, source: Buffer.from("message-42"), internalDate: new Date("2026-07-29T00:00:00Z") }
    })
    const connect = vi.fn(async () => undefined)
    const logout = vi.fn(async () => undefined)
    const getMailboxLock = vi.fn(async () => ({ release }))
    let receivedOptions: Record<string, unknown> | undefined
    const factory: ImapClientFactory = (options) => {
      receivedOptions = options as unknown as Record<string, unknown>
      return {
        mailbox: { uidValidity: 9001n },
        connect,
        logout,
        getMailboxLock,
        search,
        fetch,
      }
    }
    const transport = createImapTransport({
      createClient: factory,
      resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    })
    const session = await transport.connect(account(), "mailbox-secret")
    const messages = []
    for await (const message of session.fetch({
      since: new Date("2026-07-22T00:00:00.000Z"),
      uids: [],
    })) messages.push(message)
    await session.close()

    expect(receivedOptions).toMatchObject({
      host: "93.184.216.34",
      port: 993,
      secure: true,
      tls: { servername: "imap.qiye.aliyun.com" },
      auth: { user: "winston@szyqai.com", pass: "mailbox-secret" },
      logger: false,
      connectionTimeout: 12_000,
      socketTimeout: 20_000,
    })
    expect(connect).toHaveBeenCalledOnce()
    expect(getMailboxLock).toHaveBeenCalledWith("INBOX")
    expect(search).toHaveBeenCalledWith({ since: new Date("2026-07-22T00:00:00.000Z") }, { uid: true })
    expect(messages.map((message) => message.uid)).toEqual(["41", "42"])
    expect(release).toHaveBeenCalledOnce()
    expect(logout).toHaveBeenCalledOnce()
  })

  it("keeps a late socket error after a failed login from becoming an uncaught exception", async () => {
    const emitter = new EventEmitter()
    const close = vi.fn()
    const transport = createImapTransport({
      createClient: () => ({
        mailbox: false,
        connect: vi.fn(async () => { throw new Error("AUTHENTICATIONFAILED") }),
        logout: vi.fn(async () => undefined),
        getMailboxLock: vi.fn(),
        search: vi.fn(),
        fetch: vi.fn(),
        close,
        on: emitter.on.bind(emitter),
      }),
      resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    })

    await expect(transport.connect(account(), "wrong-secret")).rejects.toThrow("AUTHENTICATIONFAILED")
    expect(close).toHaveBeenCalledOnce()
    // Without a listener this `emit` would throw (Node: unhandled 'error' event).
    expect(() => emitter.emit("error", Object.assign(new Error("Socket timeout"), { code: "ETIMEOUT" }))).not.toThrow()
  })

  it("closes the client when acquiring the INBOX lock fails after connect", async () => {
    const close = vi.fn()
    const transport = createImapTransport({
      createClient: () => ({
        mailbox: false,
        connect: vi.fn(async () => undefined),
        logout: vi.fn(async () => undefined),
        getMailboxLock: vi.fn(async () => { throw new Error("lock failed") }),
        search: vi.fn(),
        fetch: vi.fn(),
        close,
      }),
      resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    })

    await expect(transport.connect(account(), "secret")).rejects.toThrow("lock failed")
    expect(close).toHaveBeenCalledOnce()
  })

  it("keeps a fetch socket timeout from becoming an uncaught exception", async () => {
    const emitter = new EventEmitter()
    const release = vi.fn()
    const logout = vi.fn(async () => undefined)
    const transport = createImapTransport({
      createClient: () => ({
        mailbox: { uidValidity: 9001n },
        connect: vi.fn(async () => undefined),
        logout,
        getMailboxLock: vi.fn(async () => ({ release })),
        search: vi.fn(async () => []),
        async *fetch() {
          yield* []
          emitter.emit("error", Object.assign(new Error("Socket timeout"), { code: "ETIMEOUT" }))
          throw new Error("fetch aborted")
        },
        on: emitter.on.bind(emitter),
      }),
      resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    })
    const session = await transport.connect(account(), "secret")

    const consume = async () => {
      for await (const message of session.fetch({ uids: ["1"] })) void message
    }
    await expect(consume()).rejects.toThrow("fetch aborted")
    await expect(session.close()).resolves.toBeUndefined()
    expect(release).toHaveBeenCalledOnce()
    expect(logout).toHaveBeenCalledOnce()
  })

  it("fetches retry UIDs separately from the incremental UID range", async () => {
    const ranges: unknown[] = []
    const factory: ImapClientFactory = () => ({
      mailbox: { uidValidity: 9001n },
      async connect() {},
      async logout() {},
      async getMailboxLock() { return { release() {} } },
      async search() { return [] },
      async *fetch(range) {
        ranges.push(range)
        yield* []
      },
    })
    const session = await createImapTransport({
      createClient: factory,
      resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
    }).connect(account(), "secret")
    for await (const message of session.fetch({ uids: ["5", "7"], greaterThanUid: "10" })) {
      // Empty fake generator; range calls are the observable contract.
      void message
    }
    await session.close()

    expect(ranges).toEqual([[5, 7], "11:*"])
  })

  it("rejects local and private IMAP endpoints before creating a client", async () => {
    const createClient = vi.fn()
    const transport = createImapTransport({
      createClient,
      resolveHost: async () => [{ address: "192.168.1.20", family: 4 }],
    })

    await expect(transport.connect(account({ imapHost: "127.0.0.1" }), "secret"))
      .rejects.toMatchObject({ code: "email_endpoint_not_allowed" })
    await expect(transport.connect(account({ imapHost: "imap.example.com" }), "secret"))
      .rejects.toMatchObject({ code: "email_endpoint_not_allowed" })
    expect(createClient).not.toHaveBeenCalled()
  })

  it("requires STARTTLS for the allowed plaintext IMAP port", async () => {
    let receivedOptions: Record<string, unknown> | undefined
    const session = await createImapTransport({
      resolveHost: async () => [{ address: "93.184.216.34", family: 4 }],
      createClient: (options) => {
        receivedOptions = options as unknown as Record<string, unknown>
        return {
          mailbox: { uidValidity: 1n },
          async connect() {},
          async logout() {},
          async getMailboxLock() { return { release() {} } },
          async search() { return [] },
          async *fetch() { yield* [] },
        }
      },
    }).connect(account({ imapPort: 143 }), "secret")

    expect(receivedOptions).toMatchObject({ secure: false, doSTARTTLS: true })
    await session.close()
  })
})

function account(overrides: Partial<ChannelAccountRecord> = {}): ChannelAccountRecord {
  const now = new Date("2026-07-29T09:00:00.000Z")
  return {
    id: "account-1", tenantId: "default", provider: "alibaba-mail",
    email: "winston@szyqai.com", displayName: "Winston", status: "connected", authMode: "smtp",
    smtpHost: "smtp.qiye.aliyun.com", smtpPort: 465,
    imapHost: "imap.qiye.aliyun.com", imapPort: 993, security: "ssl",
    username: "winston@szyqai.com", encryptedSecret: "unused",
    dailyLimit: 40, minDelayMinutes: 6, replySyncEnabled: true,
    sentToday: 0, sentTodayDate: "", lastSentAt: null, timezone: "Asia/Shanghai",
    lastError: null, lastTestAt: now, createdAt: now, updatedAt: now,
    ...overrides,
  }
}
