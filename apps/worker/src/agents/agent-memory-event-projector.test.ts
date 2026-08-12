import { randomUUID } from 'node:crypto'

import type { MemoryGateway } from '@aivoya/memory'
import { describe, expect, it, vi } from 'vitest'

import { AgentMemoryEventProjector } from './agent-memory-event-projector.js'
import { AgentMemoryRegistry, profileVersionFor } from './memory-profile-registry.js'
import type { ExperienceCandidate, UnifiedSystemEvent } from './memory-profile.js'
import { registrationWithReads } from './profile-scoped-memory-router.test.js'

describe('AgentMemoryEventProjector', () => {
  it('enumerates zero Candidates once without writing Memory', async () => {
    const fixture = projectorFixture([])

    await expect(fixture.project()).resolves.toEqual({ enumerated: 0, completed: 0, ignored: 0, failed: 0 })

    expect(fixture.evaluations.enumerated).toHaveBeenCalledWith(
      expect.objectContaining({ candidateCount: 0, candidateManifestHash: expect.stringMatching(/^[a-f0-9]{64}$/u) }),
    )
    expect(fixture.gateway.record_experience).not.toHaveBeenCalled()
  })

  it('projects multiple Candidates independently and persists trusted policy provenance', async () => {
    const accepted = candidate('field-a', 95)
    const ignored = candidate('field-b', 60)
    const fixture = projectorFixture([accepted, ignored])

    await expect(fixture.project()).resolves.toEqual({ enumerated: 2, completed: 1, ignored: 1, failed: 0 })

    expect(fixture.gateway.record_experience).toHaveBeenCalledTimes(1)
    expect(fixture.gateway.record_experience).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'analysis-agent', requestId: fixture.event.eventId }),
      expect.objectContaining({
        sourceEventId: fixture.event.eventId,
        metadata: expect.objectContaining({
          memoryProfileVersion: expect.stringContaining('1.0.0+sha256.'),
          memoryTuningVersion: '1.0.0', memoryImportanceThreshold: 80,
          memoryAdapterId: 'knowledge-correction', memoryAdapterVersion: '1.0.0',
          memoryAdmissionRuleId: 'human-correction', memoryCandidateKey: 'field-a',
          memoryEvidenceAuthorityId: 'knowledge-evidence',
        }),
      }),
    )
    expect(fixture.candidates.ignore).toHaveBeenCalledWith(
      expect.objectContaining({ candidateKey: 'field-b', reason: 'IMPORTANCE_BELOW_THRESHOLD' }),
    )
  })

  it('uses the Profile rule Evidence Authority and isolates a temporary failure to one Candidate', async () => {
    const fixture = projectorFixture([candidate('field-a', 95), candidate('field-b', 95)])
    fixture.authority.verify
      .mockRejectedValueOnce(new Error('evidence service unavailable'))
      .mockResolvedValueOnce({ status: 'VERIFIED' })

    await expect(fixture.project()).resolves.toEqual({ enumerated: 2, completed: 1, ignored: 0, failed: 1 })

    expect(fixture.authority.verify).toHaveBeenCalledWith(expect.objectContaining({
      authorityId: 'knowledge-evidence', tenantId: fixture.event.tenantId,
    }))
    expect(fixture.candidates.fail).toHaveBeenCalledWith(
      expect.objectContaining({ candidateKey: 'field-a', failureCode: 'EVIDENCE_AUTHORITY_FAILED' }),
    )
    expect(fixture.candidates.complete).toHaveBeenCalledWith(
      expect.objectContaining({ candidateKey: 'field-b' }),
    )
  })

  it('rejects duplicate Candidate keys and Adapter output drift independent of order', async () => {
    const duplicate = projectorFixture([candidate('field-a', 95), candidate('field-a', 95)])
    await expect(duplicate.project()).rejects.toMatchObject({ code: 'DUPLICATE_CANDIDATE_KEY' })
    expect(duplicate.evaluations.fail).toHaveBeenCalledWith(
      expect.objectContaining({ failureCode: 'DUPLICATE_CANDIDATE_KEY' }),
    )

    const drift = projectorFixture([candidate('field-b', 95), candidate('field-a', 95)])
    drift.evaluations.claim.mockResolvedValueOnce({
      status: 'ENUMERATED', candidateCount: 2, candidateManifestHash: 'f'.repeat(64),
    })
    await expect(drift.project()).rejects.toMatchObject({ code: 'ADAPTER_OUTPUT_DRIFT' })
  })

  it('rejects Candidate metadata that attempts to overwrite trusted provenance', async () => {
    const malicious = candidate('field-a', 95, { memoryProfileVersion: 'forged' })
    const fixture = projectorFixture([malicious])

    await expect(fixture.project()).resolves.toEqual({ enumerated: 1, completed: 0, ignored: 1, failed: 0 })
    expect(fixture.gateway.record_experience).not.toHaveBeenCalled()
    expect(fixture.candidates.ignore).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'TRUSTED_METADATA_COLLISION' }),
    )
  })

  it('rejects a Candidate without the entity required by its Profile rule', async () => {
    const withoutEntity = { ...candidate('field-a', 95), entity: undefined }
    const fixture = projectorFixture([withoutEntity])

    await expect(fixture.project()).resolves.toEqual({ enumerated: 1, completed: 0, ignored: 1, failed: 0 })
    expect(fixture.gateway.record_experience).not.toHaveBeenCalled()
    expect(fixture.candidates.ignore).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'ENTITY_FORBIDDEN' }),
    )
  })

  it('continues projecting sibling Candidates when one Candidate receipt fails', async () => {
    const fixture = projectorFixture([candidate('field-a', 95), candidate('field-b', 95)])
    fixture.candidates.claim
      .mockRejectedValueOnce(new Error('temporary receipt failure'))
      .mockResolvedValueOnce({ status: 'CLAIMED' })

    await expect(fixture.project()).resolves.toEqual({ enumerated: 2, completed: 1, ignored: 0, failed: 1 })
    expect(fixture.gateway.record_experience).toHaveBeenCalledOnce()
    expect(fixture.candidates.complete).toHaveBeenCalledWith(
      expect.objectContaining({ candidateKey: 'field-b' }),
    )
  })

  it('retries only a non-terminal Candidate after Event enumeration completed', async () => {
    const candidates = [candidate('field-a', 95), candidate('field-b', 95)]
    const initial = projectorFixture(candidates)
    await initial.project()
    const manifest = initial.evaluations.enumerated.mock.calls[0]![0].candidateManifestHash
    const fixture = projectorFixture(candidates)
    fixture.evaluations.claim.mockResolvedValueOnce({
      status: 'ENUMERATED', candidateCount: 2, candidateManifestHash: manifest,
    })
    fixture.candidates.claim
      .mockResolvedValueOnce({ status: 'COMPLETED', memoryId: randomUUID() })
      .mockResolvedValueOnce({ status: 'CLAIMED' })

    await expect(fixture.project()).resolves.toEqual({ enumerated: 2, completed: 2, ignored: 0, failed: 0 })
    expect(fixture.gateway.record_experience).toHaveBeenCalledOnce()
    expect(fixture.candidates.complete).toHaveBeenCalledWith(
      expect.objectContaining({ candidateKey: 'field-b' }),
    )
  })

  it('allows Candidate content reconstruction when stable Candidate identities are unchanged', async () => {
    const original = candidate('field-a', 95)
    const initial = projectorFixture([original])
    await initial.project()
    const hash = initial.evaluations.enumerated.mock.calls[0]![0].candidateManifestHash
    const changed = projectorFixture([{
      ...original,
      transferableGuidance: 'Changed guidance must not be projected under the same stable Candidate key.',
    }])
    changed.evaluations.claim.mockResolvedValueOnce({
      status: 'ENUMERATED', candidateCount: 1, candidateManifestHash: hash,
    })

    await expect(changed.project()).resolves.toMatchObject({ enumerated: 1, completed: 1 })
  })

  it('does not admit duplicate Evidence references as distinct authoritative Evidence', async () => {
    const duplicated = { ...candidate('field-a', 95), evidenceRefs: ['evidence:a', 'evidence:a'] }
    const base = registrationWithReads(['TASK', 'AGENT'])
    const rule = base.profile.experienceAdmissionPolicy.rules[0]!
    const profileBase = {
      ...base.profile,
      profileVersion: 'placeholder',
      experienceAdmissionPolicy: { rules: [{
        ...rule, evidence: { ...rule.evidence, minimumEvidenceCount: 2 },
      }] },
    }
    const registration = {
      ...base,
      profile: { ...profileBase, profileVersion: profileVersionFor(profileBase, '1.0.0') },
      eventAdapters: [{ ...base.eventAdapters[0]!, loadCandidates: vi.fn(async () => [duplicated]) }],
    }
    const fixture = projectorFixture([duplicated], registration)

    await expect(fixture.project()).resolves.toEqual({ enumerated: 1, completed: 0, ignored: 1, failed: 0 })
    expect(fixture.candidates.ignore).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'EVIDENCE_COUNT_INVALID' }),
    )
  })
})

