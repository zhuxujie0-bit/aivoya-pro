import type { Prisma } from '../generated/prisma/client.js'
import { JobStore } from '../jobs/job-store.js'

export type DiscoveryJobStoreErrorCode = 'DISCOVERY_RUN_NOT_FOUND'

export class DiscoveryJobStoreError extends Error {
  constructor(readonly code: DiscoveryJobStoreErrorCode) {
    super(code)
    this.name = 'DiscoveryJobStoreError'
  }
}

export type CreateDiscoveryJobInput = Readonly<{
  jobId: string
  discoveryRunId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  maxAttempts: number
}>

export class DiscoveryJobStore {
  constructor(private readonly jobs: JobStore) {}

  async createDiscoveryJob(
    tx: Prisma.TransactionClient,
    input: CreateDiscoveryJobInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    const businessKey = `buyer-discovery:${input.discoveryRunId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${businessKey}`}, ${0n}))`
    const run = await tx.buyerDiscoveryRun.findFirst({
      where: { tenantId: input.tenantId, id: input.discoveryRunId }, select: { id: true },
    })
    if (!run) throw new DiscoveryJobStoreError('DISCOVERY_RUN_NOT_FOUND')
    const existing = await tx.backgroundJob.findUnique({
      where: { tenantId_type_businessKey: { tenantId: input.tenantId, type: 'buyer.discovery.v1', businessKey } },
    })
    if (existing) return { created: false as const, job: existing }
    await beforeCreate()
    const job = await this.jobs.createBuyerDiscoveryJob(tx, { ...input, businessKey })
    return { created: true as const, job }
  }
}
