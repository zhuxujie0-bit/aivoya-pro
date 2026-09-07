import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { NodeConfig } from '@aivoya/config'

export type FixedContentAssetObjectStorePort = Readonly<{
  put(input: Readonly<{
    tenantId: string
    jobId: string
    artifactKey: string
    content: Uint8Array
    mimeType: string
  }>): Promise<Readonly<{ objectKey: string; storageProvider: 's3-compatible' }>>
  get(input: Readonly<{ objectKey: string; signal: AbortSignal }>): Promise<Uint8Array>
}>

/**
 * Minimal S3/MinIO adapter for content.asset.fixed-generation.v1. Uses the same bucket/credential
 * wiring and the same objectKey namespace convention (`content-assets/<tenantId>/<jobId>/<key>`) as
 * apps/worker/src/content-assets/runtime/object-store.ts (that file's `createContentAssetObjectStore`
 * is the one the brochure pipeline uses). A separate, smaller port instead of importing that one
 * directly because its `get()` requires a full brochure-pipeline ContentAssetWorkflowArtifact
 * record (artifactId/kind/locale/provenance/sources/...); fixed-generation jobs have no such row —
 * they only ever need a plain objectKey. `runtime/object-store.ts` is an existing file outside this
 * lane's ownership, so it is read for the pattern but not edited or imported.
 */
export function createFixedContentAssetObjectStore(config: NodeConfig): FixedContentAssetObjectStorePort {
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
    async put({ tenantId, jobId, artifactKey, content, mimeType }) {
      const objectKey = `content-assets/${tenantId}/${jobId}/${artifactKey}`
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: objectKey,
        Body: content,
        ContentType: mimeType,
      }))
      return { objectKey, storageProvider: 's3-compatible' }
    },
    async get({ objectKey, signal }) {
      const response = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: objectKey }),
        { abortSignal: signal },
      )
      const body = response.Body as { transformToByteArray(): Promise<Uint8Array> } | undefined
      if (!body) throw new Error('CONTENT_ASSET_OBJECT_MISSING')
      return await body.transformToByteArray()
    },
  }
}
