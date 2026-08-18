import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { FileCaseReader, type PreparedAgentExecution } from '@aivoya/agent-portable-runtime'
import { createLieyingPortableModule } from '@aivoya/buyer-qualification'
import {
  computeAgentCanonicalFingerprint,
  lieyingVerifyCompanyIdentityInputSchema,
  toSafeAgentInputSnapshot,
} from '@aivoya/contracts'

import {
  LIEYING_POSTGRES_WORKER_IDEMPOTENCY_KEY,
  LieyingVerificationRuntimeError,
  assertLieyingPreparedExecution,
  createLieyingCandidateReadPorts,
  reconstructLieyingVerificationInput,
} from './lieying-verification-runtime.js'

const CASE_ROOT = fileURLToPath(new URL(
  '../../../buyer-qualification/test/fixtures/lieying-portable/verify-company-identity/verify-completed',
  import.meta.url,
))

async function completedCase() {
  const portableCase = await FileCaseReader.open(CASE_ROOT)
  const input = lieyingVerifyCompanyIdentityInputSchema.parse(portableCase.input)
  const identity = input.data.candidateArtifact
  const resolved = await portableCase.ports.readArtifact(identity)
  const canonical = resolved.canonicalJson as {
    candidate: Record<string, unknown>
    evidence: Array<Record<string, unknown>>
  }
  return { portableCase, input, identity, resolved, canonical }
}

describe('Lieying PostgreSQL verification adapter', () => {
  it('reconstructs only the retry-mutable run identity from a safe snapshot', async () => {
    const { input } = await completedCase()
    const snapshot = toSafeAgentInputSnapshot(input)
    const rebound = reconstructLieyingVerificationInput(snapshot, {
      agentRunId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      skillRunId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    })

    expect(rebound).toEqual({
      ...input,
      context: {
        ...input.context,
        agentRunId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        skillRunId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        idempotencyKey: LIEYING_POSTGRES_WORKER_IDEMPOTENCY_KEY,
      },
    })
    expect(() => reconstructLieyingVerificationInput({ ...snapshot, data: {} }, {
      agentRunId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      skillRunId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    })).toThrow(LieyingVerificationRuntimeError)
  })

  it('binds the exact Candidate and RawDiscoveryEvidence closure and fails closed on other ports', async () => {
    const { input, identity, resolved, canonical } = await completedCase()
    const ports = createLieyingCandidateReadPorts({
      tenantId: input.context.tenantId,
      input,
      snapshot: canonical as never,
    })

    await expect(ports.readArtifact(identity)).resolves.toEqual(resolved)
    await expect(ports.readEvidence(identity.rawEvidenceIds[0]!)).resolves.toEqual(input.evidenceRefs[0])
    await expect(ports.readSource('source-not-authorized')).rejects.toThrow(LieyingVerificationRuntimeError)
    await expect(ports.readProviderFixture('provider-not-authorized')).rejects.toThrow(LieyingVerificationRuntimeError)

    const rebound = { ...identity, contentFingerprint: '0'.repeat(64) }
    await expect(ports.readArtifact(rebound)).rejects.toThrow(LieyingVerificationRuntimeError)
  })

  it('rejects more than 100 canonical evidence records instead of truncating', async () => {
    const { input, canonical } = await completedCase()
    const evidence = Array.from({ length: 101 }, (_, index) => ({
      ...canonical.evidence[0],
      id: `raw-discovery:${index.toString().padStart(64, '0')}`,
      evidence: {
        ...(canonical.evidence[0]!.evidence as Record<string, unknown>),
        id: `raw-discovery:${index.toString().padStart(64, '0')}`,
      },
    }))

    expect(() => createLieyingCandidateReadPorts({
      tenantId: input.context.tenantId,
      input,
      snapshot: { candidate: canonical.candidate, evidence } as never,
    })).toThrow(LieyingVerificationRuntimeError)
  })

  it('lets the accepted module sanitize a declared content mismatch into the failed state', async () => {
    const { input, canonical } = await completedCase()
    const changedInput = lieyingVerifyCompanyIdentityInputSchema.parse({
      ...input,
      data: {
        candidateArtifact: {
          ...input.data.candidateArtifact,
          contentFingerprint: '0'.repeat(64),
        },
      },
    })
    const ports = createLieyingCandidateReadPorts({
      tenantId: input.context.tenantId,
      input: changedInput,
      snapshot: canonical as never,
    })

    const prepared = await createLieyingPortableModule().prepare(changedInput.context, changedInput, ports)

    expect(prepared.result.status).toBe('failed')
    expect(prepared.result.error?.code).toBe('LIEYING_CONTENT_FINGERPRINT_MISMATCH')
    expect(prepared.artifacts).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
  })

  it('binds the PostgreSQL Candidate projection to canonical version 1.0.0', async () => {
    const { input, canonical } = await completedCase()
    const changedInput = lieyingVerifyCompanyIdentityInputSchema.parse({
      ...input,
      data: {
        candidateArtifact: {
          ...input.data.candidateArtifact,
          version: 'candidate-revision/2',
        },
      },
    })
    const ports = createLieyingCandidateReadPorts({
      tenantId: input.context.tenantId,
      input: changedInput,
      snapshot: canonical as never,
    })

    const prepared = await createLieyingPortableModule().prepare(changedInput.context, changedInput, ports)

    expect(prepared.result.status).toBe('failed')
    expect(prepared.result.error?.code).toBe('LIEYING_CANDIDATE_ARTIFACT_MISMATCH')
  })

  it('accepts the exact Lieying prepared graph and rejects domain or artifact drift', async () => {
    const { input, canonical } = await completedCase()
    const ports = createLieyingCandidateReadPorts({
      tenantId: input.context.tenantId,
      input,
      snapshot: canonical as never,
    })
    const prepared = await createLieyingPortableModule().prepare(input.context, input, ports)

    expect(() => assertLieyingPreparedExecution(input.context, input, prepared, canonical as never)).not.toThrow()

    const domainDrift = {
      ...prepared,
      domainMutations: [{ mutationType: 'candidate.update', payload: {} }],
    } as unknown as PreparedAgentExecution
    expect(() => assertLieyingPreparedExecution(input.context, input, domainDrift, canonical as never))
      .toThrow(LieyingVerificationRuntimeError)

    const artifactDrift = structuredClone(prepared)
    artifactDrift.artifacts[0]!.canonicalJson = {
      ...artifactDrift.artifacts[0]!.canonicalJson,
      candidateId: 'candidate-company:rebound',
    }
    expect(() => assertLieyingPreparedExecution(input.context, input, artifactDrift, canonical as never))
      .toThrow(LieyingVerificationRuntimeError)
  })

  it('rejects a synchronously re-signed discoveryRunId that differs from the canonical Candidate snapshot', async () => {
    const { input, canonical } = await completedCase()
    const ports = createLieyingCandidateReadPorts({ tenantId: input.context.tenantId, input, snapshot: canonical as never })
    const prepared = await createLieyingPortableModule().prepare(input.context, input, ports)
    const tampered = resignCompletedArtifact(prepared, {
      discoveryRunId: 'discovery-run:rebound',
    })

    expect(() => assertLieyingPreparedExecution(
      input.context,
      input,
      tampered,
      canonical as never,
    )).toThrow(LieyingVerificationRuntimeError)
  })

  it('rejects a synchronously re-signed resolvedCompanyId that differs from the canonical Candidate snapshot', async () => {
    const { input, canonical } = await completedCase()
    const ports = createLieyingCandidateReadPorts({ tenantId: input.context.tenantId, input, snapshot: canonical as never })
    const prepared = await createLieyingPortableModule().prepare(input.context, input, ports)
    const tampered = resignCompletedArtifact(prepared, {
      resolvedCompanyId: 'company-rebound',
      entityId: 'company-rebound',
    })

    expect(() => assertLieyingPreparedExecution(
      input.context,
      input,
      tampered,
      canonical as never,
    )).toThrow(LieyingVerificationRuntimeError)
  })

  it('never synthesizes explicit business closure from isOperating=false', async () => {
    const { input, canonical } = await completedCase()
    const original = structuredClone(canonical.candidate) as {
      id: string
      fingerprint: string
      facts: Array<{ key: string, value?: unknown }>
    }
    const operating = original.facts.find(({ key }) => key === 'isOperating')
    if (!operating) throw new Error('fixture must contain isOperating')
    operating.value = false
    const candidatePayload = { ...original } as Record<string, unknown>
    delete candidatePayload.id
    delete candidatePayload.fingerprint
    const fingerprint = computeAgentCanonicalFingerprint(candidatePayload)
    const candidate = {
      ...candidatePayload,
      id: `candidate-company:${fingerprint}`,
      fingerprint,
    }
    const evidence = canonical.evidence
    const changedInput = lieyingVerifyCompanyIdentityInputSchema.parse({
      ...input,
      data: {
        candidateArtifact: {
          ...input.data.candidateArtifact,
          fingerprint,
          contentFingerprint: computeAgentCanonicalFingerprint({ candidate, evidence }),
          entityId: candidate.id,
        },
      },
    })

    const ports = createLieyingCandidateReadPorts({
      tenantId: changedInput.context.tenantId,
      input: changedInput,
      snapshot: { candidate, evidence } as never,
    })
    const resolved = await ports.readArtifact(changedInput.data.candidateArtifact)

    expect(resolved.canonicalJson).not.toHaveProperty('explicitBusinessClosed')
    expect((resolved.canonicalJson.candidate as typeof candidate).facts)
      .toContainEqual(expect.objectContaining({ key: 'isOperating', value: false }))
  })
})

