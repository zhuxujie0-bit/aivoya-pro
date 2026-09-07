import type { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it, vi } from 'vitest'

import { createFactoryTourSourceSigner } from './source-signer.js'

const signingDate = new Date('2026-09-01T08:00:00.000Z')
const signal = new AbortController().signal

function storage(publicEndpoint: string | undefined = 'https://media.example.com') {
  return {
    endpoint: 'http://127.0.0.1:9000',
    publicEndpoint,
    region: 'us-east-1',
    accessKeyId: 'access-key',
    secretAccessKey: 'secret-key',
    bucket: 'aivoya',
    forcePathStyle: true,
  }
}

describe('FACTORY_TOUR public source signer', () => {
  it('signs the tenant-authorized object against the public endpoint with a stable signing date', async () => {
    const signUrl = vi.fn(async (
      _client: S3Client,
      command: GetObjectCommand,
      options: { expiresIn: number; signingDate: Date },
    ) => {
      expect(command.input).toEqual({ Bucket: 'aivoya', Key: 'products/front.png' })
      expect(options).toEqual({ expiresIn: 600, signingDate })
      return 'https://media.example.com/aivoya/products/front.png?stable-signature=1'
    })
    const signer = createFactoryTourSourceSigner(storage(), { signUrl })

    await expect(signer({
      objectKey: 'products/front.png', signingDate, expiresInSeconds: 600, signal,
    })).resolves.toEqual({
      url: 'https://media.example.com/aivoya/products/front.png?stable-signature=1',
    })
    expect(signUrl).toHaveBeenCalledTimes(1)
  })

  it('fails closed without a public HTTPS storage endpoint before signing', async () => {
    const signUrl = vi.fn()
    const signer = createFactoryTourSourceSigner({ ...storage(), publicEndpoint: undefined }, { signUrl })

    await expect(signer({
      objectKey: 'products/front.png', signingDate, expiresInSeconds: 600, signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED', retryable: false })
    expect(signUrl).not.toHaveBeenCalled()
  })

  it('rejects invalid object keys, expired signing inputs, and aborted work without signing', async () => {
    const signUrl = vi.fn()
    const signer = createFactoryTourSourceSigner(storage(), { signUrl })
    const controller = new AbortController()
    controller.abort()

    await expect(signer({
      objectKey: '', signingDate, expiresInSeconds: 600, signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_SOURCE_SIGNING_INVALID' })
    await expect(signer({
      objectKey: 'products/front.png', signingDate: new Date('invalid'), expiresInSeconds: 600, signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_SOURCE_SIGNING_INVALID' })
    await expect(signer({
      objectKey: 'products/front.png', signingDate, expiresInSeconds: 600, signal: controller.signal,
    })).rejects.toMatchObject({ code: 'AIVO_FACTORY_TOUR_ABORTED', retryable: true })
    expect(signUrl).not.toHaveBeenCalled()
  })
})
