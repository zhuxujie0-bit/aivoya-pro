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

/**
 * 把一个码收拾成遥测能接受的样子。
 *
 * 记录时值不合规会**抛异常**（见下方 TELEMETRY_VALUE_INVALID）。错误码有一部分来自
 * 服务端（ApiError.code），带个点或空格就会让 record 在 catch 块里抛出去，
 * 把真正的失败原因盖掉——遥测绝不该反过来制造故障。
 */
export function safeErrorCode(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_:-]/gu, '_').slice(0, 80)
  return cleaned || 'UNKNOWN'
}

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
