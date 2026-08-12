import {
  LIVE_BUYER_DISCOVERY_FEATURE_KEY,
  TenantFeatureFlagStore,
  withTenantTransaction,
  type Prisma,
  type TenantTransactionContext,
} from '@aivoya/database'

import type { LiveBuyerDiscoveryFeatureGate } from './live-buyer-discovery-feature-gate.js'

const domExceptionNameGetter = Object.getOwnPropertyDescriptor(DOMException.prototype, 'name')?.get

export class LiveBuyerDiscoveryFeatureGateError extends Error {
  constructor(readonly code: 'DISCOVERY_FEATURE_GATE_UNAVAILABLE') {
    super(code)
    this.name = 'LiveBuyerDiscoveryFeatureGateError'
  }
}

export interface LiveBuyerDiscoveryFeatureGateTransactionRunner {
  <T>(
    context: TenantTransactionContext,
    callback: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T>
}

export interface PostgresLiveBuyerDiscoveryFeatureGateDependencies {
  store?: Pick<TenantFeatureFlagStore, 'isEnabled'>
  transactionRunner?: LiveBuyerDiscoveryFeatureGateTransactionRunner
}

/**
 * Creates a short-transaction worker boundary for the live buyer discovery
 * rollout flag. A tenant mismatch intentionally fails closed before any I/O.
 */
export function createPostgresLiveBuyerDiscoveryFeatureGate(
  context: TenantTransactionContext,
  dependencies: PostgresLiveBuyerDiscoveryFeatureGateDependencies = {},
): LiveBuyerDiscoveryFeatureGate {
  const store = dependencies.store ?? new TenantFeatureFlagStore()
  const transactionRunner = dependencies.transactionRunner ?? withTenantTransaction

  return {
    async isEnabled(input) {
      input.signal.throwIfAborted()
      if (context.tenantId !== input.tenantId) return false

      let enabled: boolean
      try {
        enabled = await transactionRunner(context, (transaction) => store.isEnabled(transaction, {
          tenantId: input.tenantId,
          key: LIVE_BUYER_DISCOVERY_FEATURE_KEY,
        }))
      } catch (error) {
        if (isAbortError(error)) throw error
        throw new LiveBuyerDiscoveryFeatureGateError('DISCOVERY_FEATURE_GATE_UNAVAILABLE')
      }

      input.signal.throwIfAborted()
      return enabled
    },
  }
}

function isAbortError(error: unknown): error is DOMException {
  if (domExceptionNameGetter === undefined) return false
  try {
    return error instanceof DOMException && domExceptionNameGetter.call(error) === 'AbortError'
  } catch {
    return false
  }
}
