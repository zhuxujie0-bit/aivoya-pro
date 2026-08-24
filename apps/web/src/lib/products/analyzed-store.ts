/**
 * 析微分析产品的客户端持久化仓库。
 *
 * 上传资料经 OpenAI 析微分析完成后，把结果写入 localStorage，
 * 让分析出的产品作为真实卡片出现在产品资料库网格顶部并可点击进入详情页。
 *
 * 设计要点：
 * - localStorage 单键存储（~5MB 配额），图片缩略图会先降采样为小 JPEG dataURL 再落盘；
 * - 通过 useSyncExternalStore 订阅，写入后所有页面即时刷新；
 * - 跨标签页通过 storage 事件同步。
 */

/* ============================== 类型 ============================== */

export interface AnalyzedKnowledge {
  facts: string[]
  advantages: string[]
  benefits: string[]
  roles: string[]
  scenarios: string[]
  limits: string[]
  credibility: string[]
}

export interface AnalyzedProduct {
  id: string
  productName: string
  /** 0-100 */
  confidence: number
  summary: string
  knowledge: AnalyzedKnowledge
  knowledgeCount: number
  /** 图片上传时保留降采样后的缩略图 dataURL；PDF/文本为 undefined（卡片走占位图） */
  thumbnailDataUrl?: string
  fileName: string
  /** ISO string */
  analyzedAt: string
}

/* ============================== 常量 ============================== */

const STORAGE_KEY = 'aivoya.analyzedProducts'
/** 缩略图最长边（px），控制 localStorage 占用（320px / q0.7 一般 <60KB） */
const THUMB_MAX_EDGE = 320
const THUMB_JPEG_QUALITY = 0.7

const EMPTY_KNOWLEDGE: AnalyzedKnowledge = {
  facts: [], advantages: [], benefits: [], roles: [], scenarios: [], limits: [], credibility: [],
}

/* ============================== 存储读写 ============================== */

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string')
}

function normalizeKnowledge(value: unknown): AnalyzedKnowledge {
  const k = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return {
    facts: asStringArray(k.facts),
    advantages: asStringArray(k.advantages),
    benefits: asStringArray(k.benefits),
    roles: asStringArray(k.roles),
    scenarios: asStringArray(k.scenarios),
    limits: asStringArray(k.limits),
    credibility: asStringArray(k.credibility),
  }
}

function normalizeRecord(value: unknown): AnalyzedProduct | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.productName !== 'string') return null
  return {
    id: r.id,
    productName: r.productName,
    confidence: typeof r.confidence === 'number' ? r.confidence : 0,
    summary: typeof r.summary === 'string' ? r.summary : '',
    knowledge: normalizeKnowledge(r.knowledge),
    knowledgeCount: typeof r.knowledgeCount === 'number' ? r.knowledgeCount : 0,
    thumbnailDataUrl: typeof r.thumbnailDataUrl === 'string' ? r.thumbnailDataUrl : undefined,
    fileName: typeof r.fileName === 'string' ? r.fileName : '',
    analyzedAt: typeof r.analyzedAt === 'string' ? r.analyzedAt : new Date(0).toISOString(),
  }
}

function readStorage(): AnalyzedProduct[] {
  if (!isBrowser()) return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeRecord).filter((r): r is AnalyzedProduct => r !== null)
  } catch {
    return []
  }
}

function tryWrite(list: AnalyzedProduct[]): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

function writeStorage(list: AnalyzedProduct[]): void {
  if (!isBrowser()) return
  if (tryWrite(list)) return
  // 配额溢出：从「最老」的记录开始逐个丢弃缩略图（列表头部为最新），
  // 尽量保住最新分析产品的封面，而不是像之前那样一次清空全部缩略图。
  const trimmed = list.map((r) => ({ ...r }))
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    const record = trimmed[i]
    if (!record?.thumbnailDataUrl) continue
    trimmed[i] = { ...record, thumbnailDataUrl: undefined }
    if (tryWrite(trimmed)) return
  }
  // 缩略图全部丢完仍写不进（知识文本本身超限）：放弃持久化，仅保留内存态
}

/* ============================== 订阅仓库 ============================== */

let cache: AnalyzedProduct[] | null = null
const listeners = new Set<() => void>()

function getSnapshot(): AnalyzedProduct[] {
  if (cache === null) cache = readStorage()
  return cache
}

function emit(next: AnalyzedProduct[]): void {
  cache = next
  writeStorage(next)
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      cache = readStorage()
      listeners.forEach((l) => l())
    }
  }
  if (isBrowser() && listeners.size === 1) window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    if (isBrowser()) window.removeEventListener('storage', onStorage)
  }
}

/* ============================== 公共 API ============================== */

export function getAnalyzedProducts(): AnalyzedProduct[] {
  return getSnapshot()
}

export function getAnalyzedProduct(id: string): AnalyzedProduct | undefined {
  return getSnapshot().find((p) => p.id === id)
}

/** 生成一个稳定的 analyzed id */
export function newAnalyzedId(): string {
  return `analyzed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
}

/** 新增（置于列表头部，最新分析在最前） */
export function addAnalyzedProduct(record: AnalyzedProduct): void {
  const list = getSnapshot()
  emit([record, ...list.filter((p) => p.id !== record.id)])
}

export function removeAnalyzedProduct(id: string): void {
  emit(getSnapshot().filter((p) => p.id !== id))
}

/** 订阅原语（供 React hook 使用），也可用于非 React 场景 */
export const analyzedStore = { subscribe, getSnapshot }

export { EMPTY_KNOWLEDGE }

/* ============================== 缩略图降采样 ============================== */

/**
 * 把图片文件重编码为最长边 ≤320px 的小 JPEG dataURL，避免 localStorage 溢出。
 * 非图片文件返回 undefined（卡片走占位封面）。失败时也返回 undefined。
 * 注：部分环境下图片 File 的 MIME 可能为空，故同时按扩展名兜底识别，避免静默丢封面。
 */
export async function makeThumbnailDataUrl(file: File): Promise<string | undefined> {
  if (!isBrowser()) return undefined
  const looksImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name)
  if (!looksImage) return undefined
  try {
    const objectUrl = URL.createObjectURL(file)
    try {
      const img = await loadImage(objectUrl)
      const { width, height } = fitInside(img.naturalWidth || img.width, img.naturalHeight || img.height, THUMB_MAX_EDGE)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (!ctx) return undefined
      ctx.drawImage(img, 0, 0, width, height)
      return canvas.toDataURL('image/jpeg', THUMB_JPEG_QUALITY)
    } finally {
      URL.revokeObjectURL(objectUrl)
    }
  } catch {
    return undefined
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = src
  })
}

function fitInside(w: number, h: number, maxEdge: number): { width: number; height: number } {
  if (w <= 0 || h <= 0) return { width: maxEdge, height: maxEdge }
  const scale = Math.min(1, maxEdge / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}
