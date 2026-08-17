import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  agentEvidenceRefSchema,
  computeAgentCanonicalFingerprint,
  lieyingCompanyIdentityReviewArtifactSchema,
  lieyingVerifiedCompanyIdentityArtifactSchema,
  lieyingVerifyCompanyIdentityResultSchema,
  fromLieyingVerifyCompanyIdentityInputManifest,
  fromLieyingVerifyCompanyIdentityResultManifest,
  toLieyingVerifyCompanyIdentityInputManifest,
  toLieyingVerifyCompanyIdentityResultManifest,
  toAgentSkillResultManifest,
  type AgentSkillInput,
} from '@aivoya/contracts'
import {
  FileCaseReader,
  FileOutputStore,
  PortableOutputConflictError,
  PortableAgentModuleRegistry,
  preparedAgentExecutionSchema,
  runPortableAgentCli,
} from '@aivoya/agent-portable-runtime'
import {
  createCanonicalCandidateCompany,
  createDiscoveryRunDefinition,
  createRawDiscoveryEvidence,
} from './canonical-candidate-company.js'
import { assertLieyingPreparedArtifactBinding, createLieyingPortableModule } from './lieying-portable-module.js'
import { PortableCaseReadError } from '@aivoya/agent-portable-runtime'

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const AS_OF = '2026-08-13T00:00:00.000Z'