function resignCompletedArtifact(
  prepared: PreparedAgentExecution,
  changes: { readonly discoveryRunId?: string, readonly resolvedCompanyId?: string, readonly entityId?: string },
): PreparedAgentExecution {
  const tampered = structuredClone(prepared)
  const result = tampered.result as typeof tampered.result & {
    data: {
      discoveryRunId: string
      resolvedCompanyId: string
      artifact: Record<string, unknown>
    }
  }
  const artifact = tampered.artifacts[0]!
  const canonical = {
    ...artifact.canonicalJson,
    ...(changes.discoveryRunId ? { discoveryRunId: changes.discoveryRunId } : {}),
    ...(changes.resolvedCompanyId ? { resolvedCompanyId: changes.resolvedCompanyId } : {}),
    ...(changes.entityId ? { entityId: changes.entityId } : {}),
  }
  const content = { ...canonical }
  for (const field of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
    delete content[field]
  }
  const fingerprint = computeAgentCanonicalFingerprint(content)
  const artifactId = `verified-company-identity:${fingerprint}`
  const signed = { ...canonical, artifactId, fingerprint, contentFingerprint: fingerprint }
  artifact.artifactId = artifactId
  artifact.entityId = String(signed.entityId)
  artifact.fingerprint = fingerprint
  artifact.canonicalJson = signed
  result.data = {
    ...result.data,
    ...(changes.discoveryRunId ? { discoveryRunId: changes.discoveryRunId } : {}),
    ...(changes.resolvedCompanyId ? { resolvedCompanyId: changes.resolvedCompanyId } : {}),
    artifact: signed,
  }
  return tampered
}
