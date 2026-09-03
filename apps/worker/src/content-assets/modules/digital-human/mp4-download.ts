const MAX_ISO_BOXES = 10_000
const MAX_ISO_DEPTH = 8
const VIDEO_SAMPLE_ENTRY_TYPES = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'vp09', 'av01', 'mp4v'])
const MP4_BRANDS = new Set([
  'isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42',
  'avc1', 'hvc1', 'hev1', 'av01', 'M4V ', 'M4A ',
])

export type DigitalHumanMp4DownloadErrorCode =
  | 'DIGITAL_HUMAN_MP4_ABORTED'
  | 'DIGITAL_HUMAN_MP4_TIMEOUT'
  | 'DIGITAL_HUMAN_MP4_UNAVAILABLE'
  | 'DIGITAL_HUMAN_MP4_REJECTED'
  | 'DIGITAL_HUMAN_MP4_INVALID'

export class DigitalHumanMp4DownloadError extends Error {
  constructor(
    readonly code: DigitalHumanMp4DownloadErrorCode,
    readonly retryable: boolean,
    readonly videoId: string,
  ) {
    super(`${code} video_id=${videoId}`)
    this.name = 'DigitalHumanMp4DownloadError'
  }
}

export async function downloadValidatedDigitalHumanMp4(input: Readonly<{
  videoId: string
  videoUrl: string
  signal: AbortSignal
  fetch?: typeof fetch
  timeoutMs: number
  allowedHosts: readonly string[]
  maxBytes: number
  maxRedirects: number
}>): Promise<Uint8Array> {
  positiveInteger(input.timeoutMs, 'timeoutMs')
  positiveInteger(input.maxBytes, 'maxBytes')
  nonNegativeInteger(input.maxRedirects, 'maxRedirects')
  const allowedHosts = normalizeAllowedHosts(input.allowedHosts)
  let currentUrl = reviewedPublicHttpsUrl(input.videoUrl, allowedHosts, input.videoId)
  if (input.signal.aborted) {
    throw new DigitalHumanMp4DownloadError('DIGITAL_HUMAN_MP4_ABORTED', false, input.videoId)
  }

  const controller = new AbortController()
  let abortCause: 'caller' | 'timeout' | undefined
  const abortWith = (cause: 'caller' | 'timeout') => {
    abortCause ??= cause
    controller.abort()
  }
  const callerAbort = () => abortWith('caller')
  input.signal.addEventListener('abort', callerAbort, { once: true })
  const timer = setTimeout(() => abortWith('timeout'), input.timeoutMs)
  try {
    let response: Response | undefined
    for (let redirectCount = 0; redirectCount <= input.maxRedirects; redirectCount += 1) {
      response = await (input.fetch ?? fetch)(currentUrl.toString(), {
        method: 'GET',
        headers: { accept: 'video/mp4,application/octet-stream' },
        redirect: 'manual',
        signal: controller.signal,
      })
      if (!isRedirect(response.status)) break
      if (redirectCount === input.maxRedirects) rejected(input.videoId)
      const location = response.headers.get('location')
      if (!location) rejected(input.videoId)
      await response.body?.cancel().catch(() => undefined)
      currentUrl = reviewedPublicHttpsUrl(
        new URL(location, currentUrl).toString(),
        allowedHosts,
        input.videoId,
      )
    }
    if (!response) rejected(input.videoId)
    if (!response.ok) {
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500
      throw new DigitalHumanMp4DownloadError(
        retryable ? 'DIGITAL_HUMAN_MP4_UNAVAILABLE' : 'DIGITAL_HUMAN_MP4_REJECTED',
        retryable,
        input.videoId,
      )
    }
    assertMp4Headers(response, input.maxBytes, input.videoId)
    const bytes = await readBodyWithCap(response, input.maxBytes, input.videoId)
    if (!isValidIsoBmffMp4(bytes)) {
      throw new DigitalHumanMp4DownloadError('DIGITAL_HUMAN_MP4_INVALID', false, input.videoId)
    }
    return bytes
  } catch (error) {
    if (error instanceof DigitalHumanMp4DownloadError) throw error
    if (abortCause === 'caller') {
      throw new DigitalHumanMp4DownloadError('DIGITAL_HUMAN_MP4_ABORTED', false, input.videoId)
    }
    if (abortCause === 'timeout') {
      throw new DigitalHumanMp4DownloadError('DIGITAL_HUMAN_MP4_TIMEOUT', true, input.videoId)
    }
    throw new DigitalHumanMp4DownloadError('DIGITAL_HUMAN_MP4_UNAVAILABLE', true, input.videoId)
  } finally {
    clearTimeout(timer)
    input.signal.removeEventListener('abort', callerAbort)
  }
}

