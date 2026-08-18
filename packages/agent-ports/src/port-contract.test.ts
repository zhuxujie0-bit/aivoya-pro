import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  PORT_IDS,
  PortError,
  computePortRequestFingerprint,
  createRecordedPortBackend,
  definePort,
  invokePort,
  portSideEffect,
  type PortCallContext,
} from './port-contract.js'

const registryUrl = new URL(
  '../../agent-contracts/contracts/tool-registry.json',
  import.meta.url,
)
const registry = JSON.parse(readFileSync(fileURLToPath(registryUrl), 'utf8')) as {
  schema_version: number
  tools: readonly { id: string; side_effect: string; existing_boundary: string }[]
}

const TENANT = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222'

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

/** A read-only port used across the fingerprint and policy tests. */
const readEvidencePort = definePort({
  portId: 'evidence.read',
  requestVersion: 'evidence.read/request/1',
  responseVersion: 'evidence.read/response/1',
  requestSchema: z.object({ evidenceId: z.string().min(1), asOfBefore: z.string().min(1) }).strict(),
  responseSchema: z.object({ facts: z.array(z.string()) }).strict(),
  parseResponse: (raw) => {
    const record = raw as { normalized_facts?: unknown }
    if (!Array.isArray(record.normalized_facts)) {
      throw new PortError('PORT_INVALID_RESPONSE', false, 'evidence.read')
    }
    return { facts: record.normalized_facts.map(String) }
  },
})

/** The only `external` side-effect port among the trial agents. */
const outreachSendPort = definePort({
  portId: 'outreach.send',
  requestVersion: 'outreach.send/request/1',
  responseVersion: 'outreach.send/response/1',
  requestSchema: z.object({ channel: z.string().min(1), renderedBodyHash: z.string().length(64) }).strict(),
  responseSchema: z.object({ acceptanceId: z.string().min(1) }).strict(),
  parseResponse: (raw) => {
    const record = raw as { provider_message_id?: unknown }
    if (typeof record.provider_message_id !== 'string') {
      throw new PortError('PORT_INVALID_RESPONSE', false, 'outreach.send')
    }
    return { acceptanceId: record.provider_message_id }
  },
})

describe('port id registry parity with Owner tool-registry.json', () => {
  it('declares exactly the tool ids Owner already defines — no invented capabilities', () => {
    const registryIds = [...registry.tools.map((tool) => tool.id)].sort()
    expect([...PORT_IDS].sort()).toEqual(registryIds)
  })

  it('mirrors each tool side_effect verbatim', () => {
    for (const tool of registry.tools) {
      expect(portSideEffect(tool.id as (typeof PORT_IDS)[number])).toBe(tool.side_effect)
    }
  })
})

