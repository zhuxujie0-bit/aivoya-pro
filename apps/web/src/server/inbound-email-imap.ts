import { ImapFlow, type ImapFlowOptions } from "imapflow"

import type { RawInboundEmail } from "./inbound-email-message"
import type { ImapTransport } from "./inbound-email-sync"
import { validateEmailServerEndpoint, type EmailHostResolver } from "./email-service"

interface ImapFetchMessage {
  uid: number
  source?: Buffer
  internalDate?: Date
}

interface ImapClientLike {
  mailbox: false | { uidValidity: bigint; uidNext?: bigint }
  connect(): Promise<void>
  logout(): Promise<void>
  close?(): void
  on?(event: "error", listener: (error: unknown) => void): unknown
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
  resolveHost?: EmailHostResolver
} = {}): ImapTransport {
  const createClient = options.createClient ?? ((config) => new ImapFlow(config) as unknown as ImapClientLike)
  return {
    async connect(account, secret) {
      if (!account.imapHost || !account.imapPort) throw new Error("IMAP server is not configured")
      const imapPort = account.imapPort
      const endpoint = await validateEmailServerEndpoint(account.imapHost, imapPort, "imap", options.resolveHost)
      const client = createClient({
        host: endpoint.host,
        port: imapPort,
        secure: imapPort === 993,
        doSTARTTLS: imapPort === 143,
        ...(endpoint.servername ? { tls: { servername: endpoint.servername } } : {}),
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
      // ImapFlow is an EventEmitter: after a failed login the socket can still time out and emit
      // 'error' with no listener, which is an uncaught exception that takes the whole Web runtime
      // down. Swallow post-connect socket errors (the sync loop reports failures per account).
      client.on?.("error", () => undefined)
      let lock: { release(): void }
      try {
        await client.connect()
        lock = await client.getMailboxLock("INBOX")
        if (!client.mailbox) {
          lock.release()
          await client.logout().catch(() => undefined)
          throw new Error("INBOX mailbox is unavailable")
        }
      } catch (error) {
        client.close?.()
        throw error
      }
      const uidValidity = client.mailbox.uidValidity.toString()
      let closed = false

      return {
        uidValidity,
        async *fetch(request) {
          if (request.since) {
            const found = await client.search({ since: request.since }, { uid: true })
            if (found && found.length) { yield* fetchRange(client, found, uidValidity); return }
            // Fall through to UID-range fetch when SEARCH yields nothing (some servers, e.g.
            // Aliyun 企业邮箱, don't answer SEARCH SINCE reliably).
          }
          const retryUids = request.uids.map(toSafeUidNumber).filter((uid): uid is number => uid !== null)
          if (retryUids.length) yield* fetchRange(client, retryUids, uidValidity)
          if (request.greaterThanUid !== undefined) {
            const watermark = BigInt(request.greaterThanUid)
            if (watermark > 0n) {
              yield* fetchRange(client, `${watermark + 1n}:*`, uidValidity)
            } else {
              // First sync (no watermark): fetch a bounded recent UID window instead of the whole
              // history, without relying on server-side SEARCH. skipExisting dedups older messages.
              const mailboxUidNext = client.mailbox ? client.mailbox.uidNext ?? 0n : 0n
              const start = mailboxUidNext > 200n ? mailboxUidNext - 200n : 1n
              yield* fetchRange(client, `${start}:*`, uidValidity)
            }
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
