import { describe, expect, it, vi } from 'vitest'
import { DesktopTelemetry, safeErrorCode } from './telemetry.js'

describe('DesktopTelemetry', () => {
  it('records only bounded metrics and rejects possible private fields', () => {
    const write = vi.fn()
    const telemetry = new DesktopTelemetry({ enabled: () => true, version: '1.0.0', write })
    telemetry.record('collection_completed', {
      taskStatus: 'completed', channel: 'google_search', candidateCount: 50, durationMs: 2_000,
    })

    expect(JSON.parse(write.mock.calls[0]![0] as string)).toMatchObject({
      event: 'collection_completed', appVersion: '1.0.0', candidateCount: 50,
    })
    expect(() => telemetry.record('collection_failed', {
      taskStatus: 'failed', errorCode: 'TIMEOUT', prompt: '汽车冲压件',
    } as never)).toThrow('TELEMETRY_PRIVATE_FIELD')
  })

  it('does not write when analytics are disabled', () => {
    const write = vi.fn()
    new DesktopTelemetry({ enabled: () => false, version: '1.0.0', write })
      .record('app_started', {})
    expect(write).not.toHaveBeenCalled()
  })
})

describe('错误码净化', () => {
  it('服务端返回带点或空格的码时不让遥测抛出去', () => {
    // 遥测值不合规会抛异常。错误码有一部分来自服务端，
    // 让 record 在 catch 块里抛出去会把真正的失败原因盖掉。
    expect(safeErrorCode('auth.tenant required')).toBe('auth_tenant_required')
  })

  it('合规的码原样保留', () => {
    expect(safeErrorCode('COLLECTION_FAILED:db_constraint')).toBe('COLLECTION_FAILED:db_constraint')
  })

  it('空码给一个占位而不是空串', () => {
    expect(safeErrorCode('')).toBe('UNKNOWN')
  })
})
