import { ImapFlow, type ImapFlowOptions } from "imapflow"

import type { RawInboundEmail } from "./inbound-email-message"
import type { ImapTransport } from "./inbound-email-sync"

interface ImapFetchMessage {
  uid: number
  source?: Buffer
  internalDate?: Date
}

interface ImapClientLike {
  mailbox: false | { uidValidity: bigint }
  connect(): Promise<void>
  logout(): Promise<void>
  getMailboxLock(path: string): Promise<{ release(): void }>
  search(query: { since: Date }, options: { uid: true }): Promise<number[] | false>
  fetch(
    range: string | number[],
    query: { uid: true; source: true; internalDate: true },
    options: { uid: true },
  ): AsyncIterable<ImapFetchMessage>
}

export type ImapClientFactory = (options: ImapFlowOptions) => ImapClientLike

export function createImapTransport(options: {
  createClient?: ImapClientFactory
} = {}): ImapTransport {
  const createClient = options.createClient ?? ((config) => new ImapFlow(config) as unknown as ImapClientLike)
  return {
    async connect(account, secret) {
      if (!account.imapHost || !account.imapPort) throw new Error("IMAP server is not configured")
      const client = createClient({
        host: account.imapHost,
        port: account.imapPort,
        secure: account.security === "ssl" || account.imapPort === 993,
        auth: {
          user: account.username || account.email,
          pass: secret,
        },
        logger: false,
        disableAutoIdle: true,
        connectionTimeout: 12_000,
        greetingTimeout: 12_000,
        socketTimeout: 20_000,
      })
      await client.connect()
      const lock = await client.getMailboxLock("INBOX")
      if (!client.mailbox) {
        lock.release()
        await client.logout().catch(() => undefined)
        throw new Error("INBOX mailbox is unavailable")
      }
      const uidValidity = client.mailbox.uidValidity.toString()
      let closed = false

      return {
        uidValidity,
        async *fetch(request) {
          if (request.since) {
            const found = await client.search({ since: request.since }, { uid: true })
            if (found && found.length) yield* fetchRange(client, found, uidValidity)
            return
          }
          const retryUids = request.uids.map(toSafeUidNumber).filter((uid): uid is number => uid !== null)
          if (retryUids.length) yield* fetchRange(client, retryUids, uidValidity)
          if (request.greaterThanUid) {
            const next = BigInt(request.greaterThanUid) + 1n
            yield* fetchRange(client, `${next}:*`, uidValidity)
          }
        },
        async close() {
          if (closed) return
          closed = true
          lock.release()
          await client.logout()
        },
      }
    },
  }
}

async function* fetchRange(
  client: ImapClientLike,
  range: string | number[],
  uidValidity: string,
): AsyncIterable<RawInboundEmail> {
  for await (const message of client.fetch(
    range,
    { uid: true, source: true, internalDate: true },
    { uid: true },
  )) {
    if (!message.source) throw new Error(`IMAP message ${message.uid} did not include source`)
    yield {
      uid: String(message.uid),
      uidValidity,
      mailboxName: "INBOX",
      source: message.source,
      internalDate: message.internalDate ?? new Date(),
    }
  }
}

function toSafeUidNumber(value: string): number | null {
  const numeric = Number(value)
  return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null
}
