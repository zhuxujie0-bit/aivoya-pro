import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { NodeConfig } from '@aivoya/config'

import { AivoStoryboardVideoProviderError } from './aivo-video-provider.js'
import type { FactoryTourSourceSigner } from './index.js'

type SourceSignUrl = (
  client: S3Client,
  command: GetObjectCommand,
  options: Readonly<{ expiresIn: number; signingDate: Date }>,
) => Promise<string>

export function createFactoryTourSourceSigner(
  storage: NodeConfig['storage'],
  dependencies: Readonly<{ signUrl?: SourceSignUrl }> = {},
): FactoryTourSourceSigner {
  const signUrl = dependencies.signUrl ?? getSignedUrl
  let signerClient: S3Client | undefined

  return async ({ objectKey, signingDate, expiresInSeconds, signal }) => {
    if (signal.aborted) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_ABORTED', true)
    }
    if (!objectKey.trim() || objectKey.length > 2_048 || Number.isNaN(signingDate.getTime())
      || !Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 3_600) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_SOURCE_SIGNING_INVALID', false)
    }
    if (!isPublicHttpsEndpoint(storage.publicEndpoint)
      || !storage.region || !storage.accessKeyId || !storage.secretAccessKey || !storage.bucket) {
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_PUBLIC_STORAGE_NOT_CONFIGURED', false)
    }
    signerClient ??= new S3Client({
      endpoint: storage.publicEndpoint,
      region: storage.region,
      forcePathStyle: storage.forcePathStyle,
      credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
    })
    try {
      const url = await signUrl(
        signerClient,
        new GetObjectCommand({ Bucket: storage.bucket, Key: objectKey }),
        { expiresIn: expiresInSeconds, signingDate },
      )
      return { url }
    } catch {
      if (signal.aborted) {
        throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_ABORTED', true)
      }
      throw new AivoStoryboardVideoProviderError('AIVO_FACTORY_TOUR_SOURCE_SIGNING_FAILED', true)
    }
  }
}

function isPublicHttpsEndpoint(value: string | undefined): value is string {
  try {
    if (!value) return false
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && Boolean(url.hostname)
  } catch {
    return false
  }
}
