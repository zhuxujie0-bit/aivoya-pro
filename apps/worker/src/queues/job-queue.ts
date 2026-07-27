import type { NodeConfig } from '@aivoya/config'
import type { JobEnvelope } from '@aivoya/contracts'
import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import { once } from 'node:events'

export type AivoyaJobQueue = Queue<JobEnvelope> & {
  readonly redisConnection: Redis
}

export function createRedisConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  })
}

export function createJobQueue(
  redisUrl: string,
  reliability: NodeConfig['reliability'],
): AivoyaJobQueue {
  const redisConnection = createRedisConnection(redisUrl)
  const queue = new Queue<JobEnvelope>('background-jobs', {
    connection: redisConnection,
    prefix: reliability.bullmqPrefix,
    defaultJobOptions: {
      attempts: reliability.jobAttempts,
      backoff: { type: 'custom' },
      removeOnComplete: { age: 24 * 60 * 60, count: 10_000 },
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 50_000 },
    },
  })
  return Object.assign(queue, { redisConnection })
}

export async function closeJobQueue(queue: AivoyaJobQueue): Promise<void> {
  const failures: unknown[] = []
  try {
    await queue.close()
  } catch (error) {
    failures.push(error)
  }
  try {
    const ended = queue.redisConnection.status === 'end'
      ? undefined
      : once(queue.redisConnection, 'end')
    if (queue.redisConnection.status === 'ready') await queue.redisConnection.quit()
    queue.redisConnection.disconnect()
    await ended
  } catch (error) {
    queue.redisConnection.disconnect()
    failures.push(error)
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, 'Job queue shutdown failed')
}