describe('request fingerprint', () => {
  const request = { evidenceId: 'ev-1', asOfBefore: '2026-08-16T00:00:00.000Z' }

  it('is deterministic for the same port, tenant, asOf and request', () => {
    const a = computePortRequestFingerprint(readEvidencePort, context(), request)
    const b = computePortRequestFingerprint(readEvidencePort, context(), request)
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it('ignores key order — canonical, not literal', () => {
    const reordered = { asOfBefore: request.asOfBefore, evidenceId: request.evidenceId }
    expect(computePortRequestFingerprint(readEvidencePort, context(), reordered))
      .toBe(computePortRequestFingerprint(readEvidencePort, context(), request))
  })

  it('changes when any request field changes', () => {
    expect(computePortRequestFingerprint(readEvidencePort, context(), { ...request, evidenceId: 'ev-2' }))
      .not.toBe(computePortRequestFingerprint(readEvidencePort, context(), request))
  })

  it('changes when the tenant changes — fixtures cannot be shared across tenants', () => {
    expect(computePortRequestFingerprint(readEvidencePort, context({ tenantId: OTHER_TENANT }), request))
      .not.toBe(computePortRequestFingerprint(readEvidencePort, context(), request))
  })

  it('changes when the port id changes even for an identical payload', () => {
    const sameShape = definePort({ ...readEvidencePort, portId: 'lead.read' })
    expect(computePortRequestFingerprint(sameShape, context(), request))
      .not.toBe(computePortRequestFingerprint(readEvidencePort, context(), request))
  })
})

describe('recorded backend is keyed by request fingerprint (anti-binder)', () => {
  const request = { evidenceId: 'ev-1', asOfBefore: '2026-08-16T00:00:00.000Z' }

  it('serves a fixture only when the Agent constructs the matching request', async () => {
    const fingerprint = computePortRequestFingerprint(readEvidencePort, context(), request)
    const backend = createRecordedPortBackend({
      [fingerprint]: { normalized_facts: ['hs_code:8481', 'moq:500'] },
    })

    const response = await invokePort(readEvidencePort, context(), request, backend)
    expect(response.response.facts).toEqual(['hs_code:8481', 'moq:500'])
    expect(response.requestFingerprint).toBe(fingerprint)
    expect(response.providerKey).toBe('recorded')
  })

  it('fails closed when the Agent did not build the right request — never returns empty', async () => {
    const fingerprint = computePortRequestFingerprint(readEvidencePort, context(), request)
    const backend = createRecordedPortBackend({
      [fingerprint]: { normalized_facts: ['hs_code:8481'] },
    })

    await expect(invokePort(readEvidencePort, context(), { ...request, evidenceId: 'ev-WRONG' }, backend))
      .rejects.toMatchObject({ code: 'PORT_FIXTURE_NOT_FOUND', retryable: false })
  })

  it('rejects a fixture that is already the Agent artifact instead of a provider response', async () => {
    const fingerprint = computePortRequestFingerprint(readEvidencePort, context(), request)
    const backend = createRecordedPortBackend({
      [fingerprint]: {
        status: 'completed',
        evidence_refs: [{ id: 'ev-1' }],
        skill_run_id: 'skill-run-1',
        normalized_facts: ['hs_code:8481'],
      },
    })

    await expect(invokePort(readEvidencePort, context(), request, backend))
      .rejects.toMatchObject({ code: 'PORT_FIXTURE_NOT_PROVIDER_SHAPED' })
  })
})

describe('fail-closed policy', () => {
  const sendRequest = { channel: 'email', renderedBodyHash: 'a'.repeat(64) }

  it('refuses an external side-effect port unless the run explicitly allows it', async () => {
    const fingerprint = computePortRequestFingerprint(outreachSendPort, context(), sendRequest)
    const backend = createRecordedPortBackend({ [fingerprint]: { provider_message_id: 'mp-1' } })

    await expect(invokePort(outreachSendPort, context(), sendRequest, backend))
      .rejects.toMatchObject({ code: 'PORT_SIDE_EFFECT_FORBIDDEN', retryable: false })
  })

  it('allows the same call once the run opts in', async () => {
    const ctx = context({ allowExternalSideEffects: true })
    const fingerprint = computePortRequestFingerprint(outreachSendPort, ctx, sendRequest)
    const backend = createRecordedPortBackend({ [fingerprint]: { provider_message_id: 'mp-1' } })

    const response = await invokePort(outreachSendPort, ctx, sendRequest, backend)
    expect(response.response.acceptanceId).toBe('mp-1')
  })

  it('never lets a port response carry a tenant other than the calling tenant', async () => {
    const fingerprint = computePortRequestFingerprint(readEvidencePort, context(), {
      evidenceId: 'ev-1',
      asOfBefore: '2026-08-16T00:00:00.000Z',
    })
    const backend = createRecordedPortBackend({
      [fingerprint]: { normalized_facts: ['x'], tenant_id: OTHER_TENANT },
    })

    await expect(invokePort(readEvidencePort, context(), {
      evidenceId: 'ev-1',
      asOfBefore: '2026-08-16T00:00:00.000Z',
    }, backend)).rejects.toMatchObject({ code: 'PORT_TENANT_MISMATCH' })
  })

  it('propagates abort as a typed, non-retryable port error', async () => {
    const controller = new AbortController()
    controller.abort()
    const ctx = context({ signal: controller.signal })
    const fingerprint = computePortRequestFingerprint(readEvidencePort, ctx, {
      evidenceId: 'ev-1',
      asOfBefore: '2026-08-16T00:00:00.000Z',
    })
    const backend = createRecordedPortBackend({ [fingerprint]: { normalized_facts: ['x'] } })

    await expect(invokePort(readEvidencePort, ctx, {
      evidenceId: 'ev-1',
      asOfBefore: '2026-08-16T00:00:00.000Z',
    }, backend)).rejects.toMatchObject({ code: 'PORT_ABORTED' })
  })
})

describe('error sanitisation', () => {
  it('never carries a raw provider payload or credential on the error', () => {
    const error = new PortError('PORT_UNAVAILABLE', true, 'outreach.send')
    expect(Object.keys(error)).not.toContain('payload')
    expect(Object.keys(error)).not.toContain('response')
    expect(error.message).toBe('PORT_UNAVAILABLE')
  })
})