describe('Lieying verify-company-identity Portable module', () => {
  it('fails closed for cross-tenant input before reading candidate', async () => {
    const module = createLieyingPortableModule()
    await expect(module.prepare({
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'lieying',
      agentRunId: '66666666-6666-4666-8666-666666666666',
      skillRunId: '77777777-7777-4777-8777-777777777777',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'd'.repeat(64),
      idempotencyKey: 'tamper-tenant',
      asOf: AS_OF,
    }, {
      context: {
        tenantId: TENANT,
        actorId: ACTOR,
        agentId: 'lieying',
        agentRunId: '66666666-6666-4666-8666-666666666666',
        skillRunId: '77777777-7777-4777-8777-777777777777',
        productProfileVersion: 'profile/1',
        productProfileFingerprint: 'd'.repeat(64),
        idempotencyKey: 'tamper-tenant',
        asOf: AS_OF,
      },
      data: { candidateArtifact: { artifactId: 'candidate', artifactType: 'candidate_company', schemaVersion: 'candidate-company/v1', version: '1', fingerprint: 'a'.repeat(64), contentFingerprint: 'b'.repeat(64), tenantId: '33333333-3333-4333-8333-333333333333', entityId: 'candidate-company:x', rawEvidenceIds: ['raw-discovery:placeholder'] } },
      evidenceRefs: [],
    }, { readArtifact: async () => { throw new Error('must not read') }, readEvidence: async () => { throw new Error('must not read') }, readSource: async () => new Uint8Array(), readProviderFixture: async () => ({}) })).rejects.toThrow()
  })

  it('fails closed when candidate content fingerprint is tampered', async () => {
    const module = createLieyingPortableModule()
    const context = { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying' as const, agentRunId: '66666666-6666-4666-8666-666666666666', skillRunId: '77777777-7777-4777-8777-777777777777', productProfileVersion: 'profile/1', productProfileFingerprint: 'd'.repeat(64), idempotencyKey: 'tamper-content', asOf: AS_OF }
    const input = { context, data: { candidateArtifact: { artifactId: 'candidate', artifactType: 'candidate_company' as const, schemaVersion: 'candidate-company/v1' as const, version: '1', fingerprint: 'a'.repeat(64), contentFingerprint: 'b'.repeat(64), tenantId: TENANT, entityId: 'candidate-company:x', rawEvidenceIds: ['raw-discovery:placeholder'] } }, evidenceRefs: [] }
    const execution = await module.prepare(context, input, { readArtifact: async () => ({ identity: input.data.candidateArtifact, canonicalJson: {}, evidenceIds: [] }), readEvidence: async () => { throw new Error('must not read') }, readSource: async () => new Uint8Array(), readProviderFixture: async () => ({}) })
    expect(execution.result.status).toBe('failed')
    expect(execution.artifacts).toHaveLength(0)
    expect(execution.evidenceProjections).toHaveLength(0)
  })

  it('completes with low evidence confidence when identity strength is sufficient', async () => {
    const raw = createRawDiscoveryEvidence({
      tenantId: TENANT,
      providerId: 'importyeti',
      providerRecordId: 'company-1',
      payload: { name: 'Buyer', domain: 'buyer.example' },
      retrievedAt: AS_OF,
      evidence: {
        tenantId: TENANT,
        referenceKind: 'canonical',
        sourceType: 'public_business',
        sourceId: 'importyeti',
        claim: 'Buyer listing.',
        capturedAt: AS_OF,
        confidence: 0.2,
        critical: false,
      },
    })
    const reference = { tenantId: TENANT, rawEvidenceId: raw.id }
    const run = createDiscoveryRunDefinition({
      draft: {
        tenantId: TENANT,
        productQualificationProfileVersion: 'profile/1',
        productQualificationProfileFingerprint: 'a'.repeat(64),
        searchStrategyVersion: 'strategy/1',
        searchStrategyFingerprint: 'b'.repeat(64),
        startedAt: AS_OF,
        providerRequests: [{
          tenantId: TENANT,
          providerId: 'importyeti',
          providerRequestId: 'request-1',
          requestFingerprint: 'c'.repeat(64),
          requestedAt: AS_OF,
          rawEvidenceRefs: [reference],
        }],
        warnings: [],
      },
      evidence: [raw],
    })
    const candidate = createCanonicalCandidateCompany({
      discoveryRun: run,
      evidence: [raw],
      draft: {
        tenantId: TENANT,
        resolvedCompanyId: 'company-1',
        discoveryRunId: run.id,
        discoveredAt: AS_OF,
        providerIdentities: [{
          tenantId: TENANT,
          providerId: 'importyeti',
          providerCompanyId: 'company-1',
          state: 'OBSERVED',
          confidence: 0.2,
          evidenceRefs: [reference],
          provenance: { evidenceRefs: [reference] },
        }],
        facts: [
          { key: 'companyName', state: 'OBSERVED', value: 'Buyer', evidenceRefs: [reference], explanation: 'Explicit company name.' },
          { key: 'domain', state: 'OBSERVED', value: 'buyer.example', evidenceRefs: [reference], explanation: 'Explicit domain.' },
          { key: 'isOperating', state: 'OBSERVED', value: true, evidenceRefs: [reference], explanation: 'Explicit operating status.' },
        ],
        conflicts: [],
        provenance: { tenantId: TENANT, discoveryRunId: run.id, evidenceRefs: [reference] },
        warnings: [],
      },
    })
    const evidenceRef = agentEvidenceRefSchema.parse({
      id: raw.id,
      tenantId: TENANT,
      referenceKind: 'canonical_external',
      sourceType: 'public_business',
      sourceId: 'importyeti',
      claim: 'Buyer listing.',
      capturedAt: AS_OF,
      confidence: 0.2,
      critical: false,
    })
    const identity = {
      artifactId: 'candidate-company-artifact-1',
      artifactType: 'candidate_company',
      schemaVersion: 'candidate-company/v1',
      version: '1.0.0',
      fingerprint: candidate.fingerprint,
      contentFingerprint: computeAgentCanonicalFingerprint({ candidate, evidence: [raw] }),
      tenantId: TENANT,
      entityId: candidate.id,
      rawEvidenceIds: [raw.id],
    }
    const input: AgentSkillInput = {
      context: {
        tenantId: TENANT,
        actorId: ACTOR,
        agentId: 'lieying',
        agentRunId: '66666666-6666-4666-8666-666666666666',
        skillRunId: '77777777-7777-4777-8777-777777777777',
        productProfileVersion: 'profile/1',
        productProfileFingerprint: 'd'.repeat(64),
        idempotencyKey: 'lieying-portable-case',
        asOf: AS_OF,
      },
      data: { candidateArtifact: identity },
      evidenceRefs: [evidenceRef],
    }
    const module = createLieyingPortableModule()
    const execution = await module.prepare(input.context, input, {
      readArtifact: async () => ({ identity, canonicalJson: { candidate, evidence: [raw] }, evidenceIds: identity.rawEvidenceIds }),
      readEvidence: async () => evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => ({}),
    })
    expect(execution.result.status).toBe('completed')
    expect(execution.result.nextHandoffs).toEqual(['lieying/enrich-buyer-contacts'])
    expect(execution.result.evidenceRefs).toEqual([evidenceRef])
    expect(execution.artifacts).toHaveLength(1)
    expect(execution.domainMutations).toEqual([])
  })

  it('turns a declared but unreadable evidence record into a sanitized failed result', async () => {
    const prepared = await buildPreparedCase()
    const module = createLieyingPortableModule()
    const execution = await module.prepare(prepared.input.context, prepared.input, {
      ...prepared.ports,
      readEvidence: async () => { throw new PortableCaseReadError('raw provider payload=secret should not persist') },
    })
    expect(execution.result.status).toBe('failed')
    expect(execution.result.error?.code).toBe('LIEYING_EVIDENCE_CONTENT_MISMATCH')
    expect(JSON.stringify(execution)).not.toContain('secret')
    expect(JSON.stringify(execution)).not.toContain('\u0000')
    expect(execution.artifacts).toHaveLength(0)
    expect(execution.evidenceProjections).toHaveLength(0)
  })

  it('covers completed, needs_review, stopped, and failed with exact mutation counts', async () => {
    const module = createLieyingPortableModule()
    const completed = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const completedExecution = await module.prepare(completed.input.context, completed.input, completed.ports)
    expect(lieyingVerifyCompanyIdentityResultSchema.parse(completedExecution.result).status).toBe('completed')
    expect(completedExecution.artifacts).toHaveLength(1)
    expect(lieyingVerifiedCompanyIdentityArtifactSchema.parse(completedExecution.artifacts[0]?.canonicalJson).verificationState).toBe('VERIFIED')
    expect(completedExecution.evidenceProjections).toHaveLength(1)
    expect(completedExecution.domainMutations).toHaveLength(0)
    expect(completedExecution.result.nextHandoffs).toEqual(['lieying/enrich-buyer-contacts'])

    const review = await buildPreparedCase()
    const reviewExecution = await module.prepare(review.input.context, review.input, review.ports)
    expect(lieyingVerifyCompanyIdentityResultSchema.parse(reviewExecution.result).status).toBe('needs_review')
    expect(reviewExecution.artifacts).toHaveLength(1)
    expect(reviewExecution.artifacts[0]?.artifactType).toBe('company_identity_review')
    expect(lieyingCompanyIdentityReviewArtifactSchema.parse(reviewExecution.artifacts[0]?.canonicalJson).verificationState).toBe('REVIEW_REQUIRED')
    expect(reviewExecution.domainMutations).toHaveLength(0)
    expect(reviewExecution.result.nextHandoffs).toEqual([])

    const stopped = await buildPreparedCase({ resolvedCompanyId: 'company-1', evidenceExpiresAt: '2026-08-12T00:00:00.000Z' })
    const stoppedExecution = await module.prepare(stopped.input.context, stopped.input, stopped.ports)
    expect(lieyingVerifyCompanyIdentityResultSchema.parse(stoppedExecution.result).status).toBe('stopped')
    expect(stoppedExecution.artifacts).toHaveLength(0)
    expect(stoppedExecution.evidenceProjections).toHaveLength(0)
    expect(stoppedExecution.domainMutations).toHaveLength(0)

    const failed = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const failedIdentity = { ...failed.identity, contentFingerprint: '0'.repeat(64) }
    const failedInput = {
      ...failed.input,
      data: { candidateArtifact: failedIdentity },
    } satisfies AgentSkillInput
    const failedExecution = await module.prepare(failedInput.context, failedInput, {
      ...failed.ports,
      readArtifact: async () => ({ identity: failedIdentity, canonicalJson: { candidate: failed.candidate, evidence: [failed.raw] }, evidenceIds: [failed.raw.id] }),
    })
    expect(lieyingVerifyCompanyIdentityResultSchema.parse(failedExecution.result).status).toBe('failed')
    expect(failedExecution.result.error?.code).toBe('LIEYING_CONTENT_FINGERPRINT_MISMATCH')
    expect(failedExecution.artifacts).toHaveLength(0)
    expect(failedExecution.evidenceProjections).toHaveLength(0)
    expect(failedExecution.domainMutations).toHaveLength(0)
  })

  it('round-trips dedicated Lieying nested manifests and locks all four result states', async () => {
    const fixtureRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/verify-company-identity', import.meta.url))
    for (const fixtureName of ['verify-completed', 'verify-needs-review', 'verify-stopped', 'verify-failed']) {
      const snapshot = await FileCaseReader.open(join(fixtureRoot, fixtureName))
      const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
      const inputManifest = toLieyingVerifyCompanyIdentityInputManifest(snapshot.input)
      const publicCandidate = inputManifest.data.candidate_artifact as Record<string, unknown>
      expect(publicCandidate.artifact_id).toBe(snapshot.input.data.candidateArtifact.artifactId)
      expect(publicCandidate.content_fingerprint).toBe(snapshot.input.data.candidateArtifact.contentFingerprint)
      expect(publicCandidate.raw_evidence_ids).toEqual(snapshot.input.data.candidateArtifact.rawEvidenceIds)
      expect(publicCandidate).not.toHaveProperty('artifactId')
      expect(publicCandidate).not.toHaveProperty('contentFingerprint')
      expect(publicCandidate).not.toHaveProperty('rawEvidenceIds')
      expect(fromLieyingVerifyCompanyIdentityInputManifest(inputManifest)).toEqual(snapshot.input)
      const mixedCaseInput = structuredClone(inputManifest)
      ;(mixedCaseInput.data.candidate_artifact as Record<string, unknown>).artifactId = publicCandidate.artifact_id
      expect(() => fromLieyingVerifyCompanyIdentityInputManifest(mixedCaseInput)).toThrow()

      const resultManifest = toLieyingVerifyCompanyIdentityResultManifest(prepared.result)
      expect(fromLieyingVerifyCompanyIdentityResultManifest(resultManifest)).toEqual(prepared.result)
      expect(resultManifest.status).toBe(prepared.result.status)
    }
  })

  it('rejects result-only and canonical-only Prepared artifact tampering', async () => {
    const preparedCase = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const execution = await createLieyingPortableModule().prepare(preparedCase.input.context, preparedCase.input, preparedCase.ports)
    const result = lieyingVerifyCompanyIdentityResultSchema.parse(execution.result)
    if (result.status !== 'completed') throw new Error('fixture must complete for binding checks')

    for (const field of ['tenantId', 'fingerprint', 'entityId'] as const) {
      const tampered = structuredClone(result)
      tampered.data.artifact[field] = field === 'tenantId'
        ? '33333333-3333-4333-8333-333333333333'
        : field === 'entityId' ? 'company-rebound' : '0'.repeat(64)
      expect(() => assertLieyingPreparedArtifactBinding(tampered, execution.artifacts, preparedCase.input.context)).toThrow()
    }

    for (const [field, value] of [
      ['tenantId', '33333333-3333-4333-8333-333333333333'],
      ['fingerprint', '0'.repeat(64)],
      ['entityId', 'company-rebound'],
    ] as const) {
      const canonicalTampered = structuredClone(execution.artifacts)
      canonicalTampered[0]!.canonicalJson = { ...canonicalTampered[0]!.canonicalJson, [field]: value }
      expect(() => assertLieyingPreparedArtifactBinding(result, canonicalTampered, preparedCase.input.context)).toThrow()
    }
  })

  it('preserves the one-threshold rule and does not turn isOperating=false into closure', async () => {
    const module = createLieyingPortableModule()
    const prepared = await buildPreparedCase({ resolvedCompanyId: 'company-1', isOperating: false, evidenceConfidence: 0.01 })
    const execution = await module.prepare(prepared.input.context, prepared.input, prepared.ports)
    expect(execution.result.status).toBe('completed')
    expect(execution.result.data).not.toHaveProperty('identityConfidence')
  })

  it('rejects missing, unreferenced, tenant-mismatched, and tampered evidence before scoring', async () => {
    const module = createLieyingPortableModule()
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const missingEvidenceInput = { ...base.input, evidenceRefs: [] } satisfies AgentSkillInput
    const missing = await module.prepare(base.input.context, missingEvidenceInput, base.ports)
    expect(missing.result.status).toBe('failed')

    const unreferencedInput = { ...base.input, evidenceRefs: [...base.input.evidenceRefs, { ...base.evidenceRef, id: `${base.evidenceRef.id}-unreferenced` }] } satisfies AgentSkillInput
    const unreferenced = await module.prepare(base.input.context, unreferencedInput, base.ports)
    expect(unreferenced.result.status).toBe('failed')

    const tenantInput = {
      ...base.input,
      evidenceRefs: [{ ...base.evidenceRef, tenantId: '33333333-3333-4333-8333-333333333333' }],
    } as unknown as AgentSkillInput
    await expect(module.prepare(base.input.context, tenantInput, base.ports)).rejects.toThrow()

    const tampered = await module.prepare(base.input.context, {
      ...base.input,
      data: { candidateArtifact: { ...base.identity, fingerprint: '1'.repeat(64) } },
    } satisfies AgentSkillInput, {
      ...base.ports,
      readArtifact: async () => ({ identity: { ...base.identity, fingerprint: '1'.repeat(64) }, canonicalJson: { candidate: base.candidate, evidence: [base.raw] }, evidenceIds: [base.raw.id] }),
    })
    expect(tampered.result.status).toBe('failed')
    expect(tampered.result.error?.code).toBe('LIEYING_CANDIDATE_FINGERPRINT_MISMATCH')
  })

  it('fails when the declared rawEvidenceIds do not close the stored artifact and Candidate evidence', async () => {
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const input = {
      ...base.input,
      data: { candidateArtifact: { ...base.identity, rawEvidenceIds: [base.raw.id, 'raw-discovery:unreferenced'].sort() } },
    } satisfies AgentSkillInput
    const execution = await createLieyingPortableModule().prepare(base.input.context, input, base.ports)
    expect(execution.result.status).toBe('failed')
    expect(execution.result.error?.code).toBe('LIEYING_EVIDENCE_CLOSURE')
    expect(execution.artifacts).toHaveLength(0)
    expect(execution.evidenceProjections).toHaveLength(0)
  })

  it('rejects empty, duplicate, or unsorted stored artifact evidence IDs', async () => {
    const base = await buildReorderedEvidenceCases()
    const module = createLieyingPortableModule()
    for (const evidenceIds of [[], [base.rawA.id, base.rawA.id], [base.rawA.id, base.rawB.id].sort().reverse()]) {
      const validPorts = base.ports([base.rawA, base.rawB])
      const execution = await module.prepare(base.input.context, base.input, {
        ...validPorts,
        readArtifact: async (identity) => ({ ...await validPorts.readArtifact(identity), evidenceIds }),
      })
      expect(execution.result.status).toBe('failed')
      expect(execution.result.error?.code).toBe('LIEYING_EVIDENCE_CLOSURE')
    }
  })

  it('routes an explicit closed assertion and a high-impact gap to review', async () => {
    const module = createLieyingPortableModule()
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const closed = await module.prepare(base.input.context, base.input, {
      ...base.ports,
      readArtifact: async () => ({
        identity: base.identity,
        canonicalJson: {
          candidate: base.candidate,
          evidence: [base.raw],
          explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: [base.raw.id], explanation: 'Versioned closure assertion.' },
        },
        evidenceIds: [base.raw.id],
      }),
    })
    expect(closed.result.status).toBe('needs_review')
    expect(closed.result.data).toHaveProperty('reviewReasons', ['business_closed_assertion'])

    const malformedClosed = await module.prepare(base.input.context, base.input, {
      ...base.ports,
      readArtifact: async () => ({
        identity: base.identity,
        canonicalJson: {
          candidate: base.candidate,
          evidence: [base.raw],
          explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: ['raw-discovery:missing'] },
        },
        evidenceIds: [base.raw.id],
      }),
    })
    expect(malformedClosed.result.status).toBe('failed')
    expect(malformedClosed.result.error?.code).toBe('LIEYING_EVIDENCE_CLOSURE')

    const noDomain = await buildPreparedCase({ resolvedCompanyId: 'company-1', omitDomain: true })
    const gap = await module.prepare(noDomain.input.context, noDomain.input, noDomain.ports)
    expect(gap.result.status).toBe('needs_review')
    expect(gap.result.data).toHaveProperty('reviewReasons', ['high_impact_identity_gap'])
  })

  it('stops stale explicit closure evidence without artifacts or projections', async () => {
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1', evidenceExpiresAt: '2026-08-12T00:00:00.000Z' })
    const execution = await createLieyingPortableModule().prepare(base.input.context, base.input, {
      ...base.ports,
      readArtifact: async () => ({
        identity: base.identity,
        canonicalJson: {
          candidate: base.candidate,
          evidence: [base.raw],
          explicitBusinessClosed: { state: 'OBSERVED', evidenceIds: [base.raw.id] },
        },
        evidenceIds: [base.raw.id],
      }),
    })
    expect(execution.result.status).toBe('stopped')
    expect(execution.artifacts).toEqual([])
    expect(execution.evidenceProjections).toEqual([])
    expect(execution.domainMutations).toEqual([])
    expect(execution.result.evidenceRefs).toEqual([])
  })

  it('rejects candidate artifact entity, schema, and version rebinding', async () => {
    const module = createLieyingPortableModule()
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const entityMismatch = await module.prepare(base.input.context, {
      ...base.input,
      data: { candidateArtifact: { ...base.identity, entityId: 'candidate-company:rebound' } },
    } satisfies AgentSkillInput, {
      ...base.ports,
      readArtifact: async () => ({ identity: { ...base.identity, entityId: 'candidate-company:rebound' }, canonicalJson: { candidate: base.candidate, evidence: [base.raw] }, evidenceIds: [base.raw.id] }),
    })
    expect(entityMismatch.result.status).toBe('failed')
    expect(entityMismatch.result.error?.code).toBe('LIEYING_SCOPE_MISMATCH')

    await expect(module.prepare(base.input.context, {
      ...base.input,
      data: { candidateArtifact: { ...base.identity, schemaVersion: 'candidate-company/v2' } },
    } as unknown as AgentSkillInput, base.ports)).rejects.toThrow()

    const versionMismatch = await module.prepare(base.input.context, {
      ...base.input,
      data: { candidateArtifact: base.identity },
    } satisfies AgentSkillInput, {
      ...base.ports,
      readArtifact: async () => ({ identity: { ...base.identity, version: '2.0.0' }, canonicalJson: { candidate: base.candidate, evidence: [base.raw] }, evidenceIds: [base.raw.id] }),
    })
    expect(versionMismatch.result.status).toBe('failed')
    expect(versionMismatch.result.error?.code).toBe('LIEYING_CANDIDATE_ARTIFACT_MISMATCH')
  })

  it('keeps output evidence closure exact and never projects unreferenced IDs', async () => {
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const execution = await createLieyingPortableModule().prepare(base.input.context, base.input, base.ports)
    const resultIds = execution.result.evidenceRefs.map(({ id }) => id).sort()
    expect(execution.evidenceProjections.map(({ id }) => id).sort()).toEqual(resultIds)
    for (const artifact of execution.artifacts) {
      expect([...artifact.evidenceIds].sort()).toEqual(resultIds)
      const nested = JSON.stringify(artifact.canonicalJson)
      for (const id of artifact.evidenceIds) expect(nested).toContain(id)
    }
  })

  it('rejects nested evaluation drift, duplicate component keys, duplicate evidence IDs, and entity rebinding', async () => {
    const base = await buildPreparedCase({ resolvedCompanyId: 'company-1' })
    const execution = await createLieyingPortableModule().prepare(base.input.context, base.input, base.ports)
    const result = lieyingVerifyCompanyIdentityResultSchema.parse(execution.result)
    if (result.status !== 'completed') throw new Error('fixture must complete for adversarial result checks')

    const nestedScoreDrift = structuredClone(result)
    nestedScoreDrift.data.artifact.evaluation = {
      ...nestedScoreDrift.data.evaluation,
      identityStrength: (nestedScoreDrift.data.evaluation.identityStrength ?? 0) - 1,
    }
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse(nestedScoreDrift)).toThrow()

    const duplicateComponent = structuredClone(result)
    duplicateComponent.data.evaluation.components[1] = duplicateComponent.data.evaluation.components[0]!
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse(duplicateComponent)).toThrow()

    const duplicateArtifactEvidence = structuredClone(result)
    duplicateArtifactEvidence.data.artifact.evidenceIds = [base.raw.id, base.raw.id]
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse(duplicateArtifactEvidence)).toThrow()

    const emptyArtifactEvidence = structuredClone(result)
    emptyArtifactEvidence.data.artifact.evidenceIds = []
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse(emptyArtifactEvidence)).toThrow()

    const rebinding = structuredClone(result)
    rebinding.data.artifact.entityId = 'company-rebound'
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse(rebinding)).toThrow()

    const resolvedCompanyRebinding = structuredClone(result)
    resolvedCompanyRebinding.data.artifact.resolvedCompanyId = 'company-rebound'
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse(resolvedCompanyRebinding)).toThrow()
  })

  it('produces byte-identical prepared output when the raw evidence collection is reordered', async () => {
    const reordered = await buildReorderedEvidenceCases()
    const reorderedEveryCollection = await buildReorderedEvidenceCases(true)
    const module = createLieyingPortableModule()
    const first = await module.prepare(reordered.input.context, reordered.input, reordered.ports([reordered.rawA, reordered.rawB]))
    const second = await module.prepare(reordered.input.context, reordered.input, reordered.ports([reordered.rawB, reordered.rawA]))
    const third = await module.prepare(reorderedEveryCollection.input.context, reorderedEveryCollection.input, reorderedEveryCollection.ports([reorderedEveryCollection.rawA, reorderedEveryCollection.rawB]))
    expect(first.result.status).toBe('completed')
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    expect(JSON.stringify(third)).toBe(JSON.stringify(first))
  })

  it('replays exact output and conflicts on changed evidence/profile/asOf/content identity', async () => {
    const caseRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/verify-company-identity/verify-completed', import.meta.url))
    const snapshot = await FileCaseReader.open(caseRoot)
    const prepared = preparedAgentExecutionSchema.parse(await createLieyingPortableModule().prepare(
      snapshot.manifest.context,
      snapshot.input,
      snapshot.ports,
    ))
    const tempRoot = await mkdtemp(join(tmpdir(), 'aivoya-lieying-output-'))
    const outputRoot = join(tempRoot, 'output')
    try {
      const first = await FileOutputStore.commit({ outputRoot, portableCase: snapshot.manifest, prepared })
      const replay = await FileOutputStore.commit({ outputRoot, portableCase: snapshot.manifest, prepared })
      expect(replay).toEqual({ ...first, replayed: true })

      const changed = (change: (manifest: typeof snapshot.manifest) => typeof snapshot.manifest) =>
        change(structuredClone(snapshot.manifest))
      const cases = [
        changed((manifest) => ({ ...manifest, input: { ...manifest.input, fingerprint: '1'.repeat(64) } })),
        changed((manifest) => ({ ...manifest, evidence: manifest.evidence.map((entry) => ({ ...entry, fingerprint: '2'.repeat(64) })) })),
        changed((manifest) => ({ ...manifest, context: { ...manifest.context, asOf: '2026-08-14T00:00:00.000Z' }, input: { ...manifest.input, fingerprint: '3'.repeat(64) } })),
        changed((manifest) => ({ ...manifest, artifacts: manifest.artifacts.map((entry) => ({ ...entry, contentFingerprint: '4'.repeat(64) })) })),
      ]
      for (const portableCase of cases) {
        await expect(FileOutputStore.commit({ outputRoot, portableCase, prepared })).rejects.toBeInstanceOf(PortableOutputConflictError)
      }
    } finally {
      await rm(tempRoot, { recursive: true, force: true })
    }
  })

  it('runs all four authorized static fixtures through the shared CLI on fresh output paths', async () => {
    const fixtureRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/verify-company-identity', import.meta.url))
    const fixtureCases = [
      ['verify-completed', 'completed'],
      ['verify-needs-review', 'needs_review'],
      ['verify-stopped', 'stopped'],
      ['verify-failed', 'failed'],
    ] as const
    const outputRoot = await mkdtemp(join(tmpdir(), 'aivoya-lieying-cli-'))
    try {
      for (const [fixtureName, expectedStatus] of fixtureCases) {
        const stdout: string[] = []
        const stderr: string[] = []
        const exitCode = await runPortableAgentCli([
          '--case', join(fixtureRoot, fixtureName),
          '--out', join(outputRoot, `${fixtureName}-fresh-output`),
          '--module', 'lieying',
        ], {
          stdout: (line) => stdout.push(line),
          stderr: (line) => stderr.push(line),
        }, {
          moduleRegistry: new PortableAgentModuleRegistry([createLieyingPortableModule()]),
        })
        expect(exitCode).toBe(0)
        expect(stderr).toEqual([])
        expect(stdout).toHaveLength(1)
        expect(JSON.parse(stdout[0]!)).toMatchObject({
          status: 'ok',
          agentId: 'lieying',
          runStatus: expectedStatus,
          replayed: false,
        })
        const snapshot = await FileCaseReader.open(join(fixtureRoot, fixtureName))
        const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
        const manifest = toAgentSkillResultManifest(prepared.result)
        if (expectedStatus === 'stopped' || expectedStatus === 'failed') {
          expect(manifest.evidence_refs).toEqual([])
          expect(manifest.next_handoffs).toEqual([])
        } else {
          const data = manifest.data as { artifact?: { evidenceIds: string[] }; reviewArtifact?: { evidenceIds: string[] } }
          const artifact = expectedStatus === 'completed' ? data.artifact : data.reviewArtifact
          expect(artifact).toBeDefined()
          expect(new Set(artifact!.evidenceIds)).toEqual(new Set(manifest.evidence_refs.map(({ id }) => id)))
        }
      }
    } finally {
      await rm(outputRoot, { recursive: true, force: true })
    }
  })
})

