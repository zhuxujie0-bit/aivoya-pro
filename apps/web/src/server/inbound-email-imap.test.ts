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
    const transport = createImapTransport({ createClient: factory })
    const session = await transport.connect(account(), "mailbox-secret")
    const messages = []
    for await (const message of session.fetch({
      since: new Date("2026-07-22T00:00:00.000Z"),
      uids: [],
    })) messages.push(message)
    await session.close()

    expect(receivedOptions).toMatchObject({
      host: "imap.qiye.aliyun.com",
      port: 993,
      secure: true,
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
    const session = await createImapTransport({ createClient: factory }).connect(account(), "secret")
    for await (const message of session.fetch({ uids: ["5", "7"], greaterThanUid: "10" })) {
      // Empty fake generator; range calls are the observable contract.
      void message
    }
    await session.close()

    expect(ranges).toEqual([[5, 7], "11:*"])
  })
})

function account(): ChannelAccountRecord {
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
  }
}
