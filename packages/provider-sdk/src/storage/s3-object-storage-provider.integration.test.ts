import { createHash, randomUUID } from 'node:crypto'

import { S3Client } from '@aws-sdk/client-s3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { startMinioFixture, type MinioFixture } from '../testing/minio-fixture.js'
import { S3ObjectStorageProvider } from './s3-object-storage-provider.js'

describe('S3ObjectStorageProvider with real MinIO', () => {
  let fixture: MinioFixture
  let provider: S3ObjectStorageProvider
  const signal = new AbortController().signal
  const context = { tenantId: randomUUID(), requestId: randomUUID(), signal }

  beforeAll(async () => {
    fixture = await startMinioFixture()
    provider = new S3ObjectStorageProvider({
      client: new S3Client(fixture.clientConfig),
      bucket: fixture.bucket,
    })
  })

  afterAll(async () => fixture?.stop())

  it('completes, streams, signs, aborts, and deletes multipart objects', async () => {
    const key = `tenants/${context.tenantId}/uploads/${randomUUID()}/manual.bin`
    const first = new Uint8Array(5 * 1024 * 1024).fill(0x61)
    const second = new TextEncoder().encode('real-minio-tail')
    const handle = await provider.createMultipart({
      key,
      contentType: 'application/octet-stream',
      metadata: { tenantId: context.tenantId },
    }, context)

    const parts = []
    for (const [index, bytes] of [first, second].entries()) {
      const signed = await provider.signPart({ ...handle, partNumber: index + 1, expiresInSeconds: 60 }, context)
      const uploaded = await fetch(signed.url, { method: 'PUT', body: new Blob([bytes]) })
      expect(uploaded.ok).toBe(true)
      parts.push({ partNumber: index + 1, etag: uploaded.headers.get('etag')! })
    }

    const completed = await provider.completeMultipart({ ...handle, parts }, context)
    expect(completed).toMatchObject({ key, size: BigInt(first.length + second.length) })
    expect(completed.metadata).toMatchObject({ tenantid: context.tenantId })

    const downloaded = new Uint8Array(await new Response(await provider.getObject({ key }, context)).arrayBuffer())
    expect(createHash('sha256').update(downloaded).digest('hex')).toBe(
      createHash('sha256').update(first).update(second).digest('hex'),
    )
    const signedDownload = await provider.signDownload({ key, expiresInSeconds: 60, filename: 'manual.bin' }, context)
    expect((await (await fetch(signedDownload.url)).arrayBuffer()).byteLength).toBe(first.length + second.length)

    // 回归：disposition 省略时必须仍是 attachment（向后兼容既有下载调用方），显式 inline
    // 必须真的让 MinIO 返回 Content-Disposition: inline——这是「预览用签名 URL 不能触发浏览器下载」
    // 这条产品要求在对象存储层面的唯一保证点，前端/网关都只是转发这个响应头。
    const defaultDisposition = await provider.signDownload({ key, expiresInSeconds: 60, filename: 'manual.bin' }, context)
    const defaultResponse = await fetch(defaultDisposition.url)
    expect(defaultResponse.headers.get('content-disposition')).toMatch(/^attachment;/)

    const inlineDisposition = await provider.signDownload(
      { key, expiresInSeconds: 60, filename: 'manual.bin', disposition: 'inline' }, context,
    )
    const inlineResponse = await fetch(inlineDisposition.url)
    expect(inlineResponse.headers.get('content-disposition')).toMatch(/^inline;/)

    const abandoned = await provider.createMultipart({
      key: `${key}.abandoned`, contentType: 'application/octet-stream',
    }, context)
    await provider.abortMultipart(abandoned, context)
    await expect(provider.completeMultipart({
      ...abandoned,
      parts: [{ partNumber: 1, etag: '"missing-part"' }],
    }, context)).rejects.toMatchObject({ code: 'STORAGE_UPLOAD_NOT_FOUND' })

    await provider.deleteObject({ key }, context)
    await expect(provider.headObject({ key }, context)).rejects.toMatchObject({ code: 'STORAGE_NOT_FOUND' })
  })
})
