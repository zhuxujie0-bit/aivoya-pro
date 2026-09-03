import { HeadBucketCommand } from '@aws-sdk/client-s3'
import { loadNodeConfig } from '@aivoya/config'
import { describe, expect, it, vi } from 'vitest'

import { S3StorageHealthIndicator } from './storage-health.js'
import { UploadsModule } from './uploads.module.js'

describe('S3StorageHealthIndicator', () => {
  it('checks the configured bucket and exposes only a public-endpoint category', async () => {
    const send = vi.fn(async () => ({}))
    const indicator = new S3StorageHealthIndicator(
      { send } as never,
      'private-bucket-name',
      'https://secret-storage.example.com',
    )

    await indicator.check()

    expect(send).toHaveBeenCalledWith(expect.any(HeadBucketCommand))
    expect(indicator.publicEndpoint).toBe('configured-https')
    expect(JSON.stringify(indicator)).not.toContain('secret-storage.example.com')
    expect(JSON.stringify(indicator)).not.toContain('private-bucket-name')
  })

  it('reports an omitted public endpoint without inventing a value', () => {
    const indicator = new S3StorageHealthIndicator({ send: vi.fn() } as never, 'bucket', undefined)
    expect(indicator.publicEndpoint).toBe('not-configured')
  })

  it('defensively refuses an unsafe production public endpoint during module registration', () => {
    const config = loadNodeConfig({
      NODE_ENV: 'test',
      APP_ENV: 'test',
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:5432/unused',
      REDIS_URL: 'redis://127.0.0.1:6379',
      WEB_ORIGIN: 'http://127.0.0.1:3344',
      PHASE_ONE_ENABLED: 'true',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'unused',
      S3_SECRET_ACCESS_KEY: 'unused',
      S3_BUCKET: 'aivoya',
    }, 'api')
    const unsafe = {
      ...config,
      nodeEnv: 'production' as const,
      storage: { ...config.storage, publicEndpoint: 'http://127.0.0.1:9000' },
    }

    expect(() => UploadsModule.register(unsafe)).toThrow('S3_PUBLIC_ENDPOINT')
  })
})
