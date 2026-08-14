import { describe, expect, it, vi } from 'vitest'

import { ControlledArtifactResolver } from './controlled-artifact-resolver.js'

describe('ControlledArtifactResolver', () => {
  it('returns an Owner journal reference only from the persisted UUID, fingerprint and createdAt', async () => {
    const tx = { agentExecutionArtifact: { findFirst: vi.fn(async () => ({
      id: '11111111-1111-4111-8111-111111111111',
      contentFingerprint: 'a'.repeat(64),
      createdAt: new Date('2026-08-14T07:00:00.000Z'),
      canonicalJson: { evidenceRefs: [{ id: 'evidence-1', referenceKind: 'knowledge_evidence',
        sourceType: 'tenant_document', sourceId: 'source-1', claim: 'Grounded claim.',
        capturedAt: '2026-08-14T07:00:00.000Z', confidence: 0.9 }] },
      evidence: [{ evidenceId: 'evidence-1', referenceKind: 'knowledge_evidence',
        sourceType: 'tenant_document', sourceId: 'source-1', claim: 'Grounded claim.',
        capturedAt: new Date('2026-08-14T07:00:00.000Z'), observedAt: null, expiresAt: null,
        confidence: 0.9, critical: false }],
    })) } }

    await expect(new ControlledArtifactResolver().resolve(tx as never, {
      tenantId: '22222222-2222-4222-8222-222222222222',
      agentId: 'xiwei',
      ownerAgentRunId: '33333333-3333-4333-8333-333333333333',
      workflowExecutionId: '55555555-5555-4555-8555-555555555555',
      artifactId: '11111111-1111-4111-8111-111111111111',
    })).resolves.toEqual({
      kind: 'controlled-artifact',
      id: '11111111-1111-4111-8111-111111111111',
      contentHash: 'a'.repeat(64),
      capturedAt: '2026-08-14T07:00:00.000Z',
    })
    expect(tx.agentExecutionArtifact.findFirst).toHaveBeenCalledWith({
      where: {
        id: '11111111-1111-4111-8111-111111111111',
        tenantId: '22222222-2222-4222-8222-222222222222',
        artifactKey: 'primary-result',
        artifactType: 'agent-skill-result',
        status: 'final',
        workflowExecutionId: '55555555-5555-4555-8555-555555555555',
        workflowExecution: {
          agentId: 'xiwei',
          status: { in: ['completed', 'needs_review', 'stopped', 'failed'] },
          runAttempts: { some: { agentRunId: '33333333-3333-4333-8333-333333333333' } },
        },
        primaryForSkillExecution: {
          is: {
            primaryArtifactId: '11111111-1111-4111-8111-111111111111',
            status: { in: ['completed', 'needs_review', 'stopped', 'failed'] },
          },
        },
      },
      select: {
        id: true, contentFingerprint: true, createdAt: true, canonicalJson: true,
        evidence: { orderBy: { evidenceId: 'asc' }, select: {
          evidenceId: true, referenceKind: true, sourceType: true, sourceId: true, claim: true,
          capturedAt: true, observedAt: true, expiresAt: true, confidence: true, critical: true,
        } },
      },
    })
  })

  it('fails closed when the persisted artifact is outside the trusted Agent scope', async () => {
    const tx = { agentExecutionArtifact: { findFirst: vi.fn(async () => null) } }
    await expect(new ControlledArtifactResolver().resolve(tx as never, {
      tenantId: '22222222-2222-4222-8222-222222222222',
      agentId: 'xiwei',
      ownerAgentRunId: '33333333-3333-4333-8333-333333333333',
      workflowExecutionId: '55555555-5555-4555-8555-555555555555',
      artifactId: '11111111-1111-4111-8111-111111111111',
    })).rejects.toThrow('CONTROLLED_ARTIFACT_NOT_FOUND')
  })

  it('fails closed when canonical result Evidence and persisted Evidence rows diverge', async () => {
    const tx = { agentExecutionArtifact: { findFirst: vi.fn(async () => ({
      id: '11111111-1111-4111-8111-111111111111', contentFingerprint: 'a'.repeat(64),
      createdAt: new Date(), canonicalJson: { evidenceRefs: [{ id: 'evidence-1' }] }, evidence: [],
    })) } }
    await expect(new ControlledArtifactResolver().resolve(tx as never, {
      tenantId: '22222222-2222-4222-8222-222222222222', agentId: 'xiwei',
      ownerAgentRunId: '33333333-3333-4333-8333-333333333333',
      workflowExecutionId: '55555555-5555-4555-8555-555555555555',
      artifactId: '11111111-1111-4111-8111-111111111111',
    })).rejects.toThrow('CONTROLLED_ARTIFACT_EVIDENCE_MISMATCH')
  })
})
