import { describe, expect, it } from 'vitest'

import {
  LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
  lieyingCandidateArtifactIdentitySchema,
  lieyingVerifyCompanyIdentityInputSchema,
  lieyingVerifyCompanyIdentityResultSchema,
} from '../lieying-runtime.js'

describe('Lieying verify-company-identity strict runtime contracts', () => {
  it('exports the public contract boundary', () => {
    expect(LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID).toBe('lieying/verify-company-identity')
    expect(lieyingVerifyCompanyIdentityInputSchema).toBeDefined()
    expect(lieyingVerifyCompanyIdentityResultSchema).toBeDefined()
  })

  it('accepts sanitized stopped and failed terminal data without a fake identity artifact', () => {
    const base = {
      skillId: LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
      evidenceRefs: [],
      telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'lieying-verify-company-identity/1', promptVersion: 'none/1' },
      nextHandoffs: [],
    }

    expect(lieyingVerifyCompanyIdentityResultSchema.parse({
      ...base,
      status: 'stopped',
      data: { reasonCode: 'insufficient_or_stale_evidence', summary: 'No usable current identity evidence was available.' },
    })).toMatchObject({ status: 'stopped' })

    expect(lieyingVerifyCompanyIdentityResultSchema.parse({
      ...base,
      status: 'failed',
      data: { reasonCode: 'LIEYING_CONTENT_FINGERPRINT_MISMATCH', summary: 'Lieying verification fixture was rejected safely.' },
      error: { code: 'LIEYING_CONTENT_FINGERPRINT_MISMATCH', message: 'candidate content fingerprint mismatch', retryable: false },
    })).toMatchObject({ status: 'failed' })
  })

  it('rejects a stopped reason code outside the public stopped contract', () => {
    const base = {
      skillId: LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
      evidenceRefs: [],
      telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'lieying-verify-company-identity/1', promptVersion: 'none/1' },
      nextHandoffs: [],
    }
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse({
      ...base,
      status: 'stopped',
      data: { reasonCode: 'arbitrary_stopped_reason', summary: 'unsafe status-specific reason' },
    })).toThrow(/stopped reasonCode/i)
  })

  it('rejects a stopped result that projects evidence or a handoff', () => {
    expect(() => lieyingVerifyCompanyIdentityResultSchema.parse({
      skillId: LIEYING_VERIFY_COMPANY_IDENTITY_SKILL_ID,
      status: 'stopped',
      data: { reasonCode: 'insufficient_or_stale_evidence', summary: 'No usable current identity evidence was available.' },
      evidenceRefs: [{
        id: 'evidence-1', tenantId: '11111111-1111-4111-8111-111111111111', referenceKind: 'canonical_external',
        sourceType: 'public_business', sourceId: 'source-1', claim: 'safe claim', capturedAt: '2026-08-13T00:00:00.000Z', confidence: 0.5,
      }],
      telemetry: { durationMs: 0, toolCalls: 0, modelVersion: 'lieying-verify-company-identity/1', promptVersion: 'none/1' },
      nextHandoffs: ['lieying/enrich-buyer-contacts'],
    })).toThrow()
  })

  it('requires exact sorted unique rawEvidenceIds on the Candidate identity', () => {
    const identity = {
      artifactId: 'candidate-company-artifact-1',
      artifactType: 'candidate_company',
      schemaVersion: 'candidate-company/v1',
      version: '1.0.0',
      fingerprint: 'a'.repeat(64),
      contentFingerprint: 'b'.repeat(64),
      tenantId: '11111111-1111-4111-8111-111111111111',
      entityId: 'candidate-company:1',
      rawEvidenceIds: ['raw-a', 'raw-b'],
    }
    expect(lieyingCandidateArtifactIdentitySchema.parse(identity).rawEvidenceIds).toEqual(['raw-a', 'raw-b'])
    expect(() => lieyingCandidateArtifactIdentitySchema.parse({ ...identity, rawEvidenceIds: ['raw-b', 'raw-a'] })).toThrow()
    expect(() => lieyingCandidateArtifactIdentitySchema.parse({ ...identity, rawEvidenceIds: ['raw-a', 'raw-a'] })).toThrow()
    expect(() => lieyingCandidateArtifactIdentitySchema.parse({ ...identity, rawEvidenceIds: [] })).toThrow()
  })
})
