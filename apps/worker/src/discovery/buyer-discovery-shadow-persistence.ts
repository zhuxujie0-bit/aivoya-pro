import {
  DiscoveryStore,
  withTenantTransaction,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'

import type {
  DiscoveryShadowPersistenceInput,
  DiscoveryShadowPersistencePort,
} from './buyer-discovery-shadow-orchestrator.js'

export class DiscoveryShadowPersistenceError extends Error {
  readonly code = 'DISCOVERY_PERSISTENCE_SCOPE_MISMATCH'

  constructor() {
    super('DISCOVERY_PERSISTENCE_SCOPE_MISMATCH')
    this.name = 'DiscoveryShadowPersistenceError'
  }
}

export interface DiscoveryTenantTransactionRunner {
  <T>(
    context: TenantTransactionContext,
    callback: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T>
}

export interface PostgresDiscoveryShadowPersistenceDependencies {
  discoveryRequestId?: string
  store?: Pick<DiscoveryStore, 'persist'>
  transactionRunner?: DiscoveryTenantTransactionRunner
}

/**
 * Explicit write boundary for shadow discovery artifacts. Constructing the port
 * has no side effects; persistence happens only when the orchestrator is given
 * this port and completes all provider work successfully.
 */
export function createPostgresDiscoveryShadowPersistencePort(
  context: TenantTransactionContext,
  dependencies: PostgresDiscoveryShadowPersistenceDependencies = {},
): DiscoveryShadowPersistencePort {
  const store = dependencies.store ?? new DiscoveryStore()
  const transactionRunner = dependencies.transactionRunner ?? withTenantTransaction

  return {
    async persist(input: DiscoveryShadowPersistenceInput) {
      assertTenantScope(context.tenantId, input)
      return transactionRunner(context, (transaction) => store.persist(transaction, context, {
        ...(dependencies.discoveryRequestId ? { discoveryRequestId: dependencies.discoveryRequestId } : {}),
        evidence: input.evidence,
        run: input.run,
        candidates: input.candidates,
      }))
    },
  }
}

function assertTenantScope(tenantId: string, input: DiscoveryShadowPersistenceInput): void {
  if (input.tenantId !== tenantId || input.run.tenantId !== tenantId
    || input.evidence.some((item) => item.tenantId !== tenantId)
    || input.candidates.some((item) => item.tenantId !== tenantId || item.discoveryRunId !== input.run.id)) {
    throw new DiscoveryShadowPersistenceError()
  }
}
