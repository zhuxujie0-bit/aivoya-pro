import { describe, expect, it } from 'vitest'

import {
  computePortRequestFingerprint,
  createRecordedPortBackend,
  invokePort,
  portSideEffect,
  type PortCallContext,
} from '../port-contract.js'
import { contentGeneratePort, type ContentGenerateRequest } from './content-generate.port.js'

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
    approvedClaimIds: ['claim-1', 'claim-2'],
    toneProfile: 'consultative',
    maxWords: 180,
    ...overrides,
  }
}

async function generate(req: ContentGenerateRequest, raw: Record<string, unknown>, ctx = context()) {
  const fingerprint = computePortRequestFingerprint(contentGeneratePort, ctx, req)
  return invokePort(contentGeneratePort, ctx, req, createRecordedPortBackend({ [fingerprint]: raw }))
}

const validRaw = {
  blocks: [
    { kind: 'paragraph', text: 'Your filings show three shipments of 8481 valves this quarter.' },
    { kind: 'paragraph', text: 'Most buyers at that volume hit a lead-time wall in month four.' },
  ],
  subject: 'A question about your Q3 valve volume',
  claim_ids_used: ['claim-1'],
  generator_version: 'deterministic-outreach/1',
}

describe('the request carries inputs, never the finished text', () => {
  it('has no field that could hold a body, a block list, or a call to action', () => {
    const shape = Object.keys(request()).sort()
    expect(shape).toEqual([
      'approvedClaimIds', 'audienceRef', 'channel', 'language', 'maxWords',
      'purpose', 'toneProfile', 'valueHypothesisRef',
    ])
    for (const forbidden of ['body', 'text', 'blocks', 'renderBlocks', 'cta', 'subject', 'replacementBody']) {
      expect(shape).not.toContain(forbidden)
    }
  })

  it('is an internal write, not an external one: generating persists an asset but sends nothing', () => {
    // Owner's tool-registry classifies this as internal_write, and that is the right call — a
    // generated draft becomes a versioned content asset. What matters for this port is that it is
    // NOT `external`, so it never needs the send-time opt-in that outreach.send requires.
    expect(portSideEffect('content.generate')).toBe('internal_write')
    expect(portSideEffect('content.generate')).not.toBe('external')
  })

  it('changes its fingerprint when the value hypothesis changes', () => {
    const ctx = context()
    const other = request({ valueHypothesisRef: { artifactId: 'vh-2', fingerprint: 'c'.repeat(64) } })
    expect(computePortRequestFingerprint(contentGeneratePort, ctx, other))
      .not.toBe(computePortRequestFingerprint(contentGeneratePort, ctx, request()))
  })

  it('changes its fingerprint when the approved claim set shrinks', () => {
    const ctx = context()
    const narrowed = request({ approvedClaimIds: ['claim-1'] })
    expect(computePortRequestFingerprint(contentGeneratePort, ctx, narrowed))
      .not.toBe(computePortRequestFingerprint(contentGeneratePort, ctx, request()))
  })
})

describe('the response is normalised generated content', () => {
  it('returns blocks, subject and the claims the generator actually used', async () => {
    const result = await generate(request(), validRaw)
    expect(result.response.blocks).toHaveLength(2)
    expect(result.response.subject).toBe('A question about your Q3 valve volume')
    expect(result.response.claimIdsUsed).toEqual(['claim-1'])
    expect(result.response.generatorVersion).toBe('deterministic-outreach/1')
  })

  it('refuses content that cites a claim outside the approved set', async () => {
    // The approved-claim boundary is the whole reason this port reports which claims were used.
    // Checking it here means a generator cannot quietly widen what the Agent is allowed to assert.
    await expect(generate(request(), { ...validRaw, claim_ids_used: ['claim-1', 'claim-UNAPPROVED'] }))
      .rejects.toMatchObject({ code: 'PORT_CONTENT_CLAIM_NOT_APPROVED' })
  })

  it('accepts a generator that used fewer claims than were approved', async () => {
    const result = await generate(request(), { ...validRaw, claim_ids_used: [] })
    expect(result.response.claimIdsUsed).toEqual([])
  })

  it('refuses a response with no blocks rather than emitting empty content', async () => {
    await expect(generate(request(), { ...validRaw, blocks: [] }))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('refuses a block kind outside the rendering vocabulary', async () => {
    await expect(generate(request(), {
      ...validRaw,
      blocks: [{ kind: 'script', text: 'alert(1)' }],
    })).rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('refuses content that exceeds the requested word budget', async () => {
    const long = 'word '.repeat(200).trim()
    await expect(generate(request({ maxWords: 20 }), {
      ...validRaw,
      blocks: [{ kind: 'paragraph', text: long }],
    })).rejects.toMatchObject({ code: 'PORT_CONTENT_BUDGET_EXCEEDED' })
  })

  it('requires a generator version, so a produced draft is always attributable', async () => {
    const raw = { ...validRaw }
    delete (raw as Record<string, unknown>).generator_version
    await expect(generate(request(), raw)).rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('omits the subject for a channel that has none', async () => {
    const raw = { ...validRaw }
    delete (raw as Record<string, unknown>).subject
    const result = await generate(request({ channel: 'whatsapp' }), raw)
    expect(result.response.subject).toBeNull()
  })

  it('refuses a missing subject on a channel that requires one', async () => {
    const raw = { ...validRaw }
    delete (raw as Record<string, unknown>).subject
    await expect(generate(request({ channel: 'email' }), raw))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })
})

describe('fail-closed', () => {
  it('fails closed when no generator answered, instead of returning empty content', async () => {
    await expect(invokePort(contentGeneratePort, context(), request(), createRecordedPortBackend({})))
      .rejects.toMatchObject({ code: 'PORT_FIXTURE_NOT_FOUND' })
  })

  it('rejects a request whose word budget is not a positive integer', async () => {
    await expect(generate(request({ maxWords: 0 }), validRaw))
      .rejects.toMatchObject({ code: 'PORT_INPUT_REJECTED' })
  })

  it('rejects a request with an empty approved claim set on a purpose that asserts things', async () => {
    await expect(generate(request({ approvedClaimIds: [] }), validRaw))
      .rejects.toMatchObject({ code: 'PORT_INPUT_REJECTED' })
  })
})
