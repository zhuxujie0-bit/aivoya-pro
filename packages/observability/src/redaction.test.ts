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
})
