import {
  buyerDiscoveryRequestPayloadSchema,
  type BuyerDiscoveryRequestPayload,
} from '@aivoya/contracts'

import type { BuyerDiscoveryExecution } from '../processors/buyer-discovery.processor.js'
import { JobExecutionError } from '../processors/job-errors.js'
import { BuyerDiscoveryShadowError } from './buyer-discovery-shadow-orchestrator.js'
import type { LiveBuyerDiscoveryFeatureGate } from './live-buyer-discovery-feature-gate.js'
import { LiveBuyerDiscoveryFeatureGateError } from './postgres-live-buyer-discovery-feature-gate.js'

export interface BuyerDiscoveryRequestSource {
  load(input: Readonly<{
    discoveryRequestId: string
    tenantId: string
    jobId: string
  }>): Promise<Readonly<{
    id: string
    tenantId: string
    backgroundJobId: string
    payload: BuyerDiscoveryRequestPayload
  }> | null>
}

export interface BuyerDiscoveryRequestDelegate {
  run(input: Readonly<{
    request: BuyerDiscoveryRequestPayload
    discoveryRequestId: string
    tenantId: string
    signal: AbortSignal
  }>): ReturnType<BuyerDiscoveryExecution['run']>
}

export class BuyerDiscoveryRequestExecution implements BuyerDiscoveryExecution {
  constructor(private readonly dependencies: Readonly<{
    source: BuyerDiscoveryRequestSource
    delegate: BuyerDiscoveryRequestDelegate
    featureGate: LiveBuyerDiscoveryFeatureGate
  }>) {}

  async run(input: Readonly<{
    discoveryRequestId: string
    tenantId: string
    jobId: string
    signal: AbortSignal
  }>): ReturnType<BuyerDiscoveryExecution['run']> {
    input.signal.throwIfAborted()
    const loaded = await this.dependencies.source.load({
      discoveryRequestId: input.discoveryRequestId,
      tenantId: input.tenantId,
      jobId: input.jobId,
    })
    if (!loaded) {
      throw new JobExecutionError('DISCOVERY_REQUEST_NOT_FOUND', 'DISCOVERY_REQUEST_NOT_FOUND', false)
    }

    const payload = buyerDiscoveryRequestPayloadSchema.safeParse(loaded.payload)
    if (!payload.success
      || loaded.id !== input.discoveryRequestId
      || loaded.tenantId !== input.tenantId
      || loaded.backgroundJobId !== input.jobId
      || payload.data.tenantId !== input.tenantId) {
      throw new JobExecutionError('DISCOVERY_REQUEST_SCOPE_INVALID', 'DISCOVERY_REQUEST_SCOPE_INVALID', false)
    }

    input.signal.throwIfAborted()
    let enabled: boolean
    try {
      enabled = await this.dependencies.featureGate.isEnabled({
        discoveryRequestId: input.discoveryRequestId,
        tenantId: input.tenantId,
        jobId: input.jobId,
        signal: input.signal,
      })
    } catch (caught) {
      input.signal.throwIfAborted()
      if (caught instanceof LiveBuyerDiscoveryFeatureGateError) {
        throw new JobExecutionError(
          'DISCOVERY_FEATURE_GATE_UNAVAILABLE',
          'DISCOVERY_FEATURE_GATE_UNAVAILABLE',
          true,
        )
      }
      throw caught
    }
    input.signal.throwIfAborted()
    if (!enabled) {
      throw new JobExecutionError(
        'DISCOVERY_FEATURE_DISABLED',
        'DISCOVERY_FEATURE_DISABLED',
        false,
      )
    }

    let result: Awaited<ReturnType<BuyerDiscoveryRequestDelegate['run']>>
    try {
      result = await this.dependencies.delegate.run({
        request: payload.data,
        discoveryRequestId: input.discoveryRequestId,
        tenantId: input.tenantId,
        signal: input.signal,
      })
    } catch (caught) {
      if (!(caught instanceof BuyerDiscoveryShadowError)) throw caught
      const code = caught.providerErrorCode ?? caught.code
      throw new JobExecutionError(code, code, caught.retryable)
    }
    input.signal.throwIfAborted()
    return result
  }
}
