import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootstrapApi } from '../bootstrap.js'
import type { HealthDependency } from './health.types.js'

const env = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

describe('public health routes', () => {
  let app: INestApplication | undefined
  afterEach(async () => app?.close())

  const healthy: HealthDependency = {
    name: 'postgresql',
    requiredForApi: true,
    check: vi.fn(async () => undefined),
  }

  it('serves liveness outside the API prefix', async () => {
    const failed: HealthDependency = {
      name: 'postgresql',
      requiredForApi: true,
      check: vi.fn(async () => { throw new Error('database secret') }),
    }
    app = await bootstrapApi({ env, listen: false, healthDependencies: [failed] })
    await request(app.getHttpServer()).get('/health/live').expect(200).expect(({ body }) => {
      expect(body).toEqual({ status: 'ok' })
    })
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(404)
  })

  it('keeps readiness outside the API prefix', async () => {
    app = await bootstrapApi({ env, listen: false, healthDependencies: [healthy] })
    await request(app.getHttpServer()).get('/health/ready').expect(200)
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(404)
  })

  it('returns 503 for an unavailable required dependency without leaking its error', async () => {
    const failed: HealthDependency = {
      name: 'postgresql',
      requiredForApi: true,
      check: vi.fn(async () => { throw new Error('postgresql://secret@internal') }),
    }
    app = await bootstrapApi({ env, listen: false, healthDependencies: [failed] })

    const response = await request(app.getHttpServer()).get('/health/ready').expect(503)

    expect(response.body.status).toBe('unavailable')
    expect(response.body.storage).toEqual({
      internalEndpoint: 'not-configured', publicEndpoint: 'not-configured',
    })
    expect(JSON.stringify(response.body)).not.toContain('postgresql://secret@internal')
  })

  it('returns 200 with degraded status for an unavailable optional dependency', async () => {
    const optionalFailure: HealthDependency = {
      name: 'redis',
      requiredForApi: false,
      check: vi.fn(async () => { throw new Error('redis unavailable') }),
    }
    app = await bootstrapApi({
      env,
      listen: false,
      healthDependencies: [healthy, optionalFailure],
    })

    await request(app.getHttpServer()).get('/health/ready').expect(200).expect(({ body }) => {
      expect(body.status).toBe('degraded')
    })
  })

  it('closes health runtime resources during application shutdown', async () => {
    const closeHealthResources = vi.fn(async () => undefined)
    app = await bootstrapApi({
      env,
      listen: false,
      healthDependencies: [healthy],
      closeHealthResources,
    })

    await app.close()
    app = undefined

    expect(closeHealthResources).toHaveBeenCalledOnce()
  })

  it('constructs real dependency probes when no test override is supplied', async () => {
    app = await bootstrapApi({
      env: {
        ...env,
        DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
        REDIS_URL: 'redis://127.0.0.1:1',
      },
      listen: false,
    })

    const response = await request(app.getHttpServer()).get('/health/ready').expect(503)

    expect(response.body.status).toBe('unavailable')
    expect(response.body.dependencies.map(({ name }: { name: string }) => name))
      .toEqual(['postgresql', 'migration', 'redis'])
  })
})
