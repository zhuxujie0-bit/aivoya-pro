import { describe, expect, it } from 'vitest'

import {
  AGENT_IDS,
  AGENT_SKILL_IDS,
  type AgentSkillResult,
} from '@aivoya/contracts'

import {
  PORTABLE_CASE_SCHEMA_VERSION,
  PORTABLE_RUN_SCHEMA_VERSION,
  agentPortableCaseSchema,
  agentPortableRunSchema,
  computePortableCaseInputFingerprint,
  portableRelativePathSchema,
  preparedAgentExecutionSchema,
  type PortableAgentModule,
} from './contracts.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const NOW = '2026-08-13T09:00:00.000Z'
const FINGERPRINT = 'a'.repeat(64)

const evidence = {
  id: 'evidence-1',
  tenantId: TENANT_ID,
  referenceKind: 'knowledge_evidence' as const,
  sourceType: 'tenant_document' as const,
  sourceId: 'product-file-1',
  claim: 'The product document states that OEM service is supported.',
  capturedAt: NOW,
  confidence: 0.9,
}

const context = {
  tenantId: TENANT_ID,
  actorId: ACTOR_ID,
  agentId: 'xiwei' as const,
  agentRunId: RUN_ID,
  skillRunId: SKILL_RUN_ID,
  productProfileVersion: 'profile/1',
  productProfileFingerprint: FINGERPRINT,
  idempotencyKey: 'portable-case-1',
  asOf: NOW,
}

const result: AgentSkillResult = {
  status: 'completed',
  skillId: 'xiwei/build-product-profile',
  data: { artifactId: 'profile-artifact-1' },
  evidenceRefs: [evidence],
  telemetry: {
    durationMs: 10,
    toolCalls: 0,
    modelVersion: 'deterministic',
    promptVersion: 'none',
  },
  nextHandoffs: ['guanlan/research-target-market'],
}

function portableCase() {
  return {
    schemaVersion: PORTABLE_CASE_SCHEMA_VERSION,
    caseId: 'xiwei-build-completed',
    agentId: 'xiwei',
    skillId: 'xiwei/build-product-profile',
    moduleVersion: 'xiwei-runtime/1',
    contractVersion: 'agent-runtime/1',
    context,
    input: { path: 'input.json', fingerprint: FINGERPRINT },
    artifacts: [{
      id: 'bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: FINGERPRINT,
      contentFingerprint: 'b'.repeat(64),
      tenantId: TENANT_ID,
      entityId: 'product-1',
      path: 'artifacts/bundle-1.json',
    }],
    evidence: [{
      id: evidence.id,
      tenantId: TENANT_ID,
      fingerprint: 'c'.repeat(64),
      path: 'evidence/evidence-1.json',
    }],
    sources: [{
      id: 'source-1',
      path: 'sources/product.txt',
      mediaType: 'text/plain',
      sha256: FINGERPRINT,
      sizeBytes: 100,
    }],
    providerFixtures: [{
      id: 'fixture-1',
      adapterId: 'xiwei.normalized-observations/1',
      path: 'providers/observations.json',
      fingerprint: FINGERPRINT,
    }],
    output: { identity: 'xiwei-build-output-1', idempotencyFingerprint: FINGERPRINT },
  }
}

function preparedExecution() {
  return {
    tenantId: TENANT_ID,
    result,
    artifacts: [{
      artifactId: 'profile-artifact-1',
      entityId: 'product-1',
      artifactType: 'product_qualification_profile_ref',
      schemaVersion: 'product-qualification-profile-v2-2/1',
      version: 'profile/1',
      fingerprint: FINGERPRINT,
      canonicalJson: { productId: 'product-1', profileVersion: 'profile/1' },
      evidenceIds: [evidence.id],
    }],
    domainMutations: [{
      domainType: 'product_qualification_profile',
      identity: 'product-1:profile/1',
      schemaVersion: 'product-qualification-profile-v2-2/1',
      version: 'profile/1',
      fingerprint: FINGERPRINT,
      canonicalJson: { productId: 'product-1', profileVersion: 'profile/1' },
      evidenceIds: [evidence.id],
    }],
    evidenceProjections: [evidence],
  }
}

describe('portable runtime contract surface', () => {
  it('uses stable version identifiers and the exact Foundation registries', () => {
    expect(PORTABLE_CASE_SCHEMA_VERSION).toBe('agent-portable-case/1')
    expect(PORTABLE_RUN_SCHEMA_VERSION).toBe('agent-portable-run/1')
    expect(AGENT_IDS).toHaveLength(8)
    expect(AGENT_SKILL_IDS).toHaveLength(24)
  })

  it('exposes a provider-neutral module boundary', () => {
    const module: PortableAgentModule = {
      agentId: 'xiwei',
      moduleVersion: 'xiwei-runtime/1',
      skillIds: ['xiwei/build-product-profile'],
      prepare: async (_context, parsedInput) => ({
        ...preparedExecution(),
        result: { ...result, data: parsedInput.data },
      }),
    }
    expect(module.agentId).toBe('xiwei')
  })
})

