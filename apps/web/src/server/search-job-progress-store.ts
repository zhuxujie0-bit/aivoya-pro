export type SearchJobProgressPhase =
  | 'analyzing'
  | 'planning'
  | 'discovering'
  | 'verifying'
  | 'deduplicating'
  | 'scoring'
  | 'completed'
  | 'failed'

export interface SearchJobProgressProvider {
  providerId: string
  status: 'running' | 'completed' | 'failed'
  raw: number
  unique: number
}

export interface SearchJobProgressSnapshot {
  phase: SearchJobProgressPhase
  discovered: number
  unique: number
  processed: number
  target: number
  estimatedRemainingSeconds: number
  updatedAt: string
  providers: readonly SearchJobProgressProvider[]
}

export interface SearchJobProgressStore {
  update(input: {
    tenantId: string
    jobId: string
    phase: SearchJobProgressPhase
    discovered?: number
    unique?: number
    processed?: number
    target?: number
    providers?: readonly SearchJobProgressProvider[]
    updatedAt: string
  }): SearchJobProgressSnapshot
  get(input: { tenantId: string; jobId: string }): SearchJobProgressSnapshot | null
}

/**
 * Short-lived, tenant-scoped status for a foreground request. Results remain in
 * the normal repository; this only makes in-flight progress observable.
 */
export function createInMemorySearchJobProgressStore(): SearchJobProgressStore {
  const records = new Map<string, SearchJobProgressSnapshot>()

  return {
    update(input) {
      const key = recordKey(input.tenantId, input.jobId)
      const existing = records.get(key)
      const snapshot: SearchJobProgressSnapshot = {
        phase: input.phase,
        discovered: input.discovered ?? existing?.discovered ?? 0,
        unique: input.unique ?? existing?.unique ?? 0,
        processed: input.processed ?? existing?.processed ?? 0,
        target: input.target ?? existing?.target ?? 0,
        estimatedRemainingSeconds: estimateRemainingSeconds({
          phase: input.phase,
          processed: input.processed ?? existing?.processed ?? 0,
          target: input.target ?? existing?.target ?? 0,
        }),
        updatedAt: input.updatedAt,
        providers: input.providers ?? existing?.providers ?? [],
      }
      records.set(key, snapshot)
      return snapshot
    },
    get(input) {
      return records.get(recordKey(input.tenantId, input.jobId)) ?? null
    },
  }
}

function recordKey(tenantId: string, jobId: string): string {
  return `${tenantId}:${jobId}`
}

function estimateRemainingSeconds(input: { phase: SearchJobProgressPhase; processed: number; target: number }): number {
  if (input.phase === 'completed' || input.phase === 'failed') return 0
  if (input.phase === 'analyzing') return 4
  if (input.phase === 'planning') return 5
  if (input.phase === 'discovering') return Math.max(18, Math.min(75, input.target * 3))
  if (input.phase === 'verifying') return Math.max(8, Math.min(90, 8 + Math.max(0, input.target - input.processed) * 2))
  if (input.phase === 'deduplicating') return 6
  return 3
}
