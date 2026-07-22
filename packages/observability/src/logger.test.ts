import { describe, expect, it, vi } from 'vitest'
import { createLogger } from './logger.js'
import { requestContextStore } from './request-context.js'

describe('createLogger', () => {
  it('writes sanitized fields with request context', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const logger = createLogger({
      service: 'api',
      environment: 'test',
      version: '1.0.0',
      level: 'info',
    })

    requestContextStore.run({
      requestId: 'req-1',
      traceId: 'trace-1',
      source: 'api',
      actorId: 'actor-1',
      tenantId: 'tenant-1',
      membershipId: null,
      sessionId: null,
      permissions: [],
    }, () => logger.info({ password: 'secret', body: { email: 'private' }, safeCode: 'E_SAFE' }, 'test.event'))

    logger.flush()
    const output = write.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(output).toContain('"requestId":"req-1"')
    expect(output).toContain('"tenantId":"tenant-1"')
    expect(output).toContain('"safeCode":"E_SAFE"')
    expect(output).not.toMatch(/secret|private/)
    write.mockRestore()
  })
})
