import { describe, expect, it } from 'vitest'

import {
  AgentWorkflowExecutionStoreError,
  canonicalWorkflowRequestHash,
} from './agent-workflow-execution-store.js'

describe('Agent workflow execution request identity', () => {
  it('is stable across object key order and changes when an authoritative field changes', () => {
    const first = canonicalWorkflowRequestHash({
      agentId: 'xiwei',
      contractVersion: 'contract/1',
      schemaVersion: 'schema/1',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'a'.repeat(64),
      asOf: new Date('2026-08-14T04:00:00.000Z'),
      safeInputSnapshot: { z: 1, nested: { b: 2, a: 1 } },
    })
    const reordered = canonicalWorkflowRequestHash({
      safeInputSnapshot: { nested: { a: 1, b: 2 }, z: 1 },
      productProfileFingerprint: 'a'.repeat(64),
      productProfileVersion: 'profile/1',
      asOf: new Date('2026-08-14T04:00:00.000Z'),
      schemaVersion: 'schema/1',
      contractVersion: 'contract/1',
      agentId: 'xiwei',
    })
    const changed = canonicalWorkflowRequestHash({
      agentId: 'xiwei',
      contractVersion: 'contract/1',
      schemaVersion: 'schema/1',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'b'.repeat(64),
      asOf: new Date('2026-08-14T04:00:00.000Z'),
      safeInputSnapshot: { z: 1, nested: { b: 2, a: 1 } },
    })

    expect(first).toMatch(/^[0-9a-f]{64}$/u)
    expect(reordered).toBe(first)
    expect(changed).not.toBe(first)
  })

  it('rejects non-JSON snapshots instead of hashing an unstable representation', () => {
    expect(() => canonicalWorkflowRequestHash({
      agentId: 'xiwei',
      contractVersion: 'contract/1',
      schemaVersion: 'schema/1',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'a'.repeat(64),
      asOf: new Date('2026-08-14T04:00:00.000Z'),
      safeInputSnapshot: { invalid: Number.NaN },
    })).toThrowError(AgentWorkflowExecutionStoreError)
  })

  it('rejects credentials, prompts and provider payloads from the safe snapshot', () => {
    for (const safeInputSnapshot of [
      { apiKey: 'secret-value' },
      { nested: { system_prompt: 'hidden instructions' } },
      { providerResponse: { raw: true } },
      { sourceUrl: 'https://example.test/data?access_token=secret-value' },
    ]) {
      expect(() => canonicalWorkflowRequestHash({
        agentId: 'xiwei',
        contractVersion: 'contract/1',
        schemaVersion: 'schema/1',
        productProfileVersion: 'profile/1',
        productProfileFingerprint: 'a'.repeat(64),
        asOf: new Date('2026-08-14T04:00:00.000Z'),
        safeInputSnapshot,
      })).toThrowError(AgentWorkflowExecutionStoreError)
    }
  })
})
