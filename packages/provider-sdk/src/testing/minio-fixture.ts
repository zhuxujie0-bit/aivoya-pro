import { randomUUID } from 'node:crypto'

import {
  CreateBucketCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3'
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers'

const MINIO_IMAGE = 'minio/minio:RELEASE.2025-07-23T15-54-02Z'
const MINIO_PORT = 9000

export interface MinioFixture {
  readonly bucket: string
  readonly endpoint: string
  readonly region: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly clientConfig: S3ClientConfig
  stop(): Promise<void>
}

export async function startMinioFixture(): Promise<MinioFixture> {
  const accessKeyId = `aivoya${randomUUID().replaceAll('-', '').slice(0, 12)}`
  const secretAccessKey = `test-${randomUUID()}-${randomUUID()}`
  let container: StartedTestContainer | undefined
  try {
    container = await new GenericContainer(MINIO_IMAGE)
      .withCommand(['server', '/data', '--console-address', ':9001'])
      .withEnvironment({ MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey })
      .withExposedPorts(MINIO_PORT)
      .withWaitStrategy(Wait.forHttp('/minio/health/ready', MINIO_PORT))
      .withStartupTimeout(60_000)
      .start()
    const endpoint = `http://${container.getHost()}:${container.getMappedPort(MINIO_PORT)}`
    const region = 'us-east-1'
    const clientConfig: S3ClientConfig = {
      endpoint,
      region,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    }
    const bucket = `aivoya-test-${randomUUID()}`
    const client = new S3Client(clientConfig)
    await client.send(new CreateBucketCommand({ Bucket: bucket }))
    client.destroy()
    return {
      bucket,
      endpoint,
      region,
      accessKeyId,
      secretAccessKey,
      clientConfig,
      stop: async () => { await container?.stop() },
    }
  } catch (error) {
    await container?.stop()
    throw error
  }
}
