import { jobViewSchema, type JobView } from '@aivoya/contracts'
import type { Prisma } from '../generated/prisma/client.js'
import { EventStore } from '../events/event-store.js'
import { OutboxStore } from '../outbox/outbox-store.js'

export type CreateEchoJobInput = Readonly<{
  jobId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  businessKey: string
  text: string
  maxAttempts: number
}>

export class JobStore {
  constructor(
    private readonly outbox: OutboxStore,
    private readonly events: EventStore,
  ) {}

  async createEchoJob(tx: Prisma.TransactionClient, input: CreateEchoJobInput) {
    const job = await tx.backgroundJob.create({
      data: {
        id: input.jobId,
        tenantId: input.tenantId,
        type: 'system.test.echo.v1',
        businessKey: input.businessKey,
        status: 'ACCEPTED',
        requestedById: input.actorId,
        requestId: input.requestId,
        correlationId: input.correlationId,
        input: { text: input.text },
        maxAttempts: input.maxAttempts,
      },
    })
    await this.outbox.enqueue(tx, {
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      eventType: 'system.test.echo.v1',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      dedupeKey: `job:${job.id}:0`,
      internalPayload: {
        jobId: job.id,
        tenantId: input.tenantId,
        generation: 0,
        type: 'system.test.echo.v1',
        schemaVersion: 1,
      },
      publicPayload: {},
    })
    await this.events.append(tx, {
      tenantId: input.tenantId,
      visibility: 'TENANT',
      name: 'job.accepted',
      schemaVersion: 1,
      aggregateType: 'background_job',
      aggregateId: job.id,
      resourceVersion: 0,
      publicPayload: { jobId: job.id, type: job.type, status: job.status },
      requestId: input.requestId,
      correlationId: input.correlationId,
      actorId: input.actorId,
      occurredAt: job.createdAt,
    })
    return job
  }

  async getView(tx: Prisma.TransactionClient, id: string): Promise<JobView> {
    const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id } })
    return jobViewSchema.parse({
      id: job.id,
      type: job.type,
      status: job.status,
      generation: job.generation,
      attempts: job.attemptCount,
      progress: job.progress,
      result: job.result,
      errorCode: job.errorCode,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    })
  }
}
