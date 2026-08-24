export type DesktopTelemetryEvent =
  | 'app_started'
  | 'login_completed'
  | 'plan_confirmed'
  | 'collection_completed'
  | 'collection_failed'
  | 'import_previewed'
  | 'import_completed'

export interface DesktopTelemetryFields {
  readonly taskStatus?: string
  readonly channel?: string
  readonly status?: string
  readonly candidateCount?: number
  readonly sourceCount?: number
  readonly errorCount?: number
  readonly durationMs?: number
  readonly errorCode?: string
}

const safeMetricText = /^[A-Za-z0-9_:-]{1,80}$/u

const allowedFields = new Set<keyof DesktopTelemetryFields>([
  'taskStatus', 'channel', 'status', 'candidateCount', 'sourceCount', 'errorCount', 'durationMs', 'errorCode',
])
const privateFragments = /prompt|keyword|query|url|company|email|phone|address|password|token|excerpt|html|name/iu

export class DesktopTelemetry {
  constructor(private readonly options: {
    readonly enabled: () => boolean
    readonly version: string
    readonly write: (line: string) => void
    readonly now?: () => Date
  }) {}

  record(event: DesktopTelemetryEvent, fields: DesktopTelemetryFields): void {
    for (const key of Object.keys(fields)) {
      if (!allowedFields.has(key as keyof DesktopTelemetryFields) || privateFragments.test(key)) {
        throw new Error('TELEMETRY_PRIVATE_FIELD')
      }
    }
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === 'string' && !safeMetricText.test(value)) throw new Error(`TELEMETRY_VALUE_INVALID:${key}`)
      if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0 || value > 86_400_000)) {
        throw new Error(`TELEMETRY_VALUE_INVALID:${key}`)
      }
    }
    if (!this.options.enabled()) return
    this.options.write(JSON.stringify({
      event,
      appVersion: this.options.version,
      occurredAt: (this.options.now?.() ?? new Date()).toISOString(),
      ...fields,
    }))
  }
}
