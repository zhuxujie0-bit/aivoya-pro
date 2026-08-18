/**
 * 8-Agent 增长工作流「运行 ID」的客户端持久化仓库。
 *
 * 上传资料经析微分析完成后，前端会自动向 /api/v1/growth-run/jobs 发起编排运行，
 * 拿到 runId。此处把 { productId → runId } 映射写入 localStorage，
 * 让上传面板与产品详情页都能读取同一次运行、展示实时链路，且刷新后不丢失。
 *
 * 设计与 analyzed-store 对齐：单键存储 + useSyncExternalStore 订阅 + storage 跨标签页同步。
 */

export interface GrowthRunRef {
  productId: string
  runId: string
  /** ISO string */
  startedAt: string
}

const STORAGE_KEY = 'aivoya.growthRuns'

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function normalizeRecord(value: unknown): GrowthRunRef | null {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  if (typeof r.productId !== 'string' || typeof r.runId !== 'string') return null
  return {
    productId: r.productId,
    runId: r.runId,
    startedAt: typeof r.startedAt === 'string' ? r.startedAt : new Date(0).toISOString(),
  }
}

function readStorage(): GrowthRunRef[] {
  if (!isBrowser()) return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map(normalizeRecord).filter((r): r is GrowthRunRef => r !== null)
  } catch {
    return []
  }
}

function writeStorage(list: GrowthRunRef[]): void {
  if (!isBrowser()) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    /* 放弃持久化，仅保留内存态 */
  }
}

let cache: GrowthRunRef[] | null = null
const listeners = new Set<() => void>()

function getSnapshot(): GrowthRunRef[] {
  if (cache === null) cache = readStorage()
  return cache
}

function emit(next: GrowthRunRef[]): void {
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

export function getGrowthRunRef(productId: string): GrowthRunRef | undefined {
  return getSnapshot().find((r) => r.productId === productId)
}

/** 记录/更新某个产品对应的运行 ID（同一产品只保留最新一次运行）。 */
export function setGrowthRunRef(ref: GrowthRunRef): void {
  const list = getSnapshot()
  emit([ref, ...list.filter((r) => r.productId !== ref.productId)])
}

export const growthRunStore = { subscribe, getSnapshot }