describe('portable relative paths', () => {
  it.each([
    'input.json',
    'artifacts/bundle-1.json',
    'sources/product data.txt',
  ])('accepts normalized case-relative path %j', (path) => {
    expect(portableRelativePathSchema.parse(path)).toBe(path)
  })

  it.each([
    '', '.', '..', '../secret', 'a/../secret', '/absolute/path',
    'C:\\secret.json', 'a\\b.json', 'a//b.json', './input.json', 'a/./b.json',
  ])('rejects unsafe or non-canonical path %j', (path) => {
    expect(() => portableRelativePathSchema.parse(path)).toThrow()
  })
})

describe('portable case contract', () => {
  it('accepts one strict self-contained case manifest', () => {
    expect(agentPortableCaseSchema.parse(portableCase())).toEqual(portableCase())
  })

  it('rejects unknown or wrong-owner Agent/Skill combinations', () => {
    expect(() => agentPortableCaseSchema.parse({ ...portableCase(), agentId: 'nova' })).toThrow()
    expect(() => agentPortableCaseSchema.parse({
      ...portableCase(),
      agentId: 'zhiyin',
      skillId: 'xiwei/build-product-profile',
      context: { ...context, agentId: 'zhiyin' },
    })).toThrow()
  })

  it('binds the manifest to its Agent while allowing caller-owned run and input identities', () => {
    expect(() => agentPortableCaseSchema.parse({
      ...portableCase(),
      context: { ...context, skillRunId: '55555555-5555-4555-8555-555555555555' },
      input: { ...portableCase().input, fingerprint: 'b'.repeat(64) },
    })).not.toThrow()
    expect(() => agentPortableCaseSchema.parse({
      ...portableCase(),
      agentId: 'guanlan',
    })).toThrow()
  })

  it('rejects duplicate logical ids and case-insensitive path collisions', () => {
    const original = portableCase()
    expect(() => agentPortableCaseSchema.parse({
      ...original,
      artifacts: [...original.artifacts, { ...original.artifacts[0] }],
    })).toThrow()
    expect(() => agentPortableCaseSchema.parse({
      ...original,
      evidence: [...original.evidence, {
        id: 'evidence-2', tenantId: TENANT_ID, path: 'Artifacts/BUNDLE-1.json',
        fingerprint: 'd'.repeat(64),
      }],
    })).toThrow()
  })

  it('rejects unbounded sources and case-controlled executable provider paths', () => {
    const original = portableCase()
    expect(() => agentPortableCaseSchema.parse({
      ...original,
      sources: [{ ...original.sources[0], sizeBytes: 100_000_001 }],
    })).toThrow()
    expect(() => agentPortableCaseSchema.parse({
      ...original,
      providerFixtures: [{ ...original.providerFixtures[0], adapterId: '../execute-me' }],
    })).toThrow()
  })

  it('rejects undeclared manifest channels and bounded identifier overflow', () => {
    expect(() => agentPortableCaseSchema.parse({
      ...portableCase(),
      output: { ...portableCase().output, authorization: 'Bearer secret' },
    })).toThrow()
    expect(() => agentPortableCaseSchema.parse({
      ...portableCase(),
      caseId: '界'.repeat(400_000),
    })).toThrow()
  })

  it('fingerprints semantic case inputs while ignoring storage-only relative paths', () => {
    const original = agentPortableCaseSchema.parse(portableCase())
    const pathOnly = agentPortableCaseSchema.parse({
      ...portableCase(),
      input: { ...portableCase().input, path: 'renamed-input.json' },
      artifacts: [{ ...portableCase().artifacts[0], path: 'renamed/artifact.json' }],
      evidence: [{ ...portableCase().evidence[0], path: 'renamed/evidence.json' }],
      sources: [{ ...portableCase().sources[0], path: 'renamed/source.txt' }],
      providerFixtures: [{ ...portableCase().providerFixtures[0], path: 'renamed/provider.json' }],
    })
    const changedSource = agentPortableCaseSchema.parse({
      ...portableCase(),
      sources: [{ ...portableCase().sources[0], sha256: 'e'.repeat(64) }],
    })

    expect(computePortableCaseInputFingerprint(pathOnly)).toBe(computePortableCaseInputFingerprint(original))
    expect(computePortableCaseInputFingerprint(changedSource)).not.toBe(
      computePortableCaseInputFingerprint(original),
    )
  })
})

