import { describe, expect, it, vi } from 'vitest'
import { DesktopTelemetry } from './telemetry.js'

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
