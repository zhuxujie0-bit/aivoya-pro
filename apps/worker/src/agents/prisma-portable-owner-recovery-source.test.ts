import { describe, expect, it, vi } from 'vitest'

import { PrismaPortableOwnerRecoverySource } from './prisma-portable-owner-recovery-source.js'

describe('PrismaPortableOwnerRecoverySource', () => {
  it('claims a terminal Workflow whose Owner Run is still RUNNING and returns only its primary controlled Artifact', async () => {
    const tx = {
      $queryRaw: vi.fn(async () => undefined),
      agentWorkflowExecution: { findMany: vi.fn(async () => [{
        id: 'workflow-1', status: 'failed', safeError: { code: 'SAFE', message: 'Safe failure.' },
        backgroundJob: { requestedById: 'actor-1' },
        runAttempts: [{ agentRun: { id: 'run-1', tenantId: 'tenant-1', agentId: 'xiwei',
          profileVersion: 'profile/1', tuningVersion: 'tuning/1', status: 'RUNNING',
          businessOutcome: null, recoveryAttempts: 0 } }],
        artifacts: [{ id: 'artifact-1', contentFingerprint: 'a'.repeat(64),
          createdAt: new Date('2026-08-14T07:00:00.000Z') }],
      }]) },
      agentExecutionArtifact: { findFirst: vi.fn(async () => ({
        id: 'artifact-1', contentFingerprint: 'a'.repeat(64),
        createdAt: new Date('2026-08-14T07:00:00.000Z'), canonicalJson: { evidenceRefs: [] }, evidence: [],
      })) },
      agentRun: { updateMany: vi.fn(async () => ({ count: 1 })) },
    }
    const database = { $transaction: vi.fn(async (work) => work(tx)) }
    const tenants = { listActiveTenantIds: vi.fn(async () => ['tenant-1']) }
    const source = new PrismaPortableOwnerRecoverySource('xiwei', database as never, tenants as never, 'lease-1')

    await expect(source.listRecoverable(10)).resolves.toEqual([{
      run: { id: 'run-1', tenantId: 'tenant-1', agentId: 'xiwei', actorId: 'actor-1',
        profileVersion: 'profile/1', tuningVersion: 'tuning/1' },
      terminal: { status: 'FAILED', outcome: 'UNKNOWN', outputRefs: [{
        kind: 'controlled-artifact', id: 'artifact-1', contentHash: 'a'.repeat(64),
        capturedAt: '2026-08-14T07:00:00.000Z',
      }], error: { code: 'SAFE', message: 'Safe failure.' }, signals: {} },
    }])
    expect(tx.agentRun.updateMany).toHaveBeenCalledOnce()
  })

  it('rejects an immutable terminal Owner Run whose outcome does not match its Workflow', async () => {
    const findArtifact = vi.fn()
    const updateRun = vi.fn()
    const tx = {
      $queryRaw: vi.fn(async () => undefined),
      agentWorkflowExecution: { findMany: vi.fn(async () => [{
        id: 'workflow-1', status: 'completed', safeError: null,
        backgroundJob: { requestedById: 'actor-1' },
        runAttempts: [{ agentRun: { id: 'run-1', tenantId: 'tenant-1', agentId: 'xiwei',
          profileVersion: 'profile/1', tuningVersion: 'tuning/1', status: 'FAILED',
          businessOutcome: 'UNKNOWN', recoveryAttempts: 1 } }],
        artifacts: [{ id: 'artifact-1', contentFingerprint: 'a'.repeat(64),
          createdAt: new Date('2026-08-14T07:00:00.000Z') }],
      }]) },
      agentExecutionArtifact: { findFirst: findArtifact },
      agentRun: { updateMany: updateRun },
    }
    const database = { $transaction: vi.fn(async (work) => work(tx)) }
    const source = new PrismaPortableOwnerRecoverySource('xiwei', database as never,
      { listActiveTenantIds: vi.fn(async () => ['tenant-1']) } as never, 'lease-1')

    await expect(source.listRecoverable(10)).resolves.toEqual([])
    expect(findArtifact).not.toHaveBeenCalled()
    expect(updateRun).not.toHaveBeenCalled()
  })
})