type PreparedCase = {
  input: AgentSkillInput
  candidate: ReturnType<typeof createCanonicalCandidateCompany>
  raw: ReturnType<typeof createRawDiscoveryEvidence>
  evidenceRef: ReturnType<typeof agentEvidenceRefSchema.parse>
  identity: {
    artifactId: string
    artifactType: 'candidate_company'
    schemaVersion: 'candidate-company/v1'
    version: string
    fingerprint: string
    contentFingerprint: string
    tenantId: string
    entityId: string
    rawEvidenceIds: string[]
  }
  ports: {
    readArtifact: (identity: unknown) => Promise<{ identity: PreparedCase['identity']; canonicalJson: Record<string, unknown>; evidenceIds: string[] }>
    readEvidence: (id: string) => Promise<ReturnType<typeof agentEvidenceRefSchema.parse>>
    readSource: (id: string) => Promise<Uint8Array>
    readProviderFixture: (id: string) => Promise<Record<string, unknown>>
  }
}

type BuildCaseOptions = {
  readonly resolvedCompanyId?: string
  readonly evidenceExpiresAt?: string
  readonly isOperating?: boolean
  readonly evidenceConfidence?: number
  readonly omitDomain?: boolean
  readonly asOf?: string
  readonly idempotencyKey?: string
}