export function isValidIsoBmffMp4(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 24) return false
  try {
    const budget = { boxes: 0 }
    const root = readIsoBoxes(bytes, 0, bytes.byteLength, 0, budget)
    const ftyp = root.find((box) => box.type === 'ftyp')
    const moov = root.find((box) => box.type === 'moov')
    const mdat = root.find((box) => box.type === 'mdat')
    if (!ftyp || !moov || !mdat
      || !isValidFtyp(bytes, ftyp)
      || mdat.payloadEnd <= mdat.payloadStart) {
      return false
    }
    return hasSupportedVideoTrack(bytes, moov, budget)
  } catch {
    return false
  }
}

function isValidFtyp(bytes: Uint8Array, ftyp: IsoBox): boolean {
  const payloadLength = ftyp.payloadEnd - ftyp.payloadStart
  if (payloadLength < 8 || (payloadLength - 8) % 4 !== 0) return false
  const brands = [asciiType(bytes, ftyp.payloadStart)]
  for (let offset = ftyp.payloadStart + 8; offset < ftyp.payloadEnd; offset += 4) {
    brands.push(asciiType(bytes, offset))
  }
  return brands.some((brand) => MP4_BRANDS.has(brand))
}

type IsoBox = Readonly<{
  type: string
  payloadStart: number
  payloadEnd: number
}>

