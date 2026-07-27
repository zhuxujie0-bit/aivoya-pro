import { describe, expect, it } from 'vitest'
import { IdempotentCommandService } from './idempotent-command.service.js'

describe('IdempotentCommandService errors', () => {
  it('maps a nested PostgreSQL lock timeout to the public in-progress error', async () => {
    const service = new IdempotentCommandService(async () => {
      throw {
        code: 'P2010',
        meta: { driverAdapterError: { cause: { code: '55P03' } } },
      }
    })

    await expect(service.execute({
      context: {
        tenantId: '00000000-0000-4000-8000-000000000001',
        actorId: '00000000-0000-4000-8000-000000000002',
        requestId: '00000000-0000-4000-8000-000000000003',
      },
      scope: 'POST /api/v1/jobs',
      idempotencyKey: 'locked-command',
      method: 'POST',
      routeTemplate: '/api/v1/jobs',
      contentType: 'application/json',
      body: {},
    }, async () => ({ statusCode: 202, body: {} })))
      .rejects.toMatchObject({
        code: 'IDEMPOTENCY_IN_PROGRESS',
        statusCode: 409,
        retryAfter: 1,
      })
  })
})
