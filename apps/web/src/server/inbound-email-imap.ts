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
  // imapflow 只把 uidValidity / highestModseq 给成 bigint，uidNext 是普通 number。
  // 这里原来一律标成 bigint，于是下面拿它去和 200n 做减法——运行时直接抛
  // `Cannot mix BigInt and other types`。类型说的和库给的不一致，编译期看不出来。
  mailbox: false | { uidValidity: bigint; uidNext?: bigint | number; exists?: number }
  connect(): Promise<void>
  logout(): Promise<void>
  close?(): void
  on?(event: "error", listener: (error: unknown) => void): unknown
  getMailboxLock(path: string): Promise<{ release(): void }>
  search(query: { since: Date }, options: { uid: true }): Promise<number[] | false>
  fetch(
    range: string | number[],
    query: { uid: true; source: true; internalDate: true },
    // 首次同步会按序号取「最后 N 封」，那一次 uid 为 false。
    options: { uid: boolean },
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
              /*
                首次同步（还没有水位线）只取最近这一小段。

                这里的坑在于「取不到锚点时怎么办」。原来的写法在拿不到 uidNext 时把起点
                退成 1，等于「把整个信箱从头拉一遍」——真机上一个用了十年的个人邮箱，
                2016 年的私人旧信一封封灌进统一回复，而真正要的那封当天的回信排在最后，
                一个同步周期根本走不到。

                所以三级取锚点，且**一级都取不到就什么都不取**：
                宁可这一轮不收信（下一轮水位线还是空，会再试一次），
                也不能把十年私人邮件当成客户回信倒进来。
              */
              // 先按时间取：真机上「最近 200 个 UID」在一个用了十年的个人邮箱里跨了 2016–2026，
              // 于是十年前的私人旧信被当成客户来信收了进来。时间锚点才对应「与本次触达有关」。
              const recent = await client.search({ since: firstSyncSince() }, { uid: true })
              if (recent && recent.length) {
                yield* fetchRange(client, recent, uidValidity)
                return
              }
              // 服务器不老实回答 SEARCH SINCE 时（阿里企业邮就是），退回 UID 窗口。
              const uidNext = toBigUid(client.mailbox ? client.mailbox.uidNext : undefined)
              if (uidNext > FIRST_SYNC_WINDOW) {
                yield* fetchRange(client, `${uidNext - FIRST_SYNC_WINDOW}:*`, uidValidity)
                return
              }
              const exists = client.mailbox && typeof client.mailbox.exists === "number" ? client.mailbox.exists : 0
              if (exists > 0) {
                const firstSeq = Math.max(1, exists - Number(FIRST_SYNC_WINDOW))
                yield* fetchRange(client, `${firstSeq}:*`, uidValidity, { bySequence: true })
                return
              }
              console.error(JSON.stringify({
                event: "email.sync.no_first_anchor",
                safeCode: "EMAIL_SYNC_NO_FIRST_ANCHOR",
                host: account.imapHost,
              }))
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
  options: { bySequence?: boolean } = {},
): AsyncIterable<RawInboundEmail> {
  for await (const message of client.fetch(
    range,
    { uid: true, source: true, internalDate: true },
    // 首次同步按序号取「最后 N 封」；其余情况一律按 UID，水位线才对得上。
    { uid: !options.bySequence },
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

/** 首次同步回看的 UID 窗口。 */
const FIRST_SYNC_WINDOW = 200n

/** 首次同步的时间锚点：只回看最近两周，再早的信与本次触达无关。 */
const FIRST_SYNC_LOOKBACK_DAYS = 14

function firstSyncSince(): Date {
  return new Date(Date.now() - FIRST_SYNC_LOOKBACK_DAYS * 24 * 60 * 60 * 1000)
}

/**
 * 把 imapflow 给的 uidNext 归一成 bigint。
 *
 * 这一步不是防御性编程：这条路是**新连接邮箱的必经之路**（还没有水位线时走这里），
 * 之前在这里抛 TypeError，异常又被上层压成一句「IMAP connection failed」，
 * 于是同步状态永远写不下去、永远停在首次同步——任何新接的邮箱，回信都进不来。
 */
function toBigUid(value: bigint | number | undefined): bigint {
  if (typeof value === "bigint") return value
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return BigInt(Math.trunc(value))
  return 0n
}
