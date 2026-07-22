import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { bootstrapApi } from '../bootstrap.js'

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

  it('serves liveness outside the API prefix', async () => {
    app = await bootstrapApi({ env, listen: false })
    await request(app.getHttpServer()).get('/health/live').expect(200).expect(({ body }) => {
      expect(body).toEqual({ status: 'ok' })
    })
    await request(app.getHttpServer()).get('/api/v1/health/live').expect(404)
  })

  it('keeps readiness outside the API prefix', async () => {
    app = await bootstrapApi({ env, listen: false })
    await request(app.getHttpServer()).get('/health/ready').expect(200)
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(404)
  })
})
