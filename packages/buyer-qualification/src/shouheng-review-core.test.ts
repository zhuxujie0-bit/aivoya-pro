import { describe, expect, it } from 'vitest'

import {
  SHOUHENG_CONTROL_KEYS,
  computeActionPreflightFingerprint,
  type ReviewSubject,
} from '@aivoya/contracts'

import {
  ShouhengReviewError,
  createTrustedActionPreflightEvaluation,
  createReviewSubject,
  evaluateActionPreflight,
  openHumanReviewItem as openHumanReviewItemWithAuthority,
  verifyActionPreflight,
} from './shouheng-review-core.js'

const TENANT = 'tenant-a'
const AS_OF = '2026-08-14T00:00:00.000Z'
const HASH = 'a'.repeat(64)

function subjectInput(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: TENANT,
    actionKind: 'OUTREACH',
    contentArtifact: {
      artifactId: 'draft-1',
      schemaVersion: 'outreach-draft/v1',
      version: '1.0.0',
      contentFingerprint: HASH,
    },
    buyerIds: ['buyer-2', 'buyer-1'],
    contactIds: ['contact-2', 'contact-1'],
    channel: 'email' as const,
    schedule: { kind: 'ONCE' as const, runAt: '2026-08-15T00:00:00.000Z' },
    attachments: [
      { id: 'att-2', version: '2', sha256: 'b'.repeat(64) },
      { id: 'att-1', version: '1', sha256: 'c'.repeat(64) },
    ],
    idempotencyKey: 'idem-1',
    ...overrides,
  }
}

function evidence(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    tenantId: TENANT,
    observedAt: '2026-08-01T00:00:00.000Z',
    ...overrides,
  }
}

function controls(overrides: Record<string, Record<string, unknown>> = {}) {
  return SHOUHENG_CONTROL_KEYS.map((key) => ({
    key,
    state: 'CURRENT' as const,
    decision: 'ALLOW' as const,
    evidenceRefs: [`ev-${key}`],
    observedAt: '2026-08-01T00:00:00.000Z',
    ...overrides[key],
  })).map((control) => {
    if (control.state === 'UNKNOWN') {
      const { decision, observedAt, ...unknown } = control
      void decision
      void observedAt
      return unknown
    }
    if (control.state === 'STALE') {
      const { decision, ...stale } = control
      void decision
      return stale
    }
    if (control.state === 'ERROR') {
      const { decision, evidenceRefs, observedAt, ...error } = control
      void decision
      void evidenceRefs
      void observedAt
      return error
    }
    return control
  })
}

function basePreflightInput(subject: ReviewSubject) {
  return {
    tenantId: TENANT,
    asOf: AS_OF,
    subject,
    controls: controls(),
    evidence: SHOUHENG_CONTROL_KEYS.map((key) => evidence(`ev-${key}`)),
  }
}

function trustedEvaluationInput(subject: ReviewSubject, overrides: Record<string, unknown> = {}) {
  const input = basePreflightInput(subject)
  const { subject: _subject, ...trusted } = input
  void _subject
  return { ...trusted, ...overrides }
}

function trustedReceiptInput(subject: ReviewSubject, overrides: Record<string, unknown> = {}) {
  const evaluation = trustedEvaluationInput(subject, overrides)
  const preflight = evaluateActionPreflight({ ...evaluation, subject })
  return {
    tenantId: evaluation.tenantId,
    asOf: evaluation.asOf,
    preflight,
    evidenceRefs: evaluation.evidence.map((item) => ({
      id: item.id,
      tenantId: item.tenantId,
      sourceType: 'tenant_document' as const,
      sourceId: item.id,
      claim: `Evidence for ${item.id}`,
      capturedAt: item.observedAt,
      observedAt: item.observedAt,
      ...(item.expiresAt !== undefined ? { expiresAt: item.expiresAt } : {}),
      confidence: 1,
    })).sort((left, right) => left.id.localeCompare(right.id)),
  }
}

