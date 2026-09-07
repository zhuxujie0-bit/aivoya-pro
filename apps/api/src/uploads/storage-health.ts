import { HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3'
import { classifyS3PublicEndpoint, type S3PublicEndpointCategory } from '@aivoya/config'

export const STORAGE_HEALTH_INDICATOR = Symbol.for('aivoya.storage-health-indicator')

export interface StorageHealthIndicator {
  readonly publicEndpoint: S3PublicEndpointCategory
  check(): Promise<void>
}

export class S3StorageHealthIndicator implements StorageHealthIndicator {
  readonly publicEndpoint: S3PublicEndpointCategory
  readonly #client: Pick<S3Client, 'send'>
  readonly #bucket: string

  constructor(
    client: Pick<S3Client, 'send'>,
    bucket: string,
    publicEndpoint: string | undefined,
  ) {
    this.#client = client
    this.#bucket = bucket
    this.publicEndpoint = classifyS3PublicEndpoint(publicEndpoint)
  }

  async check(): Promise<void> {
    await this.#client.send(new HeadBucketCommand({ Bucket: this.#bucket }))
  }
}
