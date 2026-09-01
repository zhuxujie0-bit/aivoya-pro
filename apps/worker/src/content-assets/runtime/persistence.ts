import { randomUUID } from 'node:crypto'
import type { NodeConfig } from '@aivoya/config'
import {
  ContentAssetWorkflowStore,
  EventStore,
  OutboxStore,
  withTenantTransaction,
  type Prisma,
} from '@aivoya/database'

import type { ContentAssetWorkflowPersistencePort } from '../orchestration/types.js'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'

/**
 * Real persistence adapter: the DB store methods take a Prisma.TransactionClient as their first
 * argument, so every port call opens a tenant-scoped transaction (RLS via app.tenant_id/app.actor_id).
 * getArtifacts is derived from getView().artifacts (the store has no standalone list method).
 */
export function createContentAssetPersistence(config: NodeConfig): ContentAssetWorkflowPersistencePort {
  const reliable = config.reliability
  const store = new ContentAssetWorkflowStore(
    new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    }),
    new EventStore(),
  )

  const run = <T>(tenantId: string, callback: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
    withTenantTransaction({ tenantId, actorId: SYSTEM_ACTOR_ID, requestId: randomUUID() }, callback)

  return {
    getCheckpoint: (input) => run(input.tenantId, (tx) => store.getCheckpoint(tx, input)),
    startCheckpoint: (input) => run(input.tenantId, (tx) => store.startCheckpoint(tx, input)),
    recordProviderOperation: (input) => run(input.tenantId, (tx) => store.recordProviderOperation(tx, input)),
    markSubmissionUnknown: (input) => run(input.tenantId, (tx) => store.markSubmissionUnknown(tx, input)),
    recordRecoveredProviderOperation: (input) =>
      run(input.tenantId, (tx) => store.recordRecoveredProviderOperation(tx, input)),
    completeCheckpoint: (input) => run(input.tenantId, (tx) => store.completeCheckpoint(tx, input)),
    failCheckpoint: (input) => run(input.tenantId, (tx) => store.failCheckpoint(tx, input)),
    findReusableProviderRequest: (input) =>
      run(input.tenantId, (tx) => store.findReusableProviderRequest(tx, input)),
    getArtifacts: (input) =>
      run(input.tenantId, async (tx) => (await store.getView(tx, input.jobId)).artifacts),
    appendArtifact: (input) => run(input.tenantId, (tx) => store.appendArtifact(tx, input)),
    buildSuccessResult: (input) => run(input.tenantId, (tx) => store.buildSuccessResult(tx, input)),
  }
}
