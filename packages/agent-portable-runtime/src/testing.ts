import type { PreparedAgentExecution } from './contracts.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const FINGERPRINT = 'a'.repeat(64)

export function makePreparedExecutionForParityTest(): PreparedAgentExecution {
  const evidence = {
    id: 'evidence-1',
    tenantId: TENANT_ID,
    referenceKind: 'knowledge_evidence' as const,
    sourceType: 'tenant_document' as const,
    sourceId: 'product-file-1',
    claim: 'The product document states that OEM service is supported.',
    capturedAt: '2026-08-13T09:00:00.000Z',
    confidence: 0.9,
  }
  return {
    tenantId: TENANT_ID,
    result: {
      status: 'completed',
      skillId: 'xiwei/build-product-profile',
      data: { artifactId: 'profile-artifact-1', decision: 'accept' },
      evidenceRefs: [evidence],
      telemetry: { durationMs: 10, toolCalls: 0, modelVersion: 'model/1', promptVersion: 'prompt/1' },
      nextHandoffs: ['guanlan/research-target-market'],
    },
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

/** Test-only adapter wrapper values; these are not business fields. */
export type PortableRuntimeStorageTestWrapper = {
  durationMs?: number
  toolCalls?: number
  runtimeId?: string
  storagePath?: string
  transactionTimestamp?: string
}

export function withRuntimeStorageNoise(
  prepared: PreparedAgentExecution,
  noise: PortableRuntimeStorageTestWrapper,
): PreparedAgentExecution {
  const clone = structuredClone(prepared) as PreparedAgentExecution & Record<string, unknown>
  if (noise.runtimeId !== undefined) clone.runtimeId = noise.runtimeId
  if (noise.storagePath !== undefined) clone.storagePath = noise.storagePath
  if (noise.transactionTimestamp !== undefined) clone.transactionTimestamp = noise.transactionTimestamp
  clone.result.telemetry.durationMs = noise.durationMs ?? clone.result.telemetry.durationMs
  clone.result.telemetry.toolCalls = noise.toolCalls ?? clone.result.telemetry.toolCalls
  return clone
}
