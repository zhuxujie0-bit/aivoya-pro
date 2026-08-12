import {
  buyerDiscoveryRequestPayloadSchema,
  type BuyerDiscoveryRequestPayload,
} from '@aivoya/contracts'

import type { Prisma } from '../generated/prisma/client.js'
import { canonicalValueHash } from '../idempotency/canonical-request.js'

export type DiscoveryRequestStoreErrorCode =
  | 'DISCOVERY_REQUEST_SCOPE_MISMATCH'
  | 'DISCOVERY_REQUEST_NOT_FOUND'
  | 'DISCOVERY_REQUEST_JOB_MISMATCH'
  | 'DISCOVERY_REQUEST_CONFLICT'

export class DiscoveryRequestStoreError extends Error {
  constructor(readonly code: DiscoveryRequestStoreErrorCode) {
    super(code)
    this.name = 'DiscoveryRequestStoreError'
  }
}

export type BuyerDiscoveryRequestRecord = Readonly<{
  id: string
  tenantId: string
  backgroundJobId: string
  requestedById: string
  requestFingerprint: string
  payload: BuyerDiscoveryRequestPayload
  createdAt: Date
}>

export class DiscoveryRequestStore {
  async create(tx: Prisma.TransactionClient, input: {
    id: string
    tenantId: string
    backgroundJobId: string
    requestedById: string
    payload: BuyerDiscoveryRequestPayload
  }): Promise<BuyerDiscoveryRequestRecord> {
    const payload = buyerDiscoveryRequestPayloadSchema.parse(input.payload)
    if (payload.tenantId !== input.tenantId) {
      throw new DiscoveryRequestStoreError('DISCOVERY_REQUEST_SCOPE_MISMATCH')
    }
    const row = await tx.buyerDiscoveryRequest.create({ data: {
      id: input.id,
      tenantId: input.tenantId,
      backgroundJobId: input.backgroundJobId,
      requestedById: input.requestedById,
      schemaVersion: payload.schemaVersion,
      requestFingerprint: canonicalValueHash(payload),
      productQualificationProfileVersion: payload.productProfile.version,
      productQualificationProfileFingerprint: payload.productProfile.fingerprint,
      searchStrategyVersion: payload.searchStrategy.version,
      searchStrategyFingerprint: payload.searchStrategy.fingerprint,
      requestedAt: new Date(payload.requestedAt),
      providerPlan: payload.providerRequests as Prisma.InputJsonValue,
      ...(payload.tradeTimeline ? { tradeTimeline: payload.tradeTimeline } : {}),
    } })
    return hydrate(row)
  }

  async findById(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; discoveryRequestId: string },
  ): Promise<BuyerDiscoveryRequestRecord | null> {
    const row = await tx.buyerDiscoveryRequest.findFirst({
      where: { tenantId: input.tenantId, id: input.discoveryRequestId },
    })
    return row ? hydrate(row) : null
  }

  async getForExecution(
    tx: Prisma.TransactionClient,
    input: { tenantId: string; discoveryRequestId: string; backgroundJobId: string },
  ): Promise<BuyerDiscoveryRequestRecord> {
    const request = await this.findById(tx, input)
    if (!request) throw new DiscoveryRequestStoreError('DISCOVERY_REQUEST_NOT_FOUND')
    if (request.backgroundJobId !== input.backgroundJobId) {
      throw new DiscoveryRequestStoreError('DISCOVERY_REQUEST_JOB_MISMATCH')
    }
    return request
  }
}

function hydrate(row: {
  id: string
  tenantId: string
  backgroundJobId: string
  requestedById: string
  schemaVersion: string
  requestFingerprint: string
  productQualificationProfileVersion: string
  productQualificationProfileFingerprint: string
  searchStrategyVersion: string
  searchStrategyFingerprint: string
  requestedAt: Date
  providerPlan: unknown
  tradeTimeline: unknown
  createdAt: Date
}): BuyerDiscoveryRequestRecord {
  const payload = buyerDiscoveryRequestPayloadSchema.parse({
    schemaVersion: row.schemaVersion,
    tenantId: row.tenantId,
    requestedAt: row.requestedAt.toISOString(),
    productProfile: {
      version: row.productQualificationProfileVersion,
      fingerprint: row.productQualificationProfileFingerprint,
    },
    searchStrategy: {
      version: row.searchStrategyVersion,
      fingerprint: row.searchStrategyFingerprint,
    },
    providerRequests: row.providerPlan,
    ...(row.tradeTimeline === null ? {} : { tradeTimeline: row.tradeTimeline }),
  })
  if (canonicalValueHash(payload) !== row.requestFingerprint) {
    throw new DiscoveryRequestStoreError('DISCOVERY_REQUEST_CONFLICT')
  }
  return {
    id: row.id,
    tenantId: row.tenantId,
    backgroundJobId: row.backgroundJobId,
    requestedById: row.requestedById,
    requestFingerprint: row.requestFingerprint,
    payload,
    createdAt: row.createdAt,
  }
}