async function buildPreparedCase(options: BuildCaseOptions = {}) : Promise<PreparedCase> {
  const asOf = options.asOf ?? AS_OF
  const raw = createRawDiscoveryEvidence({
    tenantId: TENANT,
    providerId: 'importyeti',
    providerRecordId: 'company-1',
    payload: { name: 'Buyer', domain: 'buyer.example' },
    retrievedAt: AS_OF,
    evidence: {
      tenantId: TENANT,
      referenceKind: 'canonical',
      sourceType: 'public_business',
      sourceId: 'importyeti',
      claim: 'Buyer listing.',
      capturedAt: AS_OF,
      ...(options.evidenceExpiresAt ? { expiresAt: options.evidenceExpiresAt } : {}),
      confidence: options.evidenceConfidence ?? 0.2,
      critical: false,
    },
  })
  const reference = { tenantId: TENANT, rawEvidenceId: raw.id }
  const run = createDiscoveryRunDefinition({
    draft: {
      tenantId: TENANT,
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'strategy/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      startedAt: AS_OF,
      providerRequests: [{
        tenantId: TENANT,
        providerId: 'importyeti',
        providerRequestId: 'request-1',
        requestFingerprint: 'c'.repeat(64),
        requestedAt: AS_OF,
        rawEvidenceRefs: [reference],
      }],
      warnings: [],
    },
    evidence: [raw],
  })
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run,
    evidence: [raw],
    draft: {
      tenantId: TENANT,
      ...(options.resolvedCompanyId !== undefined ? { resolvedCompanyId: options.resolvedCompanyId } : {}),
      discoveryRunId: run.id,
      discoveredAt: AS_OF,
      providerIdentities: [{
        tenantId: TENANT,
        providerId: 'importyeti',
        providerCompanyId: 'company-1',
        state: 'OBSERVED',
        confidence: options.evidenceConfidence ?? 0.2,
        evidenceRefs: [reference],
        provenance: { evidenceRefs: [reference] },
      }],
      facts: [
        { key: 'companyName', state: 'OBSERVED', value: 'Buyer', evidenceRefs: [reference], explanation: 'Explicit company name.' },
        ...(options.omitDomain ? [] : [{ key: 'domain', state: 'OBSERVED' as const, value: 'buyer.example', evidenceRefs: [reference], explanation: 'Explicit domain.' }]),
        { key: 'isOperating', state: 'OBSERVED', value: options.isOperating ?? true, evidenceRefs: [reference], explanation: 'Explicit operating status.' },
      ],
      conflicts: [],
      provenance: { tenantId: TENANT, discoveryRunId: run.id, evidenceRefs: [reference] },
      warnings: [],
    },
  })
  const evidenceRef = agentEvidenceRefSchema.parse({
    id: raw.id,
    tenantId: TENANT,
    referenceKind: 'canonical_external',
    sourceType: 'public_business',
    sourceId: 'importyeti',
    claim: 'Buyer listing.',
    capturedAt: AS_OF,
    ...(options.evidenceExpiresAt ? { expiresAt: options.evidenceExpiresAt } : {}),
    confidence: options.evidenceConfidence ?? 0.2,
    critical: false,
  })
  const identity = {
    artifactId: 'candidate-company-artifact-1',
    artifactType: 'candidate_company' as const,
    schemaVersion: 'candidate-company/v1' as const,
    version: '1.0.0',
    fingerprint: candidate.fingerprint,
    contentFingerprint: computeAgentCanonicalFingerprint({ candidate, evidence: [raw] }),
    tenantId: TENANT,
      entityId: candidate.id,
      rawEvidenceIds: [raw.id],
  }
  const input: AgentSkillInput = {
    context: {
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'lieying',
      agentRunId: '66666666-6666-4666-8666-666666666666',
      skillRunId: '77777777-7777-4777-8777-777777777777',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'd'.repeat(64),
      idempotencyKey: options.idempotencyKey ?? 'lieying-portable-case',
      asOf,
    },
    data: { candidateArtifact: identity },
    evidenceRefs: [evidenceRef],
  }
  return {
    input,
    candidate,
    raw,
    evidenceRef,
    identity,
    ports: {
      readArtifact: async () => ({ identity, canonicalJson: { candidate, evidence: [raw] }, evidenceIds: [raw.id] }),
      readEvidence: async () => evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => ({}),
    },
  }
}

