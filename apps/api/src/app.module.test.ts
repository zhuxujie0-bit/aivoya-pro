import { describe, expect, it } from 'vitest'
import { Test } from '@nestjs/testing'
import { loadNodeConfig } from '@aivoya/config'
import { AppModule } from './app.module.js'
import { APP_LOGGER, HttpLoggingInterceptor } from './common/http-logging.interceptor.js'
import { UploadsModule } from './uploads/uploads.module.js'
import { AgentRunReadsModule } from './agent-runs/agent-run-reads.module.js'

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

  it('registers the complete Phase 1 API graph when storage is enabled', async () => {
    const config = loadNodeConfig({
      DATABASE_URL: 'postgresql://localhost/aivoya',
      REDIS_URL: 'redis://localhost:6379',
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      LOG_LEVEL: 'error',
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'test',
      S3_SECRET_ACCESS_KEY: 'test-secret',
      S3_BUCKET: 'aivoya-test',
    }, 'api')
    const module = await Test.createTestingModule({ imports: [AppModule.register(config)] }).compile()

    expect(module).toBeDefined()
    const modules = (module as unknown as {
      container: { getModules(): Map<string, { metatype: unknown }> }
    }).container.getModules()
    expect([...modules.values()].filter(({ metatype }) => metatype === UploadsModule)).toHaveLength(1)
    await module.close()
  })

  it('registers the Agent run read graph when storage is disabled', async () => {
    const config = loadNodeConfig({
      DATABASE_URL: 'postgresql://localhost/aivoya',
      REDIS_URL: 'redis://localhost:6379',
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      LOG_LEVEL: 'error',
    }, 'api')
    const module = await Test.createTestingModule({ imports: [AppModule.register(config)] }).compile()

    const modules = (module as unknown as {
      container: { getModules(): Map<string, { metatype: unknown }> }
    }).container.getModules()
    expect([...modules.values()].filter(({ metatype }) => metatype === AgentRunReadsModule)).toHaveLength(1)
    await module.close()
  })
})
