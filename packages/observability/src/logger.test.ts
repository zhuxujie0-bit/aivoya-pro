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

  it('redacts secrets from every log argument and free-form message', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const logger = createLogger({
      service: 'worker',
      environment: 'test',
      version: '1.0.0',
      level: 'info',
    })

    logger.info(
      { safeCode: 'E_PROVIDER', password: 'object-password' },
      'authorization=Bearer bearer-secret cookie=session=cookie-secret apiKey=provider-secret ' +
      'database=postgresql://db-user:db-password@db.example/aivoya ' +
      'redis=redis://:redis-password@redis.example:6379/0 body={"prompt":"private-body"}',
    )
    logger.info('password=%s', 'format-password')
    logger.info('provider diagnostic %o', { safeCode: 'E_LATE_ARG', apiKey: 'later-object-key' })

    logger.flush()
    const output = write.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(output).toContain('"safeCode":"E_PROVIDER"')
    expect(output).toContain('E_LATE_ARG')
    expect(output).not.toMatch(/object-password|bearer-secret|cookie-secret|provider-secret/)
    expect(output).not.toMatch(/db-password|redis-password|private-body|format-password|later-object-key/)
    write.mockRestore()
  })

  it('serializes native errors before recursively redacting them', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const logger = createLogger({
      service: 'api',
      environment: 'test',
      version: '1.0.0',
      level: 'info',
    })
    const cause = new Error('redis://:cause-password@redis.example:6379/0')
    const failure = Object.assign(new Error('Bearer error-token password=error-password'), {
      code: 'E_PROVIDER',
      cause,
    })

    logger.error(failure, 'provider request failed authorization=Bearer message-token')

    logger.flush()
    const output = write.mock.calls.map(([chunk]) => String(chunk)).join('')
    expect(output).toContain('"name":"Error"')
    expect(output).toContain('"code":"E_PROVIDER"')
    expect(output).toContain('"message"')
    expect(output).toContain('"stack"')
    expect(output).toContain('"cause"')
    expect(output).not.toMatch(/cause-password|error-token|error-password|message-token/)
    write.mockRestore()
  })

  it('sanitizes child and chained child bindings before Pino stores them', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const logger = createLogger({
      service: 'api',
      environment: 'test',
      version: '1.0.0',
      level: 'info',
    })
    const child = logger.child({
      actorId: 'actor-1',
      password: 'child-password',
      authorization: 'Bearer child-token',
      databaseUrl: 'postgresql://child-user:child-db-password@db.example/aivoya',
    })
    const chained = child.child({
      tenantId: 'tenant-1',
      cookie: 'session=chained-cookie',
      password: 'chained-password',
    })

    child.info('child.event')
    chained.info('chained-child.event')

    logger.flush()
    const output = write.mock.calls.map(([chunk]) => String(chunk)).join('')
    const records = output.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
    const chainedRecord = records.find((record) => record.msg === 'chained-child.event')
    expect(chainedRecord).toMatchObject({ actorId: 'actor-1', tenantId: 'tenant-1' })
    expect(output).not.toMatch(/child-password|child-token|child-db-password/)
    expect(output).not.toMatch(/chained-cookie|chained-password/)
    write.mockRestore()
  })
})
