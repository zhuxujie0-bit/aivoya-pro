import { describe, expect, it, vi } from 'vitest'

import type { DiscoveryScheduleClaim } from '@aivoya/database'

import { DiscoveryScheduleCoordinator } from './discovery-schedule-coordinator.js'

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'
const CLOCK = new Date('2026-08-12T01:30:01.000Z')

describe('DiscoveryScheduleCoordinator', () => {
  it('claims each active tenant independently with exact bounds and summarizes every materialization', async () => {
    const transactions: Array<{ context: Record<string, string>; tx: object }> = []
    const claimDue = vi.fn(async (_tx, input: { tenantId: string }) => input.tenantId === TENANT_A
      ? [claim(TENANT_A, 1), claim(TENANT_A, 2)]
      : [claim(TENANT_B, 3), claim(TENANT_B, 4)])
    const outcomes = new Map([[1, 'ADMITTED'], [2, 'SKIPPED'], [3, 'PAUSED'], [4, 'RETRY']] as const)
    const materialize = vi.fn(async (claimed: DiscoveryScheduleClaim) => outcomes.get(claimed.revision)!)
    const coordinator = createCoordinator({ claimDue, materialize, transactions })

    await expect(coordinator.tick()).resolves.toEqual({
      claimed: 4, admitted: 1, skipped: 1, paused: 1, retry: 1,
    })

    expect(transactions.map(({ context }) => context.tenantId)).toEqual([TENANT_A, TENANT_B])
    expect(claimDue).toHaveBeenNthCalledWith(1, transactions[0]?.tx, {
      tenantId: TENANT_A, owner: 'schedule-worker', now: CLOCK, leaseMs: 45_000, limit: 17,
    })
    expect(claimDue).toHaveBeenNthCalledWith(2, transactions[1]?.tx, {
      tenantId: TENANT_B, owner: 'schedule-worker', now: CLOCK, leaseMs: 45_000, limit: 17,
    })
    expect(materialize).toHaveBeenCalledTimes(4)
  })

  it('counts a failed tenant claim and a thrown materialization as retries while continuing later tenants and claims', async () => {
    const claimDue = vi.fn()
      .mockRejectedValueOnce(new Error('tenant A database failure'))
      .mockResolvedValueOnce([claim(TENANT_B, 1), claim(TENANT_B, 2)])
    const materialize = vi.fn()
      .mockRejectedValueOnce(new Error('first claim failure'))
      .mockResolvedValueOnce('ADMITTED')
    const coordinator = createCoordinator({ claimDue, materialize })

    await expect(coordinator.tick()).resolves.toEqual({
      claimed: 2, admitted: 1, skipped: 0, paused: 0, retry: 2,
    })
    expect(claimDue).toHaveBeenCalledTimes(2)
    expect(materialize).toHaveBeenCalledTimes(2)
  })

  it('uses the injected interval delay and exits after abort without another tick', async () => {
    const controller = new AbortController()
    const delay = vi.fn(async (milliseconds: number, signal: AbortSignal) => {
      expect(milliseconds).toBe(2_500)
      expect(signal).toBe(controller.signal)
      controller.abort()
    })
    const claimDue = vi.fn().mockResolvedValue([])
    const coordinator = createCoordinator({ claimDue, delay, intervalMs: 2_500, tenantIds: [TENANT_A] })

    await coordinator.run(controller.signal)

    expect(claimDue).toHaveBeenCalledTimes(1)
    expect(delay).toHaveBeenCalledOnce()
  })

  it('does not tick or delay when the run signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    const claimDue = vi.fn()
    const delay = vi.fn()
    const coordinator = createCoordinator({ claimDue, delay })

    await coordinator.run(controller.signal)

    expect(claimDue).not.toHaveBeenCalled()
    expect(delay).not.toHaveBeenCalled()
  })

  it('delays and continues after a transient catalog failure until aborted', async () => {
    const controller = new AbortController()
    const listActiveTenantIds = vi.fn()
      .mockRejectedValueOnce(new Error('catalog unavailable'))
      .mockResolvedValueOnce([])
    const delay = vi.fn(async () => {
      if (delay.mock.calls.length === 2) controller.abort()
    })
    const coordinator = new DiscoveryScheduleCoordinator({
      tenants: { listActiveTenantIds },
      schedules: { claimDue: vi.fn().mockResolvedValue([]) },
      materializer: { materialize: vi.fn().mockResolvedValue('ADMITTED') },
      transactionRunner: async (_context, work) => work({} as never),
      owner: 'schedule-worker', leaseMs: 45_000, claimLimit: 17, intervalMs: 10_000,
      now: () => CLOCK,
      delay,
    })

    await expect(coordinator.run(controller.signal)).resolves.toBeUndefined()

    expect(listActiveTenantIds).toHaveBeenCalledTimes(2)
    expect(delay).toHaveBeenCalledTimes(2)
  })
})

