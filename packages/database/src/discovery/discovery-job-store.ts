import {
  buyerDiscoveryRequestPayloadSchema,
  type BuyerDiscoveryRequestPayload,
} from '@aivoya/contracts'

import type { Prisma } from '../generated/prisma/client.js'
import { canonicalValueHash } from '../idempotency/canonical-request.js'
import { JobStore } from '../jobs/job-store.js'
import {
  DiscoveryRequestStore,
  DiscoveryRequestStoreError,
} from './discovery-request-store.js'

export type DiscoveryJobStoreErrorCode = 'DISCOVERY_REQUEST_CONFLICT'

export class DiscoveryJobStoreError extends Error {
  constructor(readonly code: DiscoveryJobStoreErrorCode) {
    super(code)
    this.name = 'DiscoveryJobStoreError'
  }
}

export type CreateDiscoveryJobInput = Readonly<{
  jobId: string
  discoveryRequestId: string
  tenantId: string
  actorId: string
  requestId: string
  correlationId: string
  maxAttempts: number
  payload: BuyerDiscoveryRequestPayload
}>

export class DiscoveryJobStore {
  constructor(
    private readonly jobs: JobStore,
    private readonly requests: DiscoveryRequestStore = new DiscoveryRequestStore(),
  ) {}

  async createDiscoveryJob(
    tx: Prisma.TransactionClient,
    input: CreateDiscoveryJobInput,
    beforeCreate: () => Promise<void> = async () => undefined,
  ) {
    const payload = buyerDiscoveryRequestPayloadSchema.parse(input.payload)
    if (payload.tenantId !== input.tenantId) {
      throw new DiscoveryRequestStoreError('DISCOVERY_REQUEST_SCOPE_MISMATCH')
    }
    const businessKey = `buyer-discovery-request:${input.discoveryRequestId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.tenantId}:${businessKey}`}, ${0n}))`
    const existingRequest = await this.requests.findById(tx, {
      tenantId: input.tenantId,
      discoveryRequestId: input.discoveryRequestId,
    })
    if (existingRequest) {
      if (existingRequest.requestedById !== input.actorId
        || existingRequest.requestFingerprint !== canonicalValueHash(payload)) {
        throw new DiscoveryJobStoreError('DISCOVERY_REQUEST_CONFLICT')
      }
      const existingJob = await tx.backgroundJob.findUnique({ where: { id: existingRequest.backgroundJobId } })
      if (!existingJob) throw new DiscoveryJobStoreError('DISCOVERY_REQUEST_CONFLICT')
      return { created: false as const, request: existingRequest, job: existingJob }
    }
    await beforeCreate()
    const job = await this.jobs.createBuyerDiscoveryJob(tx, { ...input, businessKey })
    const request = await this.requests.create(tx, {
      id: input.discoveryRequestId,
      tenantId: input.tenantId,
      backgroundJobId: job.id,
      requestedById: input.actorId,
      payload,
    })
    return { created: true as const, request, job }
  }
}
