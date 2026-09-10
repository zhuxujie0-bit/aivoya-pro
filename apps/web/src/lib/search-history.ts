// Client-side search history for the 客户搜索 page. Persists each executed real-data
// search to localStorage so the "历史搜索" button can offer a genuine, re-runnable list
// instead of hardcoded demo text. Deduped by query (latest wins), newest first, capped.

export const SEARCH_HISTORY_STORAGE_KEY = "aivoya.search.history.v1"

const MAX_ENTRIES = 30

export interface SearchHistoryEntry {
  /** The trimmed query the user searched. */
  query: string
  /** How many results that search returned. */
  count: number
  /** Durable server job whose saved results can be restored without rerunning providers. */
  jobId?: string
  /** ISO timestamp of when the search ran. */
  at: string
}

interface WebStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

function getBrowserStorage(): WebStorageLike | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function isSearchHistoryEntry(value: unknown): value is SearchHistoryEntry {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return typeof record.query === "string"
    && typeof record.count === "number"
    && (record.jobId === undefined || typeof record.jobId === "string")
    && typeof record.at === "string"
}

/** Read the stored history, newest first. Returns [] when unavailable or corrupt. */
export function getSearchHistory(storage: WebStorageLike | null = getBrowserStorage()): SearchHistoryEntry[] {
  if (!storage) return []
  const raw = storage.getItem(SEARCH_HISTORY_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isSearchHistoryEntry) : []
  } catch {
    return []
  }
}

/**
 * Record one executed search and return the updated list. The query is deduped
 * case-insensitively (an existing entry for the same query is replaced and moved
 * to the top) and the list is capped at MAX_ENTRIES.
 */
export function recordSearch(
  input: { query: string; count: number; jobId?: string; at?: string },
  storage: WebStorageLike | null = getBrowserStorage(),
): SearchHistoryEntry[] {
  const query = input.query.trim()
  if (!query) return getSearchHistory(storage)
  const entry: SearchHistoryEntry = {
    query,
    count: input.count,
    ...(input.jobId ? { jobId: input.jobId } : {}),
    at: input.at ?? new Date().toISOString(),
  }
  const existing = getSearchHistory(storage).filter(
    (item) => item.query.toLowerCase() !== query.toLowerCase(),
  )
  const next = [entry, ...existing].slice(0, MAX_ENTRIES)
  if (storage) {
    try {
      storage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Storage full or unavailable — keep the in-memory list; nothing else to do.
    }
  }
  return next
}

/** Clear all stored search history and return the empty list. */
export function clearSearchHistory(storage: WebStorageLike | null = getBrowserStorage()): SearchHistoryEntry[] {
  if (storage) {
    try {
      storage.removeItem(SEARCH_HISTORY_STORAGE_KEY)
    } catch {
      // Ignore — the list is empty either way.
    }
  }
  return []
}

/** Human-friendly Chinese relative time, e.g. "刚刚 / 5 分钟前 / 3 小时前 / 2 天前". */
export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ""
  const diffMs = now.getTime() - then
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return "刚刚"
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months} 个月前`
  return `${Math.floor(months / 12)} 年前`
}
