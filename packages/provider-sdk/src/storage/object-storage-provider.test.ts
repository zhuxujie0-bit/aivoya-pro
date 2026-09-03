import { describe, expect, it } from 'vitest'

import { tenantUploadObjectKey } from './object-key.js'
import { StorageProviderError } from './object-storage-provider.js'
import { S3ObjectStorageProvider } from './s3-object-storage-provider.js'

const TENANT_ID = '00000000-0000-4000-8000-000000000001'
const UPLOAD_ID = '00000000-0000-4000-8000-000000000002'

describe('tenantUploadObjectKey', () => {
  it('keeps every upload under a server-owned tenant prefix', () => {
    expect(tenantUploadObjectKey(TENANT_ID, UPLOAD_ID, '../../secret.pdf')).toBe(
      `tenants/${TENANT_ID}/uploads/${UPLOAD_ID}/secret.pdf`,
    )
    expect(() => tenantUploadObjectKey(TENANT_ID, UPLOAD_ID, '\u0000bad')).toThrow(/control/)
  })
})

describe('S3ObjectStorageProvider', () => {
  it('scopes multipart commands and signed URLs to the exact persisted key', async () => {
    const commands: Array<{ name: string; input: unknown; signal: AbortSignal | undefined }> = []
    const stream = new ReadableStream<Uint8Array>()
    const client = {
      send: async (command: { constructor: { name: string }; input: unknown }, options?: { abortSignal?: AbortSignal }) => {
        commands.push({ name: command.constructor.name, input: command.input, signal: options?.abortSignal })
        if (command.constructor.name === 'CreateMultipartUploadCommand') return { UploadId: 'provider-upload' }
        if (command.constructor.name === 'HeadObjectCommand') return { ContentLength: 42, ETag: 'etag', ContentType: 'application/pdf' }
        if (command.constructor.name === 'GetObjectCommand') return { Body: stream }
        return {}
      },
    }
    const signed: unknown[] = []
    const provider = new S3ObjectStorageProvider({
      client: client as never,
      bucket: 'aivoya',
      now: () => new Date('2026-07-22T00:00:00.000Z'),
      signUrl: async (_client, command, options) => {
        signed.push({ name: command.constructor.name, input: command.input, options })
        return 'https://signed.invalid'
      },
    })
    const controller = new AbortController()
    const context = { tenantId: TENANT_ID, requestId: UPLOAD_ID, signal: controller.signal }
    const key = tenantUploadObjectKey(TENANT_ID, UPLOAD_ID, 'source.pdf')
    const handle = await provider.createMultipart({ key, contentType: 'application/pdf' }, context)
    await expect(provider.signPart({ ...handle, partNumber: 1, expiresInSeconds: 600 }, context)).resolves.toEqual({
      url: 'https://signed.invalid', expiresAt: new Date('2026-07-22T00:10:00.000Z'),
    })
    await expect(provider.completeMultipart({ ...handle, parts: [{ partNumber: 1, etag: 'part-etag' }] }, context))
      .resolves.toMatchObject({ key, size: 42n })
    await expect(provider.getObject({ key }, context)).resolves.toBe(stream)
    await expect(provider.putObject?.({
      key: 'derived-asset', body: Uint8Array.of(1, 2, 3), contentType: 'image/jpeg', metadata: { assetSha256: 'a'.repeat(64) },
    }, context)).resolves.toMatchObject({ key: 'derived-asset', size: 42n })
    await provider.abortMultipart(handle, context)
    await provider.deleteObject({ key }, context)

    expect(commands.every(({ signal }) => signal === controller.signal)).toBe(true)
    expect(JSON.stringify([...commands, ...signed])).toContain(key)
    expect(commands.find(({ name, input }) => name === 'PutObjectCommand' && JSON.stringify(input).includes('derived-asset'))).toBeTruthy()
    expect(signed).toMatchObject([{ name: 'UploadPartCommand', options: { expiresIn: 600 } }])
  })

  it('propagates cancellation and maps stable provider errors', async () => {
    const provider = new S3ObjectStorageProvider({
      client: { send: async () => { throw Object.assign(new Error('missing'), { name: 'NoSuchKey' }) } } as never,
      bucket: 'aivoya',
    })
    const active = { tenantId: TENANT_ID, requestId: UPLOAD_ID, signal: new AbortController().signal }
    await expect(provider.headObject({ key: 'missing' }, active)).rejects.toMatchObject({
      code: 'STORAGE_NOT_FOUND', retryable: false,
    })

    const aborted = new AbortController()
    aborted.abort()
    await expect(provider.deleteObject({ key: 'x' }, { ...active, signal: aborted.signal })).rejects.toBeInstanceOf(StorageProviderError)
    await expect(provider.deleteObject({ key: 'x' }, { ...active, signal: aborted.signal })).rejects.toMatchObject({
      code: 'STORAGE_ABORTED', retryable: false,
    })
  })
})
