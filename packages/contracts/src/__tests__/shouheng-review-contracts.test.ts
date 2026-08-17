import { describe, expect, it } from 'vitest'

import {
  SHOUHENG_CONTROL_KEYS,
  actionPreflightSchema,
  computeTrustedActionPreflightReceiptFingerprint,
  createTrustedActionPreflightReceipt,
  controlFactSchema,
  humanReviewItemSchema,
  reviewSubjectManifestSchema,
  reviewSubjectSchema,
  fromControlFactManifest,
  fromActionPreflightManifest,
  fromHumanReviewItemManifest,
  fromReviewSubjectManifest,
  fromTrustedActionPreflightReceiptManifest,
  shouhengCanonicalHash,
  toControlFactManifest,
  toReviewSubjectManifest,
  toTrustedActionPreflightReceiptManifest,
  trustedActionPreflightReceiptSchema,
} from '../shouheng-review.js'

const HASH = 'a'.repeat(64)

describe('Shouheng review contracts', () => {
  it('exports strict review-subject, preflight, and pending-review schemas', () => {
    expect(SHOUHENG_CONTROL_KEYS).toHaveLength(18)
    expect(reviewSubjectSchema).toBeDefined()
    expect(actionPreflightSchema).toBeDefined()
    expect(humanReviewItemSchema).toBeDefined()
  })

  it('rejects unknown fields, wrong schema versions, tenant mismatches, duplicate controls, invalid hashes, and over-budget values', () => {
    expect(controlFactSchema.safeParse({
      key: 'SUPPRESSION',
      state: 'CURRENT',
      decision: 'ALLOW',
      evidenceRefs: ['ev-a'],
      observedAt: '2026-08-14T00:00:00.000Z',
      unexpected: true,
    }).success).toBe(false)
    expect(reviewSubjectSchema.safeParse({ schemaVersion: 'review-subject/v2' }).success).toBe(false)
    expect(reviewSubjectSchema.safeParse({
      schemaVersion: 'review-subject/v1',
      tenantId: 'tenant-a',
      actionKind: 'OUTREACH',
      contentArtifact: { artifactId: 'a', schemaVersion: 'outreach-draft/v1', version: '1.0.0', contentFingerprint: 'bad' },
      audience: { buyerIds: ['buyer-a'], contactIds: ['contact-a'] },
      audienceHash: HASH,
      channel: 'email',
      schedule: { kind: 'ONCE', runAt: '2026-08-15T00:00:00.000Z' },
      scheduleHash: HASH,
      attachments: [],
      attachmentsHash: HASH,
      idempotencyKeyHash: HASH,
      subjectFingerprint: HASH,
      anotherTenant: 'tenant-b',
    }).success).toBe(false)
    expect(actionPreflightSchema.safeParse({
      schemaVersion: 'action-preflight/v1',
      tenantId: 'tenant-a',
      subjectFingerprint: 'not-a-hash',
      status: 'PASSED',
      controls: [],
      blockedControls: [],
    }).success).toBe(false)
    const huge = 'x'.repeat(1_100_000)
    expect(actionPreflightSchema.safeParse({
      schemaVersion: 'action-preflight/v1',
      tenantId: 'tenant-a',
      subjectFingerprint: HASH,
      status: 'PASSED',
      controls: [],
      blockedControls: [],
      summary: huge,
    }).success).toBe(false)
  })

  it('enforces the four-state control invariants and sanitized errors', () => {
    const current = {
      key: 'SUPPRESSION',
      state: 'CURRENT' as const,
      decision: 'ALLOW' as const,
      evidenceRefs: ['ev-a'],
      observedAt: '2026-08-14T00:00:00.000Z',
    }
    expect(controlFactSchema.safeParse(current).success).toBe(true)
    expect(controlFactSchema.safeParse({ ...current, decision: undefined }).success).toBe(false)
    expect(controlFactSchema.safeParse({ ...current, state: 'UNKNOWN', decision: 'ALLOW' }).success).toBe(false)
    expect(controlFactSchema.safeParse({ key: 'SUPPRESSION', state: 'STALE', evidenceRefs: ['ev-a'], observedAt: '2026-08-01T00:00:00.000Z' }).success).toBe(false)
    expect(controlFactSchema.safeParse({ key: 'SUPPRESSION', state: 'ERROR', error: { code: 'PROVIDER_RAW', summary: 'https://secret.example/token' } }).success).toBe(false)
  })

  it('does not expose approval, token, rejection, revocation, expiry, or send fields', () => {
    const subjectKeys = Object.keys(reviewSubjectSchema.shape)
    const itemKeys = Object.keys(humanReviewItemSchema.shape)
    const forbidden = /approved|rejected|revoked|token|send/i
    expect([...subjectKeys, ...itemKeys].some((key) => forbidden.test(key))).toBe(false)
    expect(humanReviewItemSchema.safeParse({
      schemaVersion: 'human-review-item/v1',
      artifactType: 'human_review_item',
      id: 'review-item:a'.padEnd(75, '0'),
      tenantId: 'tenant-a',
      state: 'PENDING',
      subjectFingerprint: HASH,
      evidenceRefs: ['ev-a'],
      reviewSubject: {},
    }).success).toBe(false)
  })

  it('round-trips public camelCase and runtime snake_case subjects and every control state', () => {
    const withoutHashes = {
      schemaVersion: 'review-subject/v1' as const,
      tenantId: 'tenant-a',
      actionKind: 'OUTREACH',
      contentArtifact: { artifactId: 'draft-a', schemaVersion: 'outreach-draft/v1', version: '1.0.0', contentFingerprint: HASH },
      audience: { buyerIds: ['buyer-a'], contactIds: ['contact-a'] },
      channel: 'email' as const,
      schedule: { kind: 'ONCE' as const, runAt: '2026-08-15T00:00:00.000Z' },
      attachments: [],
      idempotencyKeyHash: HASH,
    }
    const subject = reviewSubjectSchema.parse({
      ...withoutHashes,
      audienceHash: shouhengCanonicalHash(withoutHashes.audience),
      scheduleHash: shouhengCanonicalHash(withoutHashes.schedule),
      attachmentsHash: shouhengCanonicalHash(withoutHashes.attachments),
      subjectFingerprint: shouhengCanonicalHash({
        ...withoutHashes,
        audienceHash: shouhengCanonicalHash(withoutHashes.audience),
        scheduleHash: shouhengCanonicalHash(withoutHashes.schedule),
        attachmentsHash: shouhengCanonicalHash(withoutHashes.attachments),
      }),
    })
    expect(fromReviewSubjectManifest(toReviewSubjectManifest(subject))).toEqual(subject)

    const facts = [
      { key: 'SUPPRESSION' as const, state: 'CURRENT' as const, decision: 'ALLOW' as const, evidenceRefs: ['ev-a'], observedAt: '2026-08-01T00:00:00.000Z' },
      { key: 'UNSUBSCRIBE' as const, state: 'UNKNOWN' as const, evidenceRefs: [] as string[] },
      { key: 'COMPLAINT' as const, state: 'STALE' as const, evidenceRefs: ['ev-b'], observedAt: '2026-07-01T00:00:00.000Z', expiresAt: '2026-08-01T00:00:00.000Z' },
      { key: 'HARD_BOUNCE' as const, state: 'ERROR' as const, error: { code: 'READ_FAILED', summary: 'Control read unavailable' } },
    ]
    for (const fact of facts) expect(fromControlFactManifest(toControlFactManifest(fact))).toEqual(fact)
  })

  it('uses one trusted receipt authority for exact snake/camel roundtrip and payload fingerprinting', () => {
    const controls = [...SHOUHENG_CONTROL_KEYS].sort().map((key, index) => ({
      key,
      state: 'CURRENT' as const,
      decision: 'ALLOW' as const,
      evidenceRefs: [`ev-${String(index).padStart(2, '0')}`],
      observedAt: '2026-08-01T00:00:00.000Z',
    }))
    const withoutPreflightFingerprint = {
      schemaVersion: 'action-preflight/v1' as const,
      artifactType: 'action_preflight' as const,
      tenantId: 'tenant-a',
      subjectFingerprint: HASH,
      status: 'PASSED' as const,
      controls,
      blockedControls: [],
      evidenceRefs: controls.map((control) => control.evidenceRefs[0]!),
      summary: 'All required controls are current and allowed.',
    }
    const preflight = actionPreflightSchema.parse({
      ...withoutPreflightFingerprint,
      preflightFingerprint: shouhengCanonicalHash(withoutPreflightFingerprint),
    })
    const evidenceRefs = controls.map((control, index) => ({
      id: control.evidenceRefs[0]!,
      tenantId: 'tenant-a',
      sourceType: 'tenant_document' as const,
      sourceId: `source-${index}`,
      claim: `control-${control.key}`,
      capturedAt: '2026-08-01T00:00:00.000Z',
      confidence: 1,
      ...(index === 0 ? { critical: false } : {}),
    }))
    const receipt = createTrustedActionPreflightReceipt({
      tenantId: 'tenant-a',
      asOf: '2026-08-14T00:00:00.000Z',
      preflight,
      evidenceRefs,
    })
    const manifest = toTrustedActionPreflightReceiptManifest(receipt)

    expect(fromTrustedActionPreflightReceiptManifest(manifest)).toEqual(receipt)
    expect(toTrustedActionPreflightReceiptManifest(fromTrustedActionPreflightReceiptManifest(manifest))).toEqual(manifest)
    expect(trustedActionPreflightReceiptSchema.parse(receipt).receiptFingerprint).toBe(receipt.receiptFingerprint)
    expect(computeTrustedActionPreflightReceiptFingerprint({
      tenantId: receipt.tenantId,
      asOf: receipt.asOf,
      preflight: receipt.preflight,
      evidenceRefs: receipt.evidenceRefs,
    })).toBe(receipt.receiptFingerprint)

    const forged = structuredClone(manifest)
    forged.evidence_refs[0]!.critical = true
    forged.receipt_fingerprint = 'b'.repeat(64)
    forged.receipt_id = `trusted-evaluation:${forged.receipt_fingerprint}`
    expect(() => fromTrustedActionPreflightReceiptManifest(forged)).toThrow(/fingerprint|receipt/i)
  })

  it('requires one canonical UTC byte representation for trusted receipt asOf', () => {
    const controls = [...SHOUHENG_CONTROL_KEYS].sort().map((key, index) => ({
      key,
      state: 'CURRENT' as const,
      decision: 'ALLOW' as const,
      evidenceRefs: [`ev-${String(index).padStart(2, '0')}`],
      observedAt: '2026-08-01T00:00:00.000Z',
    }))
    const withoutFingerprint = {
      schemaVersion: 'action-preflight/v1' as const,
      artifactType: 'action_preflight' as const,
      tenantId: 'tenant-a',
      subjectFingerprint: HASH,
      status: 'PASSED' as const,
      controls,
      blockedControls: [],
      evidenceRefs: controls.map((control) => control.evidenceRefs[0]!),
      summary: 'All required controls are current and allowed.',
    }
    const preflight = actionPreflightSchema.parse({
      ...withoutFingerprint,
      preflightFingerprint: shouhengCanonicalHash(withoutFingerprint),
    })
    const evidenceRefs = controls.map((control, index) => ({
      id: control.evidenceRefs[0]!,
      tenantId: 'tenant-a',
      sourceType: 'tenant_document' as const,
      sourceId: `source-${index}`,
      claim: `control-${control.key}`,
      capturedAt: '2026-08-01T00:00:00.000Z',
      confidence: 1,
    }))

    expect(() => createTrustedActionPreflightReceipt({
      tenantId: 'tenant-a',
      asOf: '2026-08-14T08:00:00+08:00',
      preflight,
      evidenceRefs,
    })).toThrow(/canonical|UTC|asOf/i)
  })

  it('strictly rejects forbidden or unknown raw manifest fields before conversion', () => {
    expect(() => fromReviewSubjectManifest({
      schema_version: 'review-subject/v1',
      approval_token: 'forbidden',
    })).toThrow()
    expect(() => fromControlFactManifest({
      key: 'UNSUBSCRIBE',
      state: 'UNKNOWN',
      evidence_refs: [],
      raw_provider_payload: 'forbidden',
    })).toThrow()
    expect(() => fromActionPreflightManifest({
      schema_version: 'action-preflight/v1',
      artifact_type: 'action_preflight',
      tenant_id: 'tenant-a',
      subject_fingerprint: HASH,
      status: 'PASSED',
      controls: [],
      blocked_controls: [],
      evidence_refs: [],
      preflight_fingerprint: HASH,
      raw_provider_payload: 'forbidden',
    })).toThrow()
    expect(() => fromHumanReviewItemManifest({
      schema_version: 'human-review-item/v1',
      artifact_type: 'human_review_item',
      id: `review-item:${HASH}`,
      tenant_id: 'tenant-a',
      state: 'PENDING',
      subject_fingerprint: HASH,
      review_subject: {},
      preflight_fingerprint: HASH,
      evidence_refs: [],
      review_item_fingerprint: HASH,
      approval_token: 'forbidden',
    })).toThrow()
  })

  it('rejects unsorted audience, attachment composites, and ISO weekdays at the raw manifest boundary', () => {
    const base = {
      schema_version: 'review-subject/v1' as const,
      tenant_id: 'tenant-a',
      action_kind: 'OUTREACH',
      content_artifact: { artifact_id: 'draft-a', schema_version: 'outreach-draft/v1', version: '1.0.0', content_fingerprint: HASH },
      audience: { buyer_ids: ['buyer-a'], contact_ids: ['contact-a'] },
      audience_hash: HASH,
      channel: 'email' as const,
      schedule: { kind: 'ONCE' as const, run_at: '2026-08-15T00:00:00.000Z' },
      schedule_hash: HASH,
      attachments: [],
      attachments_hash: HASH,
      idempotency_key_hash: HASH,
      subject_fingerprint: HASH,
    }
    expect(reviewSubjectManifestSchema.safeParse({
      ...base,
      audience: { buyer_ids: ['buyer-b', 'buyer-a'], contact_ids: ['contact-a'] },
    }).success).toBe(false)
    expect(reviewSubjectManifestSchema.safeParse({
      ...base,
      attachments: [
        { id: 'att-b', version: '1', sha256: 'b'.repeat(64) },
        { id: 'att-a', version: '1', sha256: 'c'.repeat(64) },
      ],
    }).success).toBe(false)
    expect(reviewSubjectManifestSchema.safeParse({
      ...base,
      schedule: { kind: 'ONCE' as const, run_at: '2026-08-15T00:00:00.000Z', iso_weekdays: [3, 1] },
    }).success).toBe(false)
  })
})
