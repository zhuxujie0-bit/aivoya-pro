import { describe, expect, it } from 'vitest'
import { loadNodeConfig } from './node-config.js'

const base = {
  NODE_ENV: 'development',
  APP_ENV: 'development',
  DATABASE_URL: 'postgresql://aivoya_app:dev-only@127.0.0.1:5432/aivoya',
  REDIS_URL: 'redis://127.0.0.1:6379',
  WEB_ORIGIN: 'http://127.0.0.1:3344',
}

describe('loadNodeConfig', () => {
  it('selects fixed service ports', () => {
    expect(loadNodeConfig(base, 'api').port).toBe(3355)
    expect(loadNodeConfig(base, 'worker').port).toBeUndefined()
  })

  it('refuses an API port other than 3355', () => {
    expect(() => loadNodeConfig({ ...base, PORT: '3344' }, 'api')).toThrow(/3355/)
  })

  it('refuses dangerous production development login', () => {
    expect(() => loadNodeConfig({ ...base, NODE_ENV: 'production', APP_ENV: 'production', DEV_LOGIN_ENABLED: 'true' }, 'api')).toThrow(/DEV_LOGIN_ENABLED/)
  })

  it('provides privacy-safe proxy and Sentry defaults', () => {
    const config = loadNodeConfig(base, 'api')
    expect(config.trustProxy).toBe(false)
    expect(config.sentry).toEqual({ dsn: undefined, environment: 'development', release: '0.0.0', tracesSampleRate: 0 })
  })
})