describe('prepared Agent execution contract', () => {
  it('accepts a completed result with typed artifacts, domain mutations, and closed evidence', () => {
    expect(preparedAgentExecutionSchema.parse(preparedExecution())).toEqual(preparedExecution())
  })

  it('requires every prepared artifact to declare its downstream entity binding', () => {
    const execution = preparedExecution()
    const unbound: Record<string, unknown> = { ...execution.artifacts[0]! }
    delete unbound.entityId
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      artifacts: [unbound],
    })).toThrow(/entity/i)
  })

  it.each(['needs_review', 'stopped', 'failed'] as const)(
    'rejects canonical domain mutations for %s',
    (status) => {
      const execution = preparedExecution()
      const terminalResult = {
        ...execution.result,
        status,
        nextHandoffs: [],
        ...(status === 'failed'
          ? { evidenceRefs: [], error: { code: 'FAILED', message: 'Safe failure.', retryable: false } }
          : {}),
      }
      expect(() => preparedAgentExecutionSchema.parse({
        ...execution,
        result: terminalResult,
      })).toThrow()
    },
  )

  it('allows a needs-review proposal artifact but no domain mutation', () => {
    const execution = preparedExecution()
    expect(preparedAgentExecutionSchema.parse({
      ...execution,
      result: { ...execution.result, status: 'needs_review', nextHandoffs: [] },
      artifacts: [{ ...execution.artifacts[0], artifactType: 'product_profile_proposal' }],
      domainMutations: [],
    }).result.status).toBe('needs_review')
  })

  it.each(['stopped', 'failed'] as const)('rejects secondary artifacts for %s', (status) => {
    const execution = preparedExecution()
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      result: {
        ...execution.result,
        status,
        evidenceRefs: status === 'failed' ? [] : execution.result.evidenceRefs,
        nextHandoffs: [],
        ...(status === 'failed'
          ? { error: { code: 'FAILED', message: 'Safe failure.', retryable: false } }
          : {}),
      },
      domainMutations: [],
    })).toThrow()
  })

  it('rejects duplicate artifacts and unclosed or cross-tenant evidence', () => {
    const execution = preparedExecution()
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      artifacts: [...execution.artifacts, { ...execution.artifacts[0] }],
    })).toThrow()
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      artifacts: [{ ...execution.artifacts[0], evidenceIds: ['missing-evidence'] }],
    })).toThrow()
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      evidenceProjections: [{ ...evidence, tenantId: '99999999-9999-4999-8999-999999999999' }],
    })).toThrow()
    const foreignEvidence = {
      ...evidence,
      tenantId: '99999999-9999-4999-8999-999999999999',
    }
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      result: { ...execution.result, evidenceRefs: [foreignEvidence] },
      evidenceProjections: [foreignEvidence],
    })).toThrow()
  })

  it('accepts semantically identical evidence regardless of object key insertion order', () => {
    const execution = preparedExecution()
    const reorderedEvidence = {
      confidence: evidence.confidence,
      capturedAt: evidence.capturedAt,
      claim: evidence.claim,
      sourceId: evidence.sourceId,
      sourceType: evidence.sourceType,
      referenceKind: evidence.referenceKind,
      tenantId: evidence.tenantId,
      id: evidence.id,
    }
    expect(preparedAgentExecutionSchema.parse({
      ...execution,
      evidenceProjections: [reorderedEvidence],
    }).result.status).toBe('completed')
  })

  it('rejects unsafe artifact/domain JSON and payloads over 1 MiB UTF-8', () => {
    const execution = preparedExecution()
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      artifacts: [{ ...execution.artifacts[0], canonicalJson: { providerPayload: { raw: true } } }],
    })).toThrow()
    expect(() => preparedAgentExecutionSchema.parse({
      ...execution,
      domainMutations: [{ ...execution.domainMutations[0], canonicalJson: { value: '界'.repeat(400_000) } }],
    })).toThrow()
  })
})

describe('portable run record contract', () => {
  it('accepts only relative output paths and strict semantic lineage', () => {
    const run = {
      schemaVersion: PORTABLE_RUN_SCHEMA_VERSION,
      caseId: 'xiwei-build-completed',
      tenantId: TENANT_ID,
      agentId: 'xiwei',
      skillId: 'xiwei/build-product-profile',
      moduleVersion: 'xiwei-runtime/1',
      contractVersion: 'agent-runtime/1',
      outputIdentity: 'xiwei-build-output-1',
      idempotencyFingerprint: FINGERPRINT,
      inputFingerprint: FINGERPRINT,
      semanticOutputFingerprint: 'b'.repeat(64),
      status: 'completed',
      replayed: false,
      outputPaths: {
        result: 'result.json',
        artifacts: ['artifacts/profile-artifact-1.json'],
        domain: ['domain/product_qualification_profile/product-1.json'],
        evidence: ['evidence/evidence-1.json'],
      },
      sourceLineage: [{
        artifactId: 'bundle-1',
        artifactType: 'product_evidence_bundle',
        schemaVersion: 'xiwei-product-evidence-bundle/1',
        version: 'bundle/1',
        fingerprint: FINGERPRINT,
        contentFingerprint: 'b'.repeat(64),
      }],
    }
    expect(agentPortableRunSchema.parse(run)).toEqual(run)
    const unscopedRun: Record<string, unknown> = { ...run }
    delete unscopedRun.tenantId
    expect(() => agentPortableRunSchema.parse(unscopedRun)).toThrow(/tenant/i)
    expect(() => agentPortableRunSchema.parse({
      ...run,
      outputPaths: { ...run.outputPaths, result: '/tmp/result.json' },
    })).toThrow()
    expect(() => agentPortableRunSchema.parse({
      ...run,
      agentId: 'zhiyin',
    })).toThrow()
    expect(() => agentPortableRunSchema.parse({
      ...run,
      sourceLineage: [...run.sourceLineage, { ...run.sourceLineage[0] }],
    })).toThrow()
  })
})
