import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { bootstrapApi } from './bootstrap.js'

const env = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

describe('bootstrapApi trusted client boundary', () => {
  let app: INestApplication | undefined

  afterEach(async () => app?.close())

  async function installProbe(trustProxy: boolean) {
    app = await bootstrapApi({
      env: { ...env, TRUST_PROXY: String(trustProxy) },
      listen: false,
      configureExpress: (expressApp) => {
        expressApp.get('/client-ip-probe', (probeRequest, response) => {
          response.json({ ip: probeRequest.ip, ips: probeRequest.ips })
        })
      },
    })
  }

  it('uses the socket peer when proxy trust is disabled', async () => {
    await installProbe(false)

    await request(app!.getHttpServer())
      .get('/client-ip-probe')
      .set('X-Forwarded-For', '198.51.100.77')
      .expect(200)
      .expect(({ body }) => {
        expect(body.ip).not.toBe('198.51.100.77')
        expect(body.ips).toEqual([])
      })
  })

  it('uses only the adjacent proxy observation when one-hop trust is enabled', async () => {
    await installProbe(true)

    await request(app!.getHttpServer())
      .get('/client-ip-probe')
      .set('X-Forwarded-For', '198.51.100.77, 203.0.113.42')
      .expect(200)
      .expect(({ body }) => {
        expect(body.ip).toBe('203.0.113.42')
        expect(body.ips).toEqual(['203.0.113.42'])
        expect(body.ip).not.toBe('198.51.100.77')
      })
  })
})
