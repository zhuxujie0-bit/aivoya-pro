import { createHash } from 'node:crypto'
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { NodeConfig } from '@aivoya/config'

import type { ContentAssetObjectStorePort } from '../orchestration/types.js'

/**
 * Object storage adapter over S3/MinIO. Generated artifact bytes are written with a single-shot
 * PutObject (artifacts are small: PNG/HTML/PDF/JSON) under an opaque, tenant/job-scoped key;
 * reads (including the input-upload images) stream the object and drain to a Uint8Array.
 */
export function createContentAssetObjectStore(config: NodeConfig): ContentAssetObjectStorePort {
  const storage = config.storage
  const bucket = storage.bucket
  if (!storage.endpoint || !storage.region || !storage.accessKeyId || !storage.secretAccessKey) {
    throw new Error('Content asset object storage is not fully configured')
  }
  const client = new S3Client({
    endpoint: storage.endpoint,
    region: storage.region,
    forcePathStyle: storage.forcePathStyle,
    credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
  })

  return {
    async put({ execution, artifactKey, content, mimeType }) {
      const objectKey = `content-assets/${execution.tenantId}/${execution.jobId}/${artifactKey}`
      const sha256 = createHash('sha256').update(content).digest('hex')
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: content,
        ContentType: mimeType,
      }))
      return { storageProvider: 's3', objectKey, sha256, byteSize: BigInt(content.byteLength) }
    },
    async get({ artifact, signal }) {
      const response = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: artifact.objectKey }),
        { abortSignal: signal },
      )
      const body = response.Body as { transformToByteArray(): Promise<Uint8Array> } | undefined
      if (!body) throw new Error('CONTENT_ASSET_OBJECT_MISSING')
      return await body.transformToByteArray()
    },
  }
}
