import { describe, expect, it } from 'vitest'

describe('@aivoya/observability package boundary', () => {
  it('contains no browser or framework dependency at the package root', async () => {
    expect(Object.keys(await import('./index.js')).sort()).toEqual([
      'NoopErrorReporter',
      'createErrorReporter',
      'createLogger',
      'createProcessErrorBoundary',
      'flushErrorReporter',
      'requestContextStore',
      'sanitizeForTelemetry',
    ])
  })
})
