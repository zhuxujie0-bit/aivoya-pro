export interface TelemetryRecord {
  event: string
  payload: Record<string, unknown>
  ts: number
  path: string
}

const STORAGE_KEY = 'aivoya.telemetry.v1'
const MAX_RECORDS = 300

export function track(event: string, payload?: Record<string, unknown>): void {
  const record: TelemetryRecord = {
    event,
    payload: payload ?? {},
    ts: Date.now(),
    path: typeof location === 'undefined' ? '' : location.hash,
  }
  const records = [...readRecords(), record].slice(-MAX_RECORDS)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
  } catch {
    // Telemetry must never interrupt the user interaction it observes.
  }
  console.debug('[telemetry]', event, payload)
}

export function trackError(scope: string, error: unknown): void {
  track('error', { scope, error: String(error).slice(0, 500) })
}

export function dump(): TelemetryRecord[] {
  return readRecords()
}

function readRecords(): TelemetryRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('telemetry store is not an array')
    return parsed as TelemetryRecord[]
  } catch {
    try {
      localStorage.setItem(STORAGE_KEY, '[]')
    } catch {
      // Ignore unavailable or full storage; callers still get an empty dump.
    }
    return []
  }
}