function readIsoBoxes(
  bytes: Uint8Array,
  start: number,
  end: number,
  depth: number,
  budget: { boxes: number },
): readonly IsoBox[] {
  if (depth > MAX_ISO_DEPTH || start < 0 || end > bytes.byteLength || start > end) {
    throw new Error('invalid ISO-BMFF bounds')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const boxes: IsoBox[] = []
  let offset = start
  while (offset < end) {
    if (end - offset < 8 || ++budget.boxes > MAX_ISO_BOXES) {
      throw new Error('invalid ISO-BMFF box header')
    }
    const size32 = view.getUint32(offset)
    const type = asciiType(bytes, offset + 4)
    let headerSize = 8
    let boxSize: number
    if (size32 === 1) {
      if (end - offset < 16) throw new Error('truncated ISO-BMFF large box')
      const largeSize = view.getBigUint64(offset + 8)
      if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('unsafe ISO-BMFF size')
      boxSize = Number(largeSize)
      headerSize = 16
    } else if (size32 === 0) {
      boxSize = end - offset
    } else {
      boxSize = size32
    }
    if (boxSize < headerSize || boxSize > end - offset) {
      throw new Error('out-of-bounds ISO-BMFF box')
    }
    const boxEnd = offset + boxSize
    boxes.push({ type, payloadStart: offset + headerSize, payloadEnd: boxEnd })
    offset = boxEnd
  }
  if (offset !== end) throw new Error('incomplete ISO-BMFF walk')
  return boxes
}

function hasSupportedVideoTrack(
  bytes: Uint8Array,
  moov: IsoBox,
  budget: { boxes: number },
): boolean {
  const moovChildren = readIsoBoxes(bytes, moov.payloadStart, moov.payloadEnd, 1, budget)
  for (const trak of moovChildren.filter((box) => box.type === 'trak')) {
    const trakChildren = readIsoBoxes(bytes, trak.payloadStart, trak.payloadEnd, 2, budget)
    const mdia = trakChildren.find((box) => box.type === 'mdia')
    if (!mdia) continue
    const mdiaChildren = readIsoBoxes(bytes, mdia.payloadStart, mdia.payloadEnd, 3, budget)
    const hdlr = mdiaChildren.find((box) => box.type === 'hdlr')
    if (!hdlr || hdlr.payloadEnd - hdlr.payloadStart < 12
      || asciiType(bytes, hdlr.payloadStart + 8) !== 'vide') {
      continue
    }
    const minf = mdiaChildren.find((box) => box.type === 'minf')
    if (!minf) continue
    const minfChildren = readIsoBoxes(bytes, minf.payloadStart, minf.payloadEnd, 4, budget)
    const stbl = minfChildren.find((box) => box.type === 'stbl')
    if (!stbl) continue
    const stblChildren = readIsoBoxes(bytes, stbl.payloadStart, stbl.payloadEnd, 5, budget)
    const stsd = stblChildren.find((box) => box.type === 'stsd')
    if (!stsd || stsd.payloadEnd - stsd.payloadStart < 8) continue
    const sampleEntries = readIsoBoxes(bytes, stsd.payloadStart + 8, stsd.payloadEnd, 6, budget)
    if (sampleEntries.some((entry) => VIDEO_SAMPLE_ENTRY_TYPES.has(entry.type))) return true
  }
  return false
}

function asciiType(bytes: Uint8Array, offset: number): string {
  if (offset < 0 || offset + 4 > bytes.byteLength) throw new Error('invalid ISO-BMFF type')
  return String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
}

function normalizeAllowedHosts(hosts: readonly string[]): ReadonlySet<string> {
  const normalized = new Set(hosts.map((host) => host.trim().toLowerCase()).filter(Boolean))
  if (normalized.size === 0 || normalized.size > 32) throw new TypeError('allowedHosts is invalid')
  return normalized
}

function reviewedPublicHttpsUrl(
  value: string,
  allowedHosts: ReadonlySet<string>,
  videoId: string,
): URL {
  try {
    const url = new URL(value)
    const hostname = stripIpv6Brackets(url.hostname.toLowerCase())
    if (url.protocol !== 'https:' || url.username || url.password || url.hash
      || !allowedHosts.has(hostname) || isNonPublicIp(hostname)) {
      rejected(videoId)
    }
    return url
  } catch {
    rejected(videoId)
  }
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

function assertMp4Headers(response: Response, maxBytes: number, videoId: string): void {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  if (contentType !== 'video/mp4') rejected(videoId)
  const contentLength = response.headers.get('content-length')
  if (contentLength !== null) {
    if (!/^\d+$/u.test(contentLength)) rejected(videoId)
    const declaredBytes = Number(contentLength)
    if (!Number.isSafeInteger(declaredBytes) || declaredBytes <= 0 || declaredBytes > maxBytes) {
      rejected(videoId)
    }
  }
}

async function readBodyWithCap(response: Response, maxBytes: number, videoId: string): Promise<Uint8Array> {
  if (!response.body) rejected(videoId)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        rejected(videoId)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const declaredLength = response.headers.get('content-length')
  if (declaredLength !== null && Number(declaredLength) !== total) rejected(videoId)
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function isNonPublicIp(hostname: string): boolean {
  const version = isIP(hostname)
  if (version === 0) return hostname === 'localhost' || hostname.endsWith('.local')
  if (version === 4) return isNonPublicIpv4(hostname)
  const hextets = parseIpv6(hostname)
  if (!hextets) return true
  const first = hextets[0]!
  if (hextets.every((value) => value === 0)
    || (hextets.slice(0, 7).every((value) => value === 0) && hextets[7] === 1)
    || (first & 0xfe00) === 0xfc00
    || (first & 0xffc0) === 0xfe80) {
    return true
  }
  if (hextets.slice(0, 5).every((value) => value === 0)
    && hextets[5] === 0xffff) {
    return isNonPublicIpv4(`${hextets[6]! >> 8}.${hextets[6]! & 0xff}.${hextets[7]! >> 8}.${hextets[7]! & 0xff}`)
  }
  return false
}

function isNonPublicIpv4(hostname: string): boolean {
  const octets = hostname.split('.').map(Number)
  if (octets.length !== 4 || octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
    return true
  }
  const [a, b] = octets as [number, number, number, number]
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
}

function parseIpv6(hostname: string): readonly number[] | undefined {
  if (hostname.includes('%') || hostname.split('::').length > 2) return undefined
  const [leftRaw, rightRaw] = hostname.toLowerCase().split('::')
  const left = leftRaw ? leftRaw.split(':') : []
  const right = rightRaw ? rightRaw.split(':') : []
  const missing = 8 - left.length - right.length
  if ((hostname.includes('::') && missing < 1) || (!hostname.includes('::') && missing !== 0)) return undefined
  const values = [...left, ...Array.from({ length: missing }, () => '0'), ...right]
  if (values.length !== 8 || values.some((part) => !/^[a-f0-9]{1,4}$/u.test(part))) return undefined
  return values.map((part) => Number.parseInt(part, 16))
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname
}

function rejected(videoId: string): never {
  throw new DigitalHumanMp4DownloadError('DIGITAL_HUMAN_MP4_REJECTED', false, videoId)
}

function positiveInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${label} must be a positive integer`)
}

function nonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${label} must be a non-negative integer`)
}
import { isIP } from 'node:net'
