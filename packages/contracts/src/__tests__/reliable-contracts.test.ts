import { describe, expect, it } from 'vitest'
import {
  echoJobInputSchema,
  eventCursorSchema,
  idempotencyKeySchema,
  jobEnvelopeSchema,
  systemEventEnvelopeSchema,
} from '../index.js'

describe('reliable command contracts', () => {
  it('accepts printable ASCII idempotency keys from 1 through 128 bytes', () => {
    expect(idempotencyKeySchema.parse('echo-20260721')).toBe('echo-20260721')
    expect(() => idempotencyKeySchema.parse('line\nbreak')).toThrow()
    expect(() => idempotencyKeySchema.parse('x'.repeat(129))).toThrow()
  })

  it('rejects job envelopes without the exact versioned transport fields', () => {
    expect(jobEnvelopeSchema.parse({
      jobId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a10',
      tenantId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a11',
      generation: 0,
      type: 'system.test.echo.v1',
      schemaVersion: 1,
    })).toMatchObject({ generation: 0, schemaVersion: 1 })
    expect(() => jobEnvelopeSchema.parse({ jobId: 'not-a-uuid' })).toThrow()
  })

  it('caps echo input and numeric SSE cursors', () => {
    expect(echoJobInputSchema.parse({ text: 'hello' })).toEqual({ text: 'hello' })
    expect(() => echoJobInputSchema.parse({ text: 'x'.repeat(4097) })).toThrow()
    expect(eventCursorSchema.parse('42')).toBe(42n)
    expect(() => eventCursorSchema.parse('-1')).toThrow()
  })

  it('requires a public, versioned SSE envelope', () => {
    expect(systemEventEnvelopeSchema.parse({
      streamId: '42',
      eventId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a12',
      name: 'job.succeeded',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: '018f3df3-5bb0-7c24-a9e8-4d2435c66a10',
      resourceVersion: 3,
      payload: { status: 'SUCCEEDED' },
      occurredAt: '2026-07-21T08:00:00.000Z',
    }).payload).toEqual({ status: 'SUCCEEDED' })
  })
})