function projectorFixture(
  loaded: readonly ExperienceCandidate[],
  inputRegistration = registrationWithReads(['TASK', 'AGENT']),
) {
  const registration = {
    ...inputRegistration,
    eventAdapters: [{
      ...inputRegistration.eventAdapters[0]!, loadCandidates: vi.fn(async () => loaded),
    }],
  }
  const registry = new AgentMemoryRegistry([registration], ['knowledge-evidence'])
  const registered = registry.get('analysis-agent')
  const adapter = registered.eventAdapters[0]!
  const event: UnifiedSystemEvent = {
    tenantId: randomUUID(), eventId: randomUUID(), actorId: randomUUID(),
    occurredAt: new Date('2026-08-12T08:00:00.000Z'), name: 'knowledge.updated',
    aggregateType: 'knowledge_entry', aggregateId: randomUUID(), publicPayload: {},
  }
  const evaluations = {
    claim: vi.fn(async () => ({ status: 'CLAIMED' as const })),
    enumerated: vi.fn(async () => undefined), fail: vi.fn(async () => undefined),
  }
  const candidates = {
    claim: vi.fn(async () => ({ status: 'CLAIMED' as const })),
    complete: vi.fn(async () => undefined), ignore: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
  }
  const gateway = { record_experience: vi.fn(async () => ({
    id: randomUUID(), state: 'ACTIVE' as const, deduplicated: false,
  })) } as unknown as Pick<MemoryGateway, 'record_experience'> & { record_experience: ReturnType<typeof vi.fn> }
  const authority = { authorityId: 'knowledge-evidence', verify: vi.fn(async () => ({ status: 'VERIFIED' as const })) }
  const projector = new AgentMemoryEventProjector({
    evaluations, candidates, gateway, authorities: { get: () => authority }, leaseOwner: 'worker-a',
    onTelemetry: vi.fn(),
  })
  return {
    event, evaluations, candidates, gateway, authority,
    project: () => projector.project(registered, adapter, event),
  }
}

function candidate(
  candidateKey: string,
  importance: number,
  metadata: Readonly<Record<string, unknown>> = {},
): ExperienceCandidate {
  return {
    candidateKey, admissionRuleId: 'human-correction', scope: 'AGENT',
    reason: 'HUMAN_CORRECTION', transferableGuidance: 'Always verify this field from current Evidence.',
    importance, entity: { type: 'product-category', id: 'precision-gear' },
    evidenceRefs: [`knowledge-evidence:${randomUUID()}`], metadata,
  }
}