type CoordinatorOptions = Readonly<{
  claimDue?: (
    tx: Record<string, unknown>,
    input: { tenantId: string; owner: string; now: Date; leaseMs: number; limit: number },
  ) => Promise<DiscoveryScheduleClaim[]>
  materialize?: (
    claim: DiscoveryScheduleClaim,
    signal?: AbortSignal,
  ) => Promise<'ADMITTED' | 'SKIPPED' | 'PAUSED' | 'RETRY'>
  transactions?: Array<{ context: Record<string, string>; tx: object }>
  delay?: (milliseconds: number, signal: AbortSignal) => Promise<void>
  intervalMs?: number
  tenantIds?: string[]
}>

function createCoordinator(options: CoordinatorOptions): DiscoveryScheduleCoordinator {
  let transactionNumber = 0
  return new DiscoveryScheduleCoordinator({
    tenants: { listActiveTenantIds: async () => options.tenantIds ?? [TENANT_A, TENANT_B] },
    schedules: { claimDue: options.claimDue ?? vi.fn().mockResolvedValue([]) },
    materializer: { materialize: options.materialize ?? vi.fn().mockResolvedValue('ADMITTED') },
    transactionRunner: async (context: Record<string, string>, work: (tx: object) => Promise<unknown>) => {
      const tx = { transactionNumber: transactionNumber += 1 }
      options.transactions?.push({ context, tx })
      return work(tx)
    },
    owner: 'schedule-worker',
    leaseMs: 45_000,
    claimLimit: 17,
    intervalMs: options.intervalMs ?? 10_000,
    now: () => CLOCK,
    delay: options.delay,
  } as never)
}

function claim(tenantId: string, revision: number): DiscoveryScheduleClaim {
  return {
    scheduleId: `33333333-3333-4333-8333-${String(revision).padStart(12, '0')}`,
    tenantId,
    createdById: '44444444-4444-4444-8444-444444444444',
    revision,
    scheduledFor: new Date('2026-08-12T01:30:00.000Z'),
    leaseOwner: 'schedule-worker',
    leaseToken: `55555555-5555-4555-8555-${String(revision).padStart(12, '0')}`,
    leaseUntil: new Date('2026-08-12T01:31:00.000Z'),
    scheduleKind: 'DAILY',
    definition: { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30' },
    definitionFingerprint: 'a'.repeat(64),
    requestTemplate: {
      schemaVersion: 'buyer-discovery/request-v1',
      tenantId,
      productProfile: { version: 'profile/1', fingerprint: 'b'.repeat(64) },
      searchStrategy: { version: 'search/1', fingerprint: 'c'.repeat(64) },
      providerRequests: [{
        providerId: 'importyeti', providerRequestId: 'template', requestFingerprint: 'd'.repeat(64),
        sourceConfidence: 0.9, request: { product_description: 'bearing' },
      }],
    },
    requestTemplateFingerprint: 'e'.repeat(64),
    maxAttempts: 3,
  }
}