function trustedReceipt(subject: ReviewSubject, overrides: Record<string, unknown> = {}) {
  return createTrustedActionPreflightEvaluation(trustedReceiptInput(subject, overrides))
}

function openHumanReviewItem(
  input: Parameters<typeof openHumanReviewItemWithAuthority>[0],
  receipt: Parameters<typeof openHumanReviewItemWithAuthority>[1],
) {
  return openHumanReviewItemWithAuthority(input, receipt, receipt.receiptId)
}

describe('Shouheng immutable review subject and preflight kernel', () => {
  it('creates a strict immutable subject and keeps its fingerprint stable under set reordering', () => {
    const first = createReviewSubject(subjectInput())
    const second = createReviewSubject(subjectInput({
      buyerIds: ['buyer-1', 'buyer-2'],
      contactIds: ['contact-1', 'contact-2'],
      attachments: [...subjectInput().attachments].reverse(),
    }))

    expect(second).toEqual(first)
    expect(first.subjectFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(first.audienceHash).toMatch(/^[a-f0-9]{64}$/)
    expect(first.scheduleHash).toMatch(/^[a-f0-9]{64}$/)
    expect(first.attachmentsHash).toMatch(/^[a-f0-9]{64}$/)
    expect(first.idempotencyKeyHash).toMatch(/^[a-f0-9]{64}$/)
    expect(first.audience.buyerIds).toEqual(['buyer-1', 'buyer-2'])
    expect(first.attachments.map(({ id }) => id)).toEqual(['att-1', 'att-2'])
  })

  it.each([
    ['content', { contentArtifact: { artifactId: 'draft-2', schemaVersion: 'outreach-draft/v1', version: '1.0.0', contentFingerprint: HASH } }],
    ['audience', { contactIds: ['contact-3'] }],
    ['channel', { channel: 'linkedin' as const }],
    ['schedule', { schedule: { kind: 'ONCE' as const, runAt: '2026-08-16T00:00:00.000Z' } }],
    ['attachment', { attachments: [{ id: 'att-3', version: '1', sha256: 'd'.repeat(64) }] }],
    ['idempotency', { idempotencyKey: 'idem-2' }],
  ])('changes subject identity when %s changes', (_label, change) => {
    const first = createReviewSubject(subjectInput())
    const second = createReviewSubject(subjectInput(change))
    expect(second.subjectFingerprint).not.toBe(first.subjectFingerprint)
  })

  it('rejects duplicate identities, malformed hashes, unknown fields, and over-budget input', () => {
    expect(() => createReviewSubject(subjectInput({ buyerIds: ['buyer-1', 'buyer-1'] }))).toThrow(ShouhengReviewError)
    expect(() => createReviewSubject(subjectInput({ idempotencyKey: '' }))).toThrow(ShouhengReviewError)
    expect(() => createReviewSubject(subjectInput({
      contentArtifact: { artifactId: 'draft-1', schemaVersion: 'outreach-draft/v1', version: '1.0.0', contentFingerprint: 'bad' },
    }))).toThrow(ShouhengReviewError)
    expect(() => createReviewSubject(subjectInput({ contentArtifact: { ...subjectInput().contentArtifact, body: 'unexpected' } }))).toThrow(ShouhengReviewError)
    expect(() => createReviewSubject(subjectInput({ contentArtifact: { ...subjectInput().contentArtifact, artifactId: 'x'.repeat(1_100_000) } }))).toThrow(ShouhengReviewError)
  })

  it('passes only when every required control is current and allowed', () => {
    const subject = createReviewSubject(subjectInput())
    const result = evaluateActionPreflight(basePreflightInput(subject))

    expect(result.status).toBe('PASSED')
    expect(result.blockedControls).toEqual([])
    expect(result.controls).toHaveLength(SHOUHENG_CONTROL_KEYS.length)
    expect(result.preflightFingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('stops on confirmed suppression or any unknown/stale control', () => {
    const subject = createReviewSubject(subjectInput())
    const stopped = evaluateActionPreflight({
      ...basePreflightInput(subject),
      controls: controls({ SUPPRESSION: { decision: 'BLOCK' as const } }),
    })
    expect(stopped.status).toBe('STOPPED')
    expect(stopped.blockedControls).toContain('SUPPRESSION')

    const unknown = evaluateActionPreflight({
      ...basePreflightInput(subject),
      controls: controls({ BUYER_QUALIFICATION: { state: 'UNKNOWN' as const, evidenceRefs: [], decision: undefined } }),
      evidence: basePreflightInput(subject).evidence.filter((item) => item.id !== 'ev-BUYER_QUALIFICATION'),
    })
    expect(unknown.status).toBe('STOPPED')
    expect(unknown.blockedControls).toContain('BUYER_QUALIFICATION')

    const stale = evaluateActionPreflight({
      ...basePreflightInput(subject),
      controls: controls({ BUYER_QUALIFICATION: {
        state: 'STALE' as const,
        evidenceRefs: ['ev-BUYER_QUALIFICATION'],
        observedAt: '2026-07-01T00:00:00.000Z',
        expiresAt: '2026-08-01T00:00:00.000Z',
      } }),
    })
    expect(stale.status).toBe('STOPPED')
    expect(stale.blockedControls).toContain('BUYER_QUALIFICATION')
  })

  it('fails with only a bounded sanitized error when a control read fails', () => {
    const subject = createReviewSubject(subjectInput())
    const result = evaluateActionPreflight({
      ...basePreflightInput(subject),
      controls: controls({ ACCOUNT_HEALTH: {
        state: 'ERROR' as const,
        error: { code: 'READ_FAILED', summary: 'Control read unavailable' },
      } }),
      evidence: basePreflightInput(subject).evidence.filter((item) => item.id !== 'ev-ACCOUNT_HEALTH'),
    })
    expect(result.status).toBe('FAILED')
    expect(result.error).toEqual({ code: 'READ_FAILED', summary: 'Control read unavailable' })
  })

  it('returns needs_review for an explicitly versioned elevated-risk policy without approval', () => {
    const subject = createReviewSubject(subjectInput())
    const result = evaluateActionPreflight({
      ...basePreflightInput(subject),
      elevatedRisk: { version: 'risk-policy/v1', reason: 'Sensitive audience requires human review' },
    })
    expect(result.status).toBe('NEEDS_REVIEW')
    expect(result.riskPolicyVersion).toBe('risk-policy/v1')
    expect(JSON.stringify(result)).not.toMatch(/approved|token|send/i)
  })

  it('recomputes the derived preflight authority and rejects a relabelled blocked result', () => {
    const subject = createReviewSubject(subjectInput())
    const stopped = evaluateActionPreflight({
      ...basePreflightInput(subject),
      controls: controls({ SUPPRESSION: { decision: 'BLOCK' as const } }),
    })
    const relabelled = {
      ...stopped,
      status: 'PASSED' as const,
      blockedControls: [],
      error: undefined,
    }
    const withoutFingerprint = Object.fromEntries(
      Object.entries(relabelled).filter(([key]) => key !== 'preflightFingerprint'),
    )
    const withNewFingerprint = {
      ...relabelled,
      preflightFingerprint: computeActionPreflightFingerprint(withoutFingerprint),
    }
    expect(() => verifyActionPreflight(withNewFingerprint)).toThrow(/derived|blocked|status/i)
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: withNewFingerprint }, trustedReceipt(subject))).toThrow(/derived|blocked|status|passed|trusted/i)
  })

  it('requires verifyActionPreflight to exact-compare against a supplied trusted evaluation', () => {
    const subject = createReviewSubject(subjectInput())
    const trustedEvaluation = trustedEvaluationInput(subject)
    const trustedPassed = evaluateActionPreflight({ ...trustedEvaluation, subject })
    const independentlyStopped = evaluateActionPreflight({
      ...trustedEvaluation,
      subject,
      controls: controls({ SUPPRESSION: { decision: 'BLOCK' as const } }),
    })
    expect(() => verifyActionPreflight(independentlyStopped, trustedReceipt(subject))).toThrow(/trusted|match|authority|preflight/i)
    expect(trustedPassed.status).toBe('PASSED')
  })

  it('does not create a pending review item for elevated risk or any non-passed status', () => {
    const subject = createReviewSubject(subjectInput())
    const needsReview = evaluateActionPreflight({
      ...basePreflightInput(subject),
      elevatedRisk: { version: 'risk-policy/v1', reason: 'Sensitive audience requires human review' },
    })
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: needsReview }, trustedReceipt(subject, { elevatedRisk: { version: 'risk-policy/v1', reason: 'Sensitive audience requires human review' } }))).toThrow(/PASSED|passed/i)
    for (const status of ['STOPPED', 'FAILED'] as const) {
      const preflight = evaluateActionPreflight({
        ...basePreflightInput(subject),
        controls: controls({ SUPPRESSION: { decision: 'BLOCK' as const } }),
      })
      expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: { ...preflight, status } }, trustedReceipt(subject, { controls: controls({ SUPPRESSION: { decision: 'BLOCK' as const } }) }))).toThrow(/PASSED|passed|derived|invalid|trusted/i)
    }
  })

  it('rejects duplicate/missing controls, cross-tenant evidence, future evidence, and stale mismatch', () => {
    const subject = createReviewSubject(subjectInput())
    expect(() => evaluateActionPreflight({
      ...basePreflightInput(subject),
      controls: [...controls(), controls()[0]!],
    })).toThrow(ShouhengReviewError)
    expect(() => evaluateActionPreflight({
      ...basePreflightInput(subject),
      evidence: [evidence('ev-CLAIM_VALIDATION', { tenantId: 'tenant-b' }), ...SHOUHENG_CONTROL_KEYS.slice(1).map((key) => evidence(`ev-${key}`))],
    })).toThrow(/tenant/i)
    expect(() => evaluateActionPreflight({
      ...basePreflightInput(subject),
      evidence: [evidence('ev-CLAIM_VALIDATION', { observedAt: '2026-08-15T00:00:00.000Z' }), ...SHOUHENG_CONTROL_KEYS.slice(1).map((key) => evidence(`ev-${key}`))],
    })).toThrow(/future/i)
  })

  it('creates exactly one deterministic immutable PENDING review item after a passed preflight', () => {
    const subject = createReviewSubject(subjectInput())
    const preflight = evaluateActionPreflight(basePreflightInput(subject))
    const receipt = trustedReceipt(subject)
    const first = openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight }, receipt)
    const second = openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight }, receipt)

    expect(first).toEqual(second)
    expect(first.state).toBe('PENDING')
    expect(first.id).toMatch(/^review-item:[a-f0-9]{64}$/)
    expect(first.subjectFingerprint).toBe(subject.subjectFingerprint)
    expect(first.trustedEvaluationFingerprint).toBe(receipt.receiptFingerprint)
    expect(JSON.stringify(first)).not.toMatch(/approved|rejected|revoked|expired|token|send/i)
  })

  it('does not reuse a review item when the subject or lineage changes', () => {
    const firstSubject = createReviewSubject(subjectInput())
    const firstPreflight = evaluateActionPreflight(basePreflightInput(firstSubject))
    const first = openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject: firstSubject, preflight: firstPreflight }, trustedReceipt(firstSubject))

    const changedSubject = createReviewSubject(subjectInput({ idempotencyKey: 'idem-new' }))
    const changedPreflight = evaluateActionPreflight(basePreflightInput(changedSubject))
    const changed = openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject: changedSubject, preflight: changedPreflight }, trustedReceipt(changedSubject))

    expect(changed.id).not.toBe(first.id)
    expect(changed.subjectFingerprint).not.toBe(first.subjectFingerprint)
    expect(() => openHumanReviewItem({ tenantId: 'tenant-b', asOf: AS_OF, subject: firstSubject, preflight: firstPreflight }, trustedReceipt(firstSubject))).toThrow(/tenant/i)
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject: firstSubject, preflight: { ...firstPreflight, status: 'STOPPED' } }, trustedReceipt(firstSubject))).toThrow(/invalid|passed|trusted/i)
  })

  it('recomputes an independent trusted evaluation before opening and rejects coordinated relabeling', () => {
    const subject = createReviewSubject(subjectInput())
    const trustedEvaluation = trustedEvaluationInput(subject)
    const passed = evaluateActionPreflight({ ...trustedEvaluation, subject })
    const relabelled = {
      ...passed,
      controls: passed.controls.map((control, index) => index === 0
        ? { ...control, decision: 'BLOCK' as const }
        : control),
      status: 'PASSED' as const,
      blockedControls: [],
      evidenceRefs: [],
      summary: 'All required controls are current and allowed.',
      preflightFingerprint: '',
    }
    relabelled.preflightFingerprint = computeActionPreflightFingerprint(
      Object.fromEntries(Object.entries(relabelled).filter(([key]) => key !== 'preflightFingerprint')),
    )
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: relabelled }, trustedReceipt(subject))).toThrow(/authority|trusted|match|preflight/i)
  })

  it('rejects trusted evidence reuse across controls and missing trusted asOf', () => {
    const subject = createReviewSubject(subjectInput())
    const trustedEvaluation = trustedEvaluationInput(subject)
    const passed = evaluateActionPreflight({ ...trustedEvaluation, subject })
    const reusedEvidence = {
      ...trustedEvaluation,
      controls: trustedEvaluation.controls.map((control, index) => index === 1
        ? { ...control, evidenceRefs: ['ev-CLAIM_VALIDATION'] }
        : control),
    }
    expect(() => evaluateActionPreflight({ ...reusedEvidence, subject })).toThrow(/evidence|reuse|duplicate/i)
    expect(() => trustedReceiptInput(subject, { controls: reusedEvidence.controls })).toThrow(/evidence|reuse|duplicate/i)
    const { asOf: _asOf, ...withoutAsOf } = trustedReceipt(subject)
    void _asOf
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: passed }, withoutAsOf as never)).toThrow(/asOf|as_of|trusted|invalid/i)
  })

  it('rejects trusted evidence that is not referenced by one of the required controls', () => {
    const subject = createReviewSubject(subjectInput())
    const trustedEvaluation = trustedEvaluationInput(subject)
    const receiptInput = trustedReceiptInput(subject)
    const withUnusedEvidence = {
      ...receiptInput,
      evidenceRefs: [...receiptInput.evidenceRefs, {
        id: 'ev-unused', tenantId: TENANT, sourceType: 'tenant_document' as const,
        sourceId: 'ev-unused', claim: 'Unused evidence', capturedAt: '2026-08-01T00:00:00.000Z', confidence: 1,
      }],
    }
    expect(() => createTrustedActionPreflightEvaluation(withUnusedEvidence)).toThrow(/unused|evidence|union/i)
    expect(() => evaluateActionPreflight({
      ...trustedEvaluation,
      subject,
      evidence: [...trustedEvaluation.evidence, evidence('ev-unused')],
    })).toThrow(/unused|evidence|union/i)
  })

  it('requires the trusted explicit risk policy to reproduce the submitted authority', () => {
    const subject = createReviewSubject(subjectInput())
    const trustedEvaluation = trustedEvaluationInput(subject, { elevatedRisk: { version: 'risk-policy/v1', reason: 'Sensitive audience requires human review' } })
    const needsReview = evaluateActionPreflight({ ...trustedEvaluation, subject })
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: needsReview }, trustedReceipt(subject))).toThrow(/risk|authority|PASSED|passed|match/i)
  })

  it('requires an independently injected trusted receipt and binds it to the outer tenant/asOf context', () => {
    const subject = createReviewSubject(subjectInput())
    const trusted = trustedReceipt(subject)
    const preflight = evaluateActionPreflight({ ...trustedEvaluationInput(subject), subject })
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight }, trusted)).not.toThrow()

    const drifted = { ...trusted, asOf: '2026-08-07T00:00:00.000Z' }
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight }, drifted)).toThrow(/tenant|asOf|context|receipt/i)
    const forged = { ...trusted, receiptFingerprint: 'b'.repeat(64) }
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight }, forged)).toThrow(/fingerprint|identity|receipt/i)
    const coordinatedForgery = structuredClone(trusted)
    coordinatedForgery.evidenceRefs[0]!.critical = true
    coordinatedForgery.receiptFingerprint = 'b'.repeat(64)
    coordinatedForgery.receiptId = `trusted-evaluation:${coordinatedForgery.receiptFingerprint}`
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight }, coordinatedForgery)).toThrow(/fingerprint|identity|receipt|payload/i)
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight, trustedEvaluation: trusted } as never, trusted)).toThrow(/unknown|trusted/i)
  })

  it('rejects a canonically re-signed receipt when the paired read-port identity remains unchanged', () => {
    const subject = createReviewSubject(subjectInput())
    const original = trustedReceipt(subject)
    const coordinatedInput = trustedReceiptInput(subject)
    coordinatedInput.evidenceRefs[0]!.critical = true
    const coordinated = createTrustedActionPreflightEvaluation(coordinatedInput)
    const preflight = evaluateActionPreflight({ ...trustedEvaluationInput(subject), subject })

    expect(coordinated.receiptId).not.toBe(original.receiptId)
    expect(() => openHumanReviewItemWithAuthority(
      { tenantId: TENANT, asOf: AS_OF, subject, preflight },
      coordinated,
      original.receiptId,
    )).toThrow(/expected|paired|authority|identity/i)
  })

  it('rejects equivalent-instant receipt asOf text that differs from the canonical context bytes', () => {
    const subject = createReviewSubject(subjectInput())
    const receipt = trustedReceipt(subject)
    const preflight = evaluateActionPreflight({ ...trustedEvaluationInput(subject), subject })

    expect(() => openHumanReviewItemWithAuthority(
      { tenantId: TENANT, asOf: '2026-08-14T08:00:00+08:00', subject, preflight },
      receipt,
      receipt.receiptId,
    )).toThrow(/canonical|exact|asOf|context/i)
  })

  it('rejects coordinated STOPPED-to-PASSED relabeling and risk deletion at the open boundary', () => {
    const subject = createReviewSubject(subjectInput())
    const blockedInput = trustedEvaluationInput(subject, { controls: controls({ SUPPRESSION: { decision: 'BLOCK' as const } }) })
    const blockedTrusted = trustedReceipt(subject, { controls: blockedInput.controls })
    const stopped = evaluateActionPreflight({ ...blockedInput, subject })
    const relabelled = {
      ...stopped,
      status: 'PASSED' as const,
      blockedControls: [],
      error: undefined,
    }
    relabelled.preflightFingerprint = computeActionPreflightFingerprint(
      Object.fromEntries(Object.entries(relabelled).filter(([key]) => key !== 'preflightFingerprint')),
    )
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: relabelled }, blockedTrusted)).toThrow(/authority|trusted|passed|receipt/i)

    const riskInput = trustedEvaluationInput(subject, { elevatedRisk: { version: 'risk-policy/v1', reason: 'Sensitive audience requires human review' } })
    const riskTrusted = trustedReceipt(subject, { elevatedRisk: riskInput.elevatedRisk })
    const riskPreflight = evaluateActionPreflight({ ...riskInput, subject })
    const riskDeleted = trustedReceipt(subject)
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: riskPreflight }, riskDeleted)).toThrow(/risk|authority|passed|receipt/i)
    expect(() => openHumanReviewItem({ tenantId: TENANT, asOf: AS_OF, subject, preflight: riskPreflight }, riskTrusted)).toThrow(/PASSED|passed/i)
  })
})
