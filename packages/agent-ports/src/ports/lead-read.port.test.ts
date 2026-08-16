import { describe, expect, it } from 'vitest'

import {
  computePortRequestFingerprint,
  createRecordedPortBackend,
  invokePort,
  portSideEffect,
  type PortCallContext,
} from '../port-contract.js'
import { leadReadPort, type LeadReadRequest } from './lead-read.port.js'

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
    // Deliberately NOT opted in. A pure read must not need an external-side-effect waiver.
    allowExternalSideEffects: false,
    ...overrides,
  }
}

const request: LeadReadRequest = { leadId: 'lead-1' }

/** The raw store row, in the legacy store's own snake_case-ish shape. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'lead-1',
    companyId: 'company-1',
    contactId: 'contact-1',
    stage: 'qualified',
    sourceIds: ['src-1'],
    evidenceIds: ['ev-1', 'ev-2'],
    verificationStatus: 'verified',
    currentCredibilityScore: 0.82,
    currentMaturityScore: 0.4,
    currentPriorityScore: null,
    conversionProbability: null,
    conversionState: 'uncalibrated',
    scoreUpdatedAt: '2026-08-16T10:00:00.000Z',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-16T10:00:00.000Z',
    ...overrides,
  }
}

async function read(raw: Record<string, unknown>, ctx = context(), req = request) {
  const fingerprint = computePortRequestFingerprint(leadReadPort, ctx, req)
  return invokePort(leadReadPort, ctx, req, createRecordedPortBackend({ [fingerprint]: raw }))
}

describe('a port with no external provider still fits the same contract', () => {
  it('is declared side-effect free, matching Owner tool-registry', () => {
    expect(portSideEffect('lead.read')).toBe('none')
  })

  it('resolves without the run opting into external side effects', async () => {
    const result = await read(row())
    expect(result.response.leadId).toBe('lead-1')
    expect(result.providerKey).toBe('recorded')
  })

  it('normalises the store row into the Agent-facing domain type', async () => {
    const result = await read(row())
    expect(result.response).toEqual({
      leadId: 'lead-1',
      companyRef: 'company-1',
      contactRef: 'contact-1',
      stage: 'qualified',
      verificationStatus: 'verified',
      sourceRefs: ['src-1'],
      evidenceRefs: ['ev-1', 'ev-2'],
      currentScores: { credibility: 0.82, maturity: 0.4, priority: null },
      conversionProbability: null,
      conversionState: 'uncalibrated',
      scoreUpdatedAt: '2026-08-16T10:00:00.000Z',
      updatedAt: '2026-08-16T10:00:00.000Z',
    })
  })
})

describe('nullable is not the same as absent', () => {
  it('keeps an explicitly null score as null rather than dropping the key', async () => {
    const result = await read(row())
    expect(result.response.currentScores.priority).toBeNull()
    expect('priority' in result.response.currentScores).toBe(true)
  })

  it('treats a missing optional column as null too, so downstream sees one shape', async () => {
    const raw = row()
    delete raw.currentPriorityScore
    delete raw.contactId
    const result = await read(raw)
    expect(result.response.currentScores.priority).toBeNull()
    expect(result.response.contactRef).toBeNull()
  })

  it('rejects a score outside the 0..1 ratio the store is supposed to hold', async () => {
    await expect(read(row({ currentCredibilityScore: 1.4 })))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })
})

describe('enums are closed, not free strings', () => {
  it('accepts every stage the lead store actually defines', async () => {
    for (const stage of ['new', 'verified', 'qualified', 'in_campaign', 'disqualified']) {
      const result = await read(row({ stage }))
      expect(result.response.stage).toBe(stage)
    }
  })

  it('rejects a stage the store never defines rather than passing it through', async () => {
    await expect(read(row({ stage: 'nurturing' })))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('rejects a verification status borrowed from the company enum', async () => {
    // Company uses `unverified`; Lead uses `undeliverable`. Mixing them is a real bug source.
    await expect(read(row({ verificationStatus: 'unverified' })))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })
})

describe('fail-closed still applies with no provider in the picture', () => {
  it('refuses a row belonging to another tenant', async () => {
    await expect(read(row({ tenant_id: '99999999-9999-4999-8999-999999999999' })))
      .rejects.toMatchObject({ code: 'PORT_TENANT_MISMATCH' })
  })

  it('refuses a row whose id does not answer the request that was asked', async () => {
    await expect(read(row({ id: 'lead-OTHER' })))
      .rejects.toMatchObject({ code: 'PORT_INVALID_RESPONSE' })
  })

  it('fails closed when the lead simply is not there, instead of returning an empty lead', async () => {
    const backend = createRecordedPortBackend({})
    await expect(invokePort(leadReadPort, context(), request, backend))
      .rejects.toMatchObject({ code: 'PORT_FIXTURE_NOT_FOUND' })
  })
})
