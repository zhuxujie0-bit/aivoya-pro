import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import type { NextFunction, Request, Response } from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { requestContextStore } from '@aivoya/observability'
import { bootstrapApi } from '../bootstrap.js'
import { RequestContextMiddleware } from './request-context.middleware.js'

const env = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

function invoke(headers: Record<string, string | undefined>) {
  const responseHeaders = new Map<string, string>()
  let context: ReturnType<typeof requestContextStore.require> | undefined
  const middleware = new RequestContextMiddleware()

  middleware.use(
    { header: (name) => headers[name] } as unknown as Request,
    { setHeader: (name, value) => responseHeaders.set(name, String(value)) } as unknown as Response,
    (() => { context = requestContextStore.require() }) as NextFunction,
  )

  return { context, responseHeaders }
}

describe('RequestContextMiddleware', () => {
  let app: INestApplication | undefined

  afterEach(async () => app?.close())

  it('replaces an invalid request ID and ignores client identity headers', () => {
    const { context, responseHeaders } = invoke({
      'x-request-id': 'not-a-request-id',
      'x-actor-id': randomUUID(),
      'x-tenant-id': randomUUID(),
      'x-membership-id': randomUUID(),
      'x-session-id': randomUUID(),
      'x-permissions': 'tenant.read',
    })

    expect(context).toMatchObject({
      source: 'api',
      actorId: null,
      tenantId: null,
      membershipId: null,
      sessionId: null,
      permissions: [],
    })
    expect(context?.requestId).not.toBe('not-a-request-id')
    expect(context?.requestId).toMatch(/^[0-9a-f-]{36}$/i)
    expect(responseHeaders.get('X-Request-ID')).toBe(context?.requestId)
  })

  it.each([randomUUID(), '01ARZ3NDEKTSV4RRFFQ69G5FAV'])('retains a valid request ID: %s', (requestId) => {
    const { context, responseHeaders } = invoke({ 'x-request-id': requestId })

    expect(context?.requestId).toBe(requestId)
    expect(responseHeaders.get('X-Request-ID')).toBe(requestId)
  })

  it.each([randomUUID(), '01ARZ3NDEKTSV4RRFFQ69G5FAV'])('retains a valid trace ID: %s', (traceId) => {
    const { context } = invoke({ 'x-trace-id': traceId })

    expect(context?.traceId).toBe(traceId)
  })

  it('uses the request ID when the supplied trace ID is invalid', () => {
    const requestId = randomUUID()
    const { context } = invoke({
      'x-request-id': requestId,
      'x-trace-id': 'untrusted-trace-id',
    })

    expect(context?.traceId).toBe(requestId)
  })

  it('registers for public routes', async () => {
    app = await bootstrapApi({ env, listen: false })
    const requestId = randomUUID()

    await request(app.getHttpServer())
      .get('/health/live')
      .set('X-Request-ID', requestId)
      .expect('X-Request-ID', requestId)
      .expect(200)
  })
})
