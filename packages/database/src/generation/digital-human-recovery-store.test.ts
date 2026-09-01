import { describe, expect, it, vi } from 'vitest'

import { canonicalValueHash } from '../idempotency/canonical-request.js'
import { DigitalHumanRecoveryStore } from './digital-human-recovery-store.js'

const tenantId = '11111111-1111-4111-8111-111111111111'
const generationRecordId = '22222222-2222-4222-8222-222222222222'
const backgroundJobId = '33333333-3333-4333-8333-333333333333'

const recoveryState = {
  schemaVersion: 'digital-human-recovery/1',
  tenantId,
  productId: '44444444-4444-4444-8444-444444444444',
  requestId: 'request-one',
  executionBinding: { jobId: backgroundJobId, generationRecordId, generation: 3 },
  submittedAttemptNumber: 1,
  videoId: 'video-123',
  provenance: { schemaVersion: 'digital-human-live-provenance/1' },
}

function transaction(options: Readonly<{ live?: boolean; row?: unknown }> = {}) {
  return {
    backgroundJob: {
      findFirst: vi.fn(async () => options.live === false ? null : ({ id: backgroundJobId })),
    },
    digitalHumanRecovery: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data),
      findFirst: vi.fn(async () => options.row ?? null),
    },
  }
}

describe('DigitalHumanRecoveryStore', () => {
  it('records one immutable recovery state only behind the live tenant/job/generation fence', async () => {
    const tx = transaction()
    const store = new DigitalHumanRecoveryStore()

    await store.recordSubmitted(tx as never, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
      submittedAttemptNumber: 1, providerId: 'heygen', providerOperationId: 'video-123',
      recoveryState,
    })

    expect(tx.backgroundJob.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId, id: backgroundJobId, generation: 3, status: 'RUNNING',
        generationRecord: { is: { id: generationRecordId } },
      },
      select: { id: true },
    })
    expect(tx.digitalHumanRecovery.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
        submittedAttemptNumber: 1, providerId: 'heygen', providerOperationId: 'video-123',
        recoveryState, recoveryStateHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      }),
    })
  })

  it('refuses stale generation submission before inserting recovery', async () => {
    const tx = transaction({ live: false })

    await expect(new DigitalHumanRecoveryStore().recordSubmitted(tx as never, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
      submittedAttemptNumber: 1, providerId: 'heygen', providerOperationId: 'video-123',
      recoveryState,
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_RECOVERY_FENCE_LOST' })
    expect(tx.digitalHumanRecovery.create).not.toHaveBeenCalled()
  })

  it('loads recovery only for the same tenant, generation record, job and generation', async () => {
    const row = {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
      recoveryState, recoveryStateHash: canonicalValueHash(recoveryState),
    }
    const tx = transaction({ row })
    const store = new DigitalHumanRecoveryStore()

    await expect(store.load(tx as never, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
    })).resolves.toEqual(recoveryState)
    expect(tx.digitalHumanRecovery.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
        backgroundJob: { is: { generation: 3 } },
      },
      select: { recoveryState: true, recoveryStateHash: true },
    })
  })

  it('refuses a recovery row whose immutable state hash does not match', async () => {
    const tx = transaction({ row: {
      recoveryState, recoveryStateHash: 'f'.repeat(64),
    } })

    await expect(new DigitalHumanRecoveryStore().load(tx as never, {
      tenantId, generationRecordId, backgroundJobId, jobGeneration: 3,
    })).rejects.toMatchObject({ code: 'DIGITAL_HUMAN_RECOVERY_CORRUPT' })
  })
})
