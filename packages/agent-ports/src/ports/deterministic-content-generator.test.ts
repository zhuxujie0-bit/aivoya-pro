import { describe, expect, it } from 'vitest'

import {
  computePortRequestFingerprint,
  invokePort,
  type PortCallContext,
} from '../port-contract.js'
import { contentGeneratePort, type ContentGenerateRequest } from './content-generate.port.js'
import { createDeterministicContentGenerator } from './deterministic-content-generator.js'

const TENANT = '11111111-1111-4111-8111-111111111111'

function context(overrides: Partial<PortCallContext> = {}): PortCallContext {
  return {
    tenantId: TENANT,
    requestId: 'req-1',
    skillRunId: 'skill-run-1',
    workflowRunId: 'workflow-run-1',
    idempotencyKey: 'idem-1',
    asOf: '2026-08-17T00:00:00.000Z',
    signal: new AbortController().signal,
    allowExternalSideEffects: false,
    ...overrides,
  }
}

function request(overrides: Partial<ContentGenerateRequest> = {}): ContentGenerateRequest {
  return {
    purpose: 'outreach_draft',
    channel: 'email',
    language: 'en',
    valueHypothesisRef: { artifactId: 'vh-1', fingerprint: 'a'.repeat(64) },
    audienceRef: { artifactId: 'aud-1', fingerprint: 'b'.repeat(64) },
    approvedClaimIds: ['claim-lead-time', 'claim-capacity'],
    toneProfile: 'consultative',
    maxWords: 180,
    ...overrides,
  }
}

const backend = createDeterministicContentGenerator()

async function generate(req: ContentGenerateRequest, ctx = context()) {
  return invokePort(contentGeneratePort, ctx, req, backend)
}

describe('it generates rather than echoes', () => {
  it('produces content from a request that contains no content', async () => {
    const result = await generate(request())
    expect(result.response.blocks.length).toBeGreaterThan(0)
    expect(result.response.blocks.every((b) => b.text.length > 0)).toBe(true)
    expect(result.response.generatorVersion).toBe('deterministic-content/1')
  })

  it('changes the text when the value hypothesis changes', async () => {
    const a = await generate(request())
    const b = await generate(request({ valueHypothesisRef: { artifactId: 'vh-2', fingerprint: 'c'.repeat(64) } }))
    expect(b.response.blocks.map((x) => x.text)).not.toEqual(a.response.blocks.map((x) => x.text))
  })

  it('changes the text when the audience changes', async () => {
    const a = await generate(request())
    const b = await generate(request({ audienceRef: { artifactId: 'aud-2', fingerprint: 'd'.repeat(64) } }))
    expect(b.response.blocks.map((x) => x.text)).not.toEqual(a.response.blocks.map((x) => x.text))
  })

  it('changes the text when the tone changes', async () => {
    const a = await generate(request())
    const b = await generate(request({ toneProfile: 'direct' }))
    expect(b.response.blocks.map((x) => x.text)).not.toEqual(a.response.blocks.map((x) => x.text))
  })

  it('produces a different shape for a different purpose', async () => {
    const draft = await generate(request({ purpose: 'outreach_draft' }))
    const reply = await generate(request({ purpose: 'inbox_reply' }))
    expect(reply.response.blocks.map((x) => x.text)).not.toEqual(draft.response.blocks.map((x) => x.text))
  })
})

describe('it is deterministic, which is what makes it testable offline', () => {
  it('returns byte-identical content for the same request', async () => {
    const a = await generate(request())
    const b = await generate(request())
    expect(b.response).toEqual(a.response)
  })

  it('is stable across two runs of the same fingerprint', async () => {
    const ctx = context()
    const first = computePortRequestFingerprint(contentGeneratePort, ctx, request())
    const second = computePortRequestFingerprint(contentGeneratePort, ctx, request())
    expect(second).toBe(first)
  })

  it('does not depend on wall-clock time', async () => {
    const a = await generate(request(), context({ asOf: '2026-08-17T00:00:00.000Z' }))
    const b = await generate(request(), context({ asOf: '2027-01-01T00:00:00.000Z' }))
    // asOf enters the request fingerprint, but must not change what the generator writes.
    expect(b.response.blocks.map((x) => x.text)).toEqual(a.response.blocks.map((x) => x.text))
  })
})

describe('it respects the boundaries the port declares', () => {
  it('only ever cites claims from the approved set', async () => {
    const result = await generate(request())
    for (const claim of result.response.claimIdsUsed) {
      expect(request().approvedClaimIds).toContain(claim)
    }
  })

  it('cites fewer claims when fewer are approved', async () => {
    const wide = await generate(request())
    const narrow = await generate(request({ approvedClaimIds: ['claim-lead-time'] }))
    expect(narrow.response.claimIdsUsed.length).toBeLessThanOrEqual(wide.response.claimIdsUsed.length)
    expect(narrow.response.claimIdsUsed).not.toContain('claim-capacity')
  })

  it('stays inside the word budget', async () => {
    const result = await generate(request({ maxWords: 40 }))
    const words = result.response.blocks
      .reduce((n, b) => n + b.text.trim().split(/\s+/u).length, 0)
    expect(words).toBeLessThanOrEqual(40)
  })

  it('emits a subject on email and none on whatsapp', async () => {
    expect((await generate(request({ channel: 'email' }))).response.subject).not.toBeNull()
    expect((await generate(request({ channel: 'whatsapp' }))).response.subject).toBeNull()
  })

  it('survives a budget so small that only one block fits', async () => {
    const result = await generate(request({ maxWords: 8 }))
    expect(result.response.blocks.length).toBeGreaterThan(0)
    const words = result.response.blocks
      .reduce((n, b) => n + b.text.trim().split(/\s+/u).length, 0)
    expect(words).toBeLessThanOrEqual(8)
  })
})
