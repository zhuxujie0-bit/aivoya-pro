import { createHash } from 'node:crypto'

export type RunSummaryKind = 'PHASE' | 'FINAL'

type SummaryEntry = Readonly<{
  sequence: number
  kind: string
  phaseKey: string | null
  refs: unknown
  safePayload: unknown
  payloadHash: string
  occurredAt: Date
}>

export type AgentRunSummary = Readonly<{
  summaryVersion: '1.0.0'
  kind: RunSummaryKind
  runId: string
  phaseKey?: string
  generatedAt: string
  goal: string
  status: string
  outcome: string | null
  majorEvent: boolean
  actions: readonly Readonly<{
    sequence: number
    kind: string
    occurredAt: string
    refs: unknown
  }>[]
  exceptions: readonly Readonly<{ code: string; message?: string }>[]
  futureAttention: readonly string[]
  sourceJournal: Readonly<{
    fromSequence: number
    toSequence: number
    entryCount: number
    manifestHash: string
  }>
  contentHash: string
}>

export function buildDeterministicRunSummary(input: Readonly<{
  kind: RunSummaryKind
  phaseKey?: string
  majorEvent?: boolean
  run: Readonly<{
    id: string
    goal: string
    status: string
    businessOutcome: string | null
    safeErrorCode: string | null
    safeErrorMessage: string | null
  }>
  entries: readonly SummaryEntry[]
  generatedAt: Date
}>): AgentRunSummary {
  if (input.kind === 'PHASE' && !input.phaseKey) throw new TypeError('PHASE_KEY_REQUIRED')
  const selected = input.kind === 'FINAL'
    ? [...input.entries]
    : input.entries.filter(({ phaseKey }) => phaseKey === input.phaseKey)
  if (selected.length === 0) throw new TypeError('SUMMARY_JOURNAL_RANGE_EMPTY')
  selected.sort((left, right) => left.sequence - right.sequence)
  const manifestHash = hashJson(selected.map(({ sequence, payloadHash }) => ({ sequence, payloadHash })))
  const actions = selected.slice(-20).map(({ sequence, kind, occurredAt, refs }) => ({
    sequence, kind, occurredAt: occurredAt.toISOString(), refs: referenceIdentities(refs),
  }))
  const exceptions = input.run.safeErrorCode === null ? [] : [{
    code: input.run.safeErrorCode,
    ...(input.run.safeErrorMessage === null ? {} : { message: input.run.safeErrorMessage }),
  }]
  const futureAttention = exceptions.map(({ code }) => `Review run exception ${code} before similar work.`)
  const base = {
    summaryVersion: '1.0.0' as const,
    kind: input.kind,
    runId: input.run.id,
    ...(input.phaseKey === undefined ? {} : { phaseKey: input.phaseKey }),
    generatedAt: input.generatedAt.toISOString(),
    goal: input.run.goal,
    status: input.run.status,
    outcome: input.run.businessOutcome,
    majorEvent: input.majorEvent ?? false,
    actions: Object.freeze(actions),
    exceptions: Object.freeze(exceptions),
    futureAttention: Object.freeze(futureAttention),
    sourceJournal: {
      fromSequence: selected[0]!.sequence,
      toSequence: selected.at(-1)!.sequence,
      entryCount: selected.length,
      manifestHash,
    },
  }
  return Object.freeze({ ...base, contentHash: hashJson(base) })
}

function referenceIdentities(value: unknown): readonly Readonly<{
  kind: string; id: string; version?: number; resourceVersion?: number; contentHash?: string; capturedAt: string
}>[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((candidate) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return []
    const ref = candidate as Record<string, unknown>
    if (typeof ref.kind !== 'string' || typeof ref.id !== 'string'
      || typeof ref.capturedAt !== 'string') return []
    return [{
      kind: ref.kind, id: ref.id, capturedAt: ref.capturedAt,
      ...(typeof ref.version === 'number' ? { version: ref.version } : {}),
      ...(typeof ref.resourceVersion === 'number' ? { resourceVersion: ref.resourceVersion } : {}),
      ...(typeof ref.contentHash === 'string' ? { contentHash: ref.contentHash } : {}),
    }]
  })
}

function hashJson(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`
  return JSON.stringify(value)
}
