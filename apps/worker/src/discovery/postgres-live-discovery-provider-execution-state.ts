import {
  ProviderExecutionStore,
  withTenantTransaction,
  type Prisma,
  type ProviderExecutionIdentity,
  type ProviderExecutionStoreErrorCode,
  type TenantTransactionContext,
} from '@aivoya/database'

import type { LiveDiscoveryProviderExecutionStatePort } from './live-discovery-provider-execution-state.js'

const FALLBACK_ERROR_CODE = 'PROVIDER_EXECUTION_TRANSITION_INVALID'

export class LiveDiscoveryProviderExecutionStateError extends Error {
  constructor(readonly code: ProviderExecutionStoreErrorCode) {
    super(code)
    this.name = 'LiveDiscoveryProviderExecutionStateError'
  }
}

export interface LiveDiscoveryProviderExecutionStateTransactionRunner {
  <T>(
    context: TenantTransactionContext,
    callback: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T>
}

export interface PostgresLiveDiscoveryProviderExecutionStateDependencies {
  store?: Pick<ProviderExecutionStore,
    'reserveSubmission' | 'load' | 'recordSubmitted' | 'recordPollPending' | 'recordReady' | 'recordTerminal'>
  transactionRunner?: LiveDiscoveryProviderExecutionStateTransactionRunner
}

/**
 * Creates a short-transaction boundary around each durable provider checkpoint
 * operation. The returned port is safe for provider code because it does not
 * expose a database transaction client.
 */
export function createPostgresLiveDiscoveryProviderExecutionState(
  context: TenantTransactionContext,
  dependencies: PostgresLiveDiscoveryProviderExecutionStateDependencies = {},
): LiveDiscoveryProviderExecutionStatePort {
  const store = dependencies.store ?? new ProviderExecutionStore()
  const transactionRunner = dependencies.transactionRunner ?? withTenantTransaction

  return {
    reserveSubmission: (input) => runOperation(context, input, transactionRunner, (transaction) =>
      store.reserveSubmission(transaction, input)),
    load: (input) => runOperation(context, input, transactionRunner, (transaction) => store.load(transaction, input)),
    recordSubmitted: (input) => runOperation(context, input, transactionRunner, (transaction) =>
      store.recordSubmitted(transaction, input)),
    recordPollPending: (input) => runOperation(context, input, transactionRunner, (transaction) =>
      store.recordPollPending(transaction, input)),
    recordReady: (input) => runOperation(context, input, transactionRunner, (transaction) =>
      store.recordReady(transaction, input)),
    recordTerminal: (input) => runOperation(context, input, transactionRunner, (transaction) =>
      store.recordTerminal(transaction, input)),
  }
}

async function runOperation<T>(
  context: TenantTransactionContext,
  input: ProviderExecutionIdentity,
  transactionRunner: LiveDiscoveryProviderExecutionStateTransactionRunner,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  assertTenantScope(context.tenantId, input)
  try {
    return await transactionRunner(context, operation)
  } catch (error) {
    throw translateStoreError(error)
  }
}

function assertTenantScope(tenantId: string, input: ProviderExecutionIdentity): void {
  if (input.tenantId !== tenantId) {
    throw new LiveDiscoveryProviderExecutionStateError('PROVIDER_EXECUTION_SCOPE_MISMATCH')
  }
}

function translateStoreError(error: unknown): LiveDiscoveryProviderExecutionStateError {
  return new LiveDiscoveryProviderExecutionStateError(readStoreErrorCode(error) ?? FALLBACK_ERROR_CODE)
}

function readStoreErrorCode(error: unknown): ProviderExecutionStoreErrorCode | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  try {
    const code = (error as { code?: unknown }).code
    return isStoreErrorCode(code) ? code : undefined
  } catch {
    return undefined
  }
}

function isStoreErrorCode(value: unknown): value is ProviderExecutionStoreErrorCode {
  return value === 'PROVIDER_EXECUTION_REQUEST_NOT_FOUND'
    || value === 'PROVIDER_EXECUTION_SCOPE_MISMATCH'
    || value === 'PROVIDER_EXECUTION_IDENTITY_CONFLICT'
    || value === 'PROVIDER_EXECUTION_VERSION_CONFLICT'
    || value === 'PROVIDER_EXECUTION_TRANSITION_INVALID'
}
