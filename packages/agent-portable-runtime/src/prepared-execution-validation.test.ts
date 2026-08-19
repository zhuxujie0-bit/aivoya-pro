import { describe, expect, it } from 'vitest'

import type { PreparedAgentExecution } from './contracts.js'
import {
  parsePreparedAgentExecutionForScope,
  portableArtifactStorageId,
} from './prepared-execution-validation.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const RUN_ID = '66666666-6666-4666-8666-666666666666'
const CAPTURED_AT = '2026-08-13T09:00:00.000Z'

function evidence() {
  return {
    id: 'evidence-1',
    tenantId: TENANT_ID,
    referenceKind: 'knowledge_evidence' as const,
    sourceType: 'tenant_document' as const,
    sourceId: 'source-1',
    claim: 'The source supports the claim.',
    capturedAt: CAPTURED_AT,
    confidence: 0.9,
  }
}

function prepared(): PreparedAgentExecution {
  return {
    tenantId: TENANT_ID,
    result: {
      status: 'completed',
      skillId: 'xiwei/build-product-profile',
      data: { artifactId: 'profile-1' },
      evidenceRefs: [evidence()],
      telemetry: {
        durationMs: 10,
        toolCalls: 0,
        modelVersion: 'deterministic/1',
        promptVersion: 'none/1',
      },
      nextHandoffs: [],
    },
    artifacts: [{
      artifactId: 'profile-1',
      entityId: 'product-1',
      artifactType: 'product_profile',
      schemaVersion: 'product-profile/1',
      version: 'profile/1',
      fingerprint: 'a'.repeat(64),
      canonicalJson: { productId: 'product-1' },
      evidenceIds: ['evidence-1'],
    }],
    domainMutations: [],
    evidenceProjections: [evidence()],
  }
}

describe('parsePreparedAgentExecutionForScope', () => {
  it('returns the strict prepared value for the exact tenant and Skill scope', () => {
    expect(parsePreparedAgentExecutionForScope(prepared(), {
      tenantId: TENANT_ID,
      skillId: 'xiwei/build-product-profile',
    })).toEqual(prepared())
  })

  it.each([
    ['wrong tenant', { ...prepared(), tenantId: OTHER_TENANT_ID }],
    ['wrong Skill', {
      ...prepared(),
      result: { ...prepared().result, skillId: 'xiwei/extract-product-evidence' },
    }],
    ['missing projection', { ...prepared(), evidenceProjections: [] }],
    ['duplicate projection', {
      ...prepared(),
      evidenceProjections: [evidence(), evidence()],
    }],
    ['extra projection', {
      ...prepared(),
      evidenceProjections: [evidence(), { ...evidence(), id: 'evidence-extra' }],
    }],
    ['non-completed mutation', {
      ...prepared(),
      result: { ...prepared().result, status: 'needs_review' as const },
      domainMutations: [{
        domainType: 'product-profile',
        identity: 'product-1:profile/1',
        schemaVersion: 'product-profile/1',
        version: 'profile/1',
        fingerprint: 'b'.repeat(64),
        canonicalJson: { productId: 'product-1' },
        evidenceIds: ['evidence-1'],
      }],
    }],
    ['stopped artifact', {
      ...prepared(),
      result: { ...prepared().result, status: 'stopped' as const },
    }],
    ['failed artifact', {
      ...prepared(),
      result: {
        ...prepared().result,
        status: 'failed' as const,
        error: { code: 'SAFE_FAILURE', message: 'safe failure', retryable: false },
      },
    }],
  ])('rejects %s before persistence', (_label, value) => {
    expect(() => parsePreparedAgentExecutionForScope(value, {
      tenantId: TENANT_ID,
      skillId: 'xiwei/build-product-profile',
    })).toThrow()
  })
})

describe('portableArtifactStorageId', () => {
  it('matches the hand-checked v1 golden vector', () => {
    expect(portableArtifactStorageId({
      tenantId: TENANT_ID,
      agentRunId: RUN_ID,
      artifactKey: 'artifact-key',
      artifactVersion: 'version/1',
    })).toBe('84416ed6-1ccc-43a6-97ac-7ecb699b0842')
  })

  it('does not collapse ambiguous part boundaries', () => {
    expect(portableArtifactStorageId({
      tenantId: TENANT_ID,
      agentRunId: RUN_ID,
      artifactKey: 'ab',
      artifactVersion: 'c',
    })).not.toBe(portableArtifactStorageId({
      tenantId: TENANT_ID,
      agentRunId: RUN_ID,
      artifactKey: 'a',
      artifactVersion: 'bc',
    }))
  })
})
