import { describe, expect, it } from 'vitest'
import { sanitizeForTelemetry } from './redaction.js'

describe('sanitizeForTelemetry', () => {
  it('removes secrets and body content recursively', () => {
    const result = sanitizeForTelemetry({
      requestId: 'req-1',
      headers: { authorization: 'Bearer secret', cookie: 'session=secret', accept: 'json' },
      password: 'secret',
      idempotencyKey: 'raw-key',
      body: { emailBody: 'private', safeCode: 'E_BAD_REQUEST' },
      tenantId: 'tenant-1',
    })

    expect(JSON.stringify(result)).not.toMatch(/secret|private|raw-key/)
    expect(result).toMatchObject({ requestId: 'req-1', tenantId: 'tenant-1' })
  })

  it('redacts secret substrings and credentialed URLs recursively', () => {
    const result = sanitizeForTelemetry({
      message: 'authorization=Bearer token-value cookie=session=cookie-value password=password-value',
      error: {
        message: 'apiKey=provider-value body={"prompt":"private-value"}',
        cause: {
          message: 'postgresql://user:database-password@db.example/aivoya redis://:redis-password@redis.example/0',
        },
      },
    })

    expect(JSON.stringify(result)).not.toMatch(
      /token-value|cookie-value|password-value|provider-value|private-value|database-password|redis-password/,
    )
  })

  it('replaces self-referencing and mutually-referencing arrays with circular markers', () => {
    const self: unknown[] = []
    self.push(self)
    const left: unknown[] = []
    const right: unknown[] = [left]
    left.push(right)

    expect(sanitizeForTelemetry(self)).toEqual(['[Circular]'])
    expect(sanitizeForTelemetry(left)).toEqual([['[Circular]']])
  })
})