type ReorderedEvidenceCases = {
  readonly input: AgentSkillInput
  readonly rawA: ReturnType<typeof createRawDiscoveryEvidence>
  readonly rawB: ReturnType<typeof createRawDiscoveryEvidence>
  readonly ports: (evidence: readonly [ReturnType<typeof createRawDiscoveryEvidence>, ReturnType<typeof createRawDiscoveryEvidence>]) => PreparedCase['ports']
}

async function buildReorderedEvidenceCases(reverseCollections = false): Promise<ReorderedEvidenceCases> {
  const rawA = createRawDiscoveryEvidence({
    tenantId: TENANT,
    providerId: 'importyeti',
    providerRecordId: 'company-1',
    payload: { name: 'Buyer', domain: 'buyer.example', source: 'a' },
    retrievedAt: AS_OF,
    evidence: { tenantId: TENANT, referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'importyeti', claim: 'Buyer listing A.', capturedAt: AS_OF, confidence: 0.2, critical: false },
  })
  const rawB = createRawDiscoveryEvidence({
    tenantId: TENANT,
    providerId: 'importyeti',
    providerRecordId: 'company-2',
    payload: { name: 'Buyer', domain: 'buyer.example', source: 'b' },
    retrievedAt: AS_OF,
    evidence: { tenantId: TENANT, referenceKind: 'canonical', sourceType: 'public_business', sourceId: 'importyeti', claim: 'Buyer listing B.', capturedAt: AS_OF, confidence: 0.4, critical: false },
  })
  const refs = [
    { tenantId: TENANT, rawEvidenceId: rawA.id },
    { tenantId: TENANT, rawEvidenceId: rawB.id },
  ].sort((left, right) => left.rawEvidenceId < right.rawEvidenceId ? -1 : left.rawEvidenceId > right.rawEvidenceId ? 1 : 0)
  const draftRefs = reverseCollections ? [...refs].reverse() : refs
  const draftEvidence = reverseCollections ? [rawB, rawA] : [rawA, rawB]
  const run = createDiscoveryRunDefinition({
    draft: {
      tenantId: TENANT,
      productQualificationProfileVersion: 'profile/1',
      productQualificationProfileFingerprint: 'a'.repeat(64),
      searchStrategyVersion: 'strategy/1',
      searchStrategyFingerprint: 'b'.repeat(64),
      startedAt: AS_OF,
      providerRequests: [{ tenantId: TENANT, providerId: 'importyeti', providerRequestId: 'request-1', requestFingerprint: 'c'.repeat(64), requestedAt: AS_OF, rawEvidenceRefs: refs }],
      warnings: [],
    },
    evidence: draftEvidence,
  })
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run,
    evidence: draftEvidence,
    draft: {
      tenantId: TENANT,
      resolvedCompanyId: 'company-1',
      discoveryRunId: run.id,
      discoveredAt: AS_OF,
      providerIdentities: [{ tenantId: TENANT, providerId: 'importyeti', providerCompanyId: 'company-1', state: 'OBSERVED', confidence: 0.4, evidenceRefs: draftRefs, provenance: { evidenceRefs: draftRefs } }],
      facts: (reverseCollections ? [
        { key: 'isOperating', state: 'OBSERVED' as const, value: true, evidenceRefs: draftRefs, explanation: 'Corroborated operating status.' },
        { key: 'domain', state: 'OBSERVED' as const, value: 'buyer.example', evidenceRefs: draftRefs, explanation: 'Corroborated domain.' },
        { key: 'companyName', state: 'OBSERVED' as const, value: 'Buyer', evidenceRefs: draftRefs, explanation: 'Corroborated company name.' },
      ] : [
        { key: 'companyName', state: 'OBSERVED' as const, value: 'Buyer', evidenceRefs: draftRefs, explanation: 'Corroborated company name.' },
        { key: 'domain', state: 'OBSERVED' as const, value: 'buyer.example', evidenceRefs: draftRefs, explanation: 'Corroborated domain.' },
        { key: 'isOperating', state: 'OBSERVED' as const, value: true, evidenceRefs: draftRefs, explanation: 'Corroborated operating status.' },
      ]),
      conflicts: (reverseCollections ? [
        { field: 'domain', severity: 'low' as const, resolution: 'visible' as const, evidenceRefs: draftRefs, explanation: 'Visible domain agreement.' },
        { field: 'address', severity: 'low' as const, resolution: 'visible' as const, evidenceRefs: draftRefs, explanation: 'Visible address agreement.' },
      ] : [
        { field: 'address', severity: 'low' as const, resolution: 'visible' as const, evidenceRefs: draftRefs, explanation: 'Visible address agreement.' },
        { field: 'domain', severity: 'low' as const, resolution: 'visible' as const, evidenceRefs: draftRefs, explanation: 'Visible domain agreement.' },
      ]),
      provenance: { tenantId: TENANT, discoveryRunId: run.id, evidenceRefs: draftRefs },
      warnings: [],
    },
  })
  const evidenceRefs = (reverseCollections ? [...refs].reverse() : refs).map((ref) => agentEvidenceRefSchema.parse({
    id: ref.rawEvidenceId,
    tenantId: TENANT,
    referenceKind: 'canonical_external',
    sourceType: 'public_business',
    sourceId: 'importyeti',
    claim: ref.rawEvidenceId === rawA.id ? 'Buyer listing A.' : 'Buyer listing B.',
    capturedAt: AS_OF,
    confidence: ref.rawEvidenceId === rawA.id ? 0.2 : 0.4,
    critical: false,
  }))
    const identity = {
    artifactId: 'candidate-company-artifact-reordered',
    artifactType: 'candidate_company' as const,
    schemaVersion: 'candidate-company/v1' as const,
    version: '1.0.0',
    fingerprint: candidate.fingerprint,
    contentFingerprint: computeAgentCanonicalFingerprint({
      candidate,
      evidence: [rawA, rawB].sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
    }),
    tenantId: TENANT,
      entityId: candidate.id,
      rawEvidenceIds: refs.map(({ rawEvidenceId }) => rawEvidenceId),
  }
  const input: AgentSkillInput = {
    context: {
      tenantId: TENANT,
      actorId: ACTOR,
      agentId: 'lieying',
      agentRunId: '66666666-6666-4666-8666-666666666666',
      skillRunId: '77777777-7777-4777-8777-777777777777',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'd'.repeat(64),
      idempotencyKey: 'lieying-reordered-evidence',
      asOf: AS_OF,
    },
    data: { candidateArtifact: identity },
    evidenceRefs,
  }
  return {
    input,
    rawA,
    rawB,
    ports: (evidence) => ({
      readArtifact: async () => ({ identity, canonicalJson: { candidate, evidence }, evidenceIds: identity.rawEvidenceIds }),
      readEvidence: async (id) => evidenceRefs.find((ref) => ref.id === id)!,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => ({}),
    }),
  }
}
