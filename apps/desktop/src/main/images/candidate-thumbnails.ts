import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * 候选企业的发现缩略图。
 *
 * 以图搜客户命中的产品图此前只把 URL 存进 sources[].metadata.imageUrl，界面完全没渲染。
 * 而实测存下来的都是 `encrypted-tbn0.gstatic.com` 的缩略图链接——那类 URL 随 Google
 * 索引轮换失效，AGENTS.md 对领英附件已经定过同一条规矩：CDN URL 会过期，只持久化字节。
 * 所以采集时就把字节抓下来落盘，界面读本地文件，不在渲染进程里向 Google 发请求。
 *
 * 一律转成 JPEG，文件名固定为 `<candidateId>.jpg`：渲染层直接拼 media:// 地址即可，
 * 不必为了知道后缀而每轮轮询都去探测文件是否存在。顺带把奇怪的图片格式挡在外面。
 *
 * 失败一律吞掉：产品图是锦上添花，抓不到绝不能影响候选入库或让采集中断。
 */

const MAX_SOURCE_BYTES = 2 * 1024 * 1024
const FETCH_TIMEOUT_MS = 8_000
const UUID = /^[0-9a-f-]{36}$/iu
const FILE_NAME = /^([0-9a-f-]{36})\.jpg$/iu

/** 只认 https 的图片地址，挡住 file:// 与内网地址被写进候选后被主进程回读。 */
function safeRemoteImage(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return null
    return url
  } catch {
    return null
  }
}

export interface CandidateThumbnailStore {
  /** 下载、转 JPEG、落盘；已存在则直接复用。成功返回文件名，失败返回 undefined。 */
  save(candidateId: string, imageUrl: string): Promise<string | undefined>
  /** 读回字节，供协议处理器响应。 */
  read(fileName: string): Promise<Buffer | undefined>
  /** 候选被删除时清掉对应文件。 */
  remove(candidateId: string): Promise<void>
}

export interface CandidateThumbnailOptions {
  readonly root: string
  /**
   * 把任意图片字节转成 JPEG。主进程用 electron 的 nativeImage 实现；
   * 注入是为了让这个模块能脱离 electron 单测（与 ImageAssetService 的 thumbnail 同一手法）。
   * 返回空 Buffer 视为解码失败。
   */
  readonly toJpeg: (bytes: Buffer) => Buffer
  readonly fetchImpl?: typeof fetch
}

export function createCandidateThumbnailStore(options: CandidateThumbnailOptions): CandidateThumbnailStore {
  const fetchImpl = options.fetchImpl ?? fetch
  const pathFor = (candidateId: string) => join(options.root, `${candidateId}.jpg`)

  return {
    async save(candidateId, imageUrl) {
      if (!UUID.test(candidateId)) return undefined
      const target = pathFor(candidateId)
      try {
        await access(target)
        return `${candidateId}.jpg`
      } catch { /* 还没抓过，继续 */ }
      const url = safeRemoteImage(imageUrl)
      if (!url) return undefined
      try {
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
        if (!response.ok) return undefined
        const source = Buffer.from(await response.arrayBuffer())
        if (source.byteLength === 0 || source.byteLength > MAX_SOURCE_BYTES) return undefined
        // 用解码器判断这到底是不是图片，不信 Content-Type：拿到 HTML 错误页时
        // 要当作没抓到，而不是写个 .jpg 出去让界面渲染出裂图。
        const jpeg = options.toJpeg(source)
        if (jpeg.byteLength === 0) return undefined
        await mkdir(options.root, { recursive: true, mode: 0o700 })
        // 先写临时文件再 rename：并发落盘时协议处理器不会读到写了一半的文件。
        const temporary = `${target}.${process.pid}.tmp`
        try {
          await writeFile(temporary, jpeg, { mode: 0o600 })
          await rename(temporary, target)
        } catch (error) {
          await rm(temporary, { force: true })
          throw error
        }
        return `${candidateId}.jpg`
      } catch {
        // 网络失败、超时、解码失败、磁盘写失败都只是没有配图，不是采集失败。
        return undefined
      }
    },
    async read(fileName) {
      // 只接受 `<uuid>.jpg`：不允许出现路径分隔符或 ..，否则这就是一条任意文件读取。
      const match = FILE_NAME.exec(fileName)
      if (!match) return undefined
      try {
        return await readFile(pathFor(match[1]!))
      } catch {
        return undefined
      }
    },
    async remove(candidateId) {
      if (!UUID.test(candidateId)) return
      await rm(pathFor(candidateId), { force: true })
    },
  }
}

/** 从 media://thumbnail/<uuid>.jpg 取出文件名；非法一律返回 null。 */
export function thumbnailRequestFile(requestUrl: string): string | null {
  try {
    const url = new URL(requestUrl)
    if (url.protocol !== 'media:' || url.hostname !== 'thumbnail') return null
    if (url.search || url.hash) return null
    const fileName = decodeURIComponent(url.pathname.replace(/^\/+/u, ''))
    return FILE_NAME.test(fileName) ? fileName : null
  } catch {
    return null
  }
}

/** 渲染层用的地址。候选没有配图时该地址 404，界面回落首字母头像。 */
export function thumbnailUrlFor(candidateId: string): string {
  return `media://thumbnail/${candidateId}.jpg`
}

/**
 * 存量回填：升级前采集的候选，metadata 里有 imageUrl 但本地没有字节。
 *
 * 有界且串行——一次启动最多补 limit 条，逐条抓。这是启动期的后台增强，
 * 不能变成对 Google 的一次并发风暴，也不能拖慢启动：调用方不 await。
 * 与 repairPlaceholderNames / cleanupDirtyContacts 一样，失败只记日志。
 */
export async function backfillThumbnails(
  store: CandidateThumbnailStore,
  pending: readonly { readonly candidateId: string; readonly imageUrl: string }[],
  limit = 200,
): Promise<number> {
  let saved = 0
  for (const item of pending.slice(0, limit)) {
    const file = await store.save(item.candidateId, item.imageUrl)
    if (file) saved += 1
  }
  return saved
}
