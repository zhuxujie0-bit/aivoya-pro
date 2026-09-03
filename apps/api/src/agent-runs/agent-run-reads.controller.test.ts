import { BadRequestException } from '@nestjs/common'
import { describe, expect, it, vi } from 'vitest'

import { AgentRunReadsController } from './agent-run-reads.controller.js'

const request = {
  auth: {
    tenantId: '11111111-1111-4111-8111-111111111111',
    actorId: '22222222-2222-4222-8222-222222222222',
  },
  requestId: '33333333-3333-4333-8333-333333333333',
} as never

describe('AgentRunReadsController', () => {
  it('defaults list pagination and treats an empty status as no filter', async () => {
    const service = {
      summary: vi.fn(),
      list: vi.fn(async () => ({ items: [] })),
    }
    const controller = new AgentRunReadsController(service as never)

    await expect(controller.list(request, { status: '' })).resolves.toEqual({ items: [] })
    expect(service.list).toHaveBeenCalledWith(request.auth, request.requestId, { limit: 20 })
  })

  it('rejects invalid limits and statuses with the canonical validation code', () => {
    const controller = new AgentRunReadsController({ summary: vi.fn(), list: vi.fn() } as never)

    for (const query of [{ limit: '0' }, { limit: '101' }, { status: 'completed' }]) {
      try {
        controller.list(request, query)
        throw new Error('expected validation to fail')
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException)
        expect((error as BadRequestException).getResponse()).toEqual({ code: 'VALIDATION_FAILED' })
      }
    }
  })
})
