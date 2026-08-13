import { describe, expect, it } from 'vitest'

import {
  expectPortableDatabaseParity,
  normalizePreparedAgentExecutionForParity,
} from './semantic-parity.js'
import {
  makePreparedExecutionForParityTest,
  withRuntimeStorageNoise,
} from './testing.js'

describe('portable prepared execution semantic parity', () => {
  it.each([
    ['generated runtime ID', { runtimeId: 'database-run-uuid' }],
    ['storage path', { storagePath: '/var/lib/aivoya/run/result.json' }],
    ['transaction timestamp', { transactionTimestamp: '2026-08-13T09:01:02.000Z' }],
    ['duration', { durationMs: 4_200 }],
    ['tool count', { toolCalls: 9 }],
  ])('ignores adapter-wrapper %s noise independently', (_name, noise) => {
    const filePrepared = makePreparedExecutionForParityTest()
    const databasePrepared = withRuntimeStorageNoise(filePrepared, noise)

    expect(normalizePreparedAgentExecutionForParity(databasePrepared)).toEqual(
      normalizePreparedAgentExecutionForParity(filePrepared),
    )
    expect(() => expectPortableDatabaseParity(filePrepared, databasePrepared)).not.toThrow()
  })

  it.each([
    ['status', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: { ...prepared.result, status: 'needs_review' as const, nextHandoffs: [] },
      artifacts: [],
      domainMutations: [],
    })],
    ['result data', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: { ...prepared.result, data: { ...prepared.result.data, decision: 'changed' } },
    })],
    ['handoff intent', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: { ...prepared.result, nextHandoffs: ['fupan/review-outcome'] as const },
    })],
    ['evidence ID', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: {
        ...prepared.result,
        evidenceRefs: [{ ...prepared.result.evidenceRefs[0]!, id: 'evidence-changed' }],
      },
      evidenceProjections: [{ ...prepared.evidenceProjections[0]!, id: 'evidence-changed' }],
      artifacts: [{ ...prepared.artifacts[0]!, evidenceIds: ['evidence-changed'] }],
      domainMutations: [{ ...prepared.domainMutations[0]!, evidenceIds: ['evidence-changed'] }],
    })],
    ['evidence kind', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: {
        ...prepared.result,
        evidenceRefs: [{ ...prepared.result.evidenceRefs[0]!, referenceKind: 'human_review' as const }],
      },
      evidenceProjections: [{ ...prepared.evidenceProjections[0]!, referenceKind: 'human_review' as const }],
    })],
    ['evidence tenant', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: {
        ...prepared.result,
        evidenceRefs: [{ ...prepared.result.evidenceRefs[0]!, tenantId: '99999999-9999-4999-8999-999999999999' }],
      },
      evidenceProjections: [{ ...prepared.evidenceProjections[0]!, tenantId: '99999999-9999-4999-8999-999999999999' }],
    })],
    ['artifact content', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      artifacts: [{ ...prepared.artifacts[0]!, canonicalJson: { productId: 'changed' } }],
    })],
    ['artifact native fingerprint', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      artifacts: [{ ...prepared.artifacts[0]!, fingerprint: 'f'.repeat(64) }],
    })],
    ['domain object', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      domainMutations: [{ ...prepared.domainMutations[0]!, canonicalJson: { productId: 'changed' } }],
    })],
    ['portable artifact version', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      artifacts: [{ ...prepared.artifacts[0]!, version: 'profile/2' }],
    })],
    // PreparedAgentExecution has no explicit lineage field; modules must carry
    // source/predecessor lineage in result.data or an artifact/domain canonicalJson.
    ['canonical source/predecessor lineage', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: {
        ...prepared.result,
        data: { ...prepared.result.data, sourceLineage: { predecessorId: 'artifact-2' } },
      },
    })],
    ['model version', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: {
        ...prepared.result,
        telemetry: { ...prepared.result.telemetry, modelVersion: 'model/2' },
      },
    })],
    ['prompt version', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: {
        ...prepared.result,
        telemetry: { ...prepared.result.telemetry, promptVersion: 'prompt/2' },
      },
    })],
    ['contract version', (prepared: ReturnType<typeof makePreparedExecutionForParityTest>) => ({
      ...prepared,
      result: { ...prepared.result, data: { ...prepared.result.data, contractVersion: 'contract/2' } },
    })],
  ])('fails when %s changes', (_name, mutate) => {
    const filePrepared = makePreparedExecutionForParityTest()
    const databasePrepared = mutate(filePrepared)

    expect(() => expectPortableDatabaseParity(filePrepared, databasePrepared)).toThrow(/parity/i)
  })
})
