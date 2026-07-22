import { describe, expect, it } from 'vitest'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import { AppModule } from './app.module.js'
import { APP_LOGGER, HttpLoggingInterceptor } from './common/http-logging.interceptor.js'

describe('AppModule logging', () => {
  it('provides one application logger to the HTTP logging interceptor', async () => {
    const config = loadNodeConfig({
      DATABASE_URL: 'postgresql://localhost/aivoya',
      REDIS_URL: 'redis://localhost:6379',
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      LOG_LEVEL: 'error',
    }, 'api')
    const module = await Test.createTestingModule({ imports: [AppModule.register(config)] }).compile()

    expect(module.get(APP_LOGGER)).toBeDefined()
    expect(module.get(HttpLoggingInterceptor)).toBeInstanceOf(HttpLoggingInterceptor)
    await module.close()
  })
})
