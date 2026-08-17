import { describe, expect, it } from 'vitest'

import {
  LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
  lieyingEnrichBuyerContactsInputSchema,
  lieyingEnrichBuyerContactsResultSchema,
  type LieyingAssertedContact,
} from '../lieying-enrich-runtime.js'

const TENANT = '11111111-1111-4111-8111-111111111111'
const TELEMETRY = { durationMs: 0, toolCalls: 0, modelVersion: 'lieying-enrich-buyer-contacts/1', promptVersion: 'none/1' }

function assertedContact(): LieyingAssertedContact {
  return {
    contactId: 'contact:' + 'a'.repeat(64),
    identityState: 'ASSERTED',
    identityBasis: ['company_domain_email'],
    fullName: 'Dana Buyer',
    title: 'Purchasing Manager',
    roleRelevance: 'HIGH',
    channels: [{ kind: 'email', value: 'dana.buyer@buyer.example', verification: 'STRUCTURAL_DOMAIN_MATCH' }],
    providerId: 'census-contacts',
    providerRecordId: 'p-100',
    evidenceRefs: ['contact-evidence:' + 'b'.repeat(64)],
  }
}

function enrichedData() {
  const contact = assertedContact()
  const base = {
    candidateId: 'candidate-company:1',
    candidateFingerprint: 'c'.repeat(64),
    discoveryRunId: 'discovery-run:1',
    resolvedCompanyId: 'company-1',
    companyName: 'Buyer',
    domain: 'buyer.example',
    contacts: [contact],
    possibleContacts: [],
    excluded: [],
    warnings: [],
  }
  return {
    ...base,
    enrichmentState: 'ENRICHED' as const,
    artifact: {
      artifactId: 'enriched-contact-set:' + 'd'.repeat(64),
      artifactType: 'enriched_contact_set',
      schemaVersion: 'enriched-contact-set/v1',
      version: '1.0.0',
      fingerprint: 'e'.repeat(64),
      contentFingerprint: 'e'.repeat(64),
      tenantId: TENANT,
      entityId: 'company-1',
      enrichedAt: '2026-08-13T00:00:00.000Z',
      evidenceIds: ['contact-evidence:' + 'b'.repeat(64)],
      ...base,
    },
    reviewReasons: [],
  }
}

const EVIDENCE_REF = {
  id: 'contact-evidence:' + 'b'.repeat(64),
  tenantId: TENANT,
  referenceKind: 'canonical_external',
  sourceType: 'contact_provider',
  sourceId: 'census-contacts',
  claim: 'Contact row.',
  capturedAt: '2026-08-13T00:00:00.000Z',
  confidence: 0.6,
}

describe('Lieying enrich-buyer-contacts strict runtime contracts', () => {
  it('exports the public contract boundary', () => {
    expect(LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID).toBe('lieying/enrich-buyer-contacts')
    expect(lieyingEnrichBuyerContactsInputSchema).toBeDefined()
    expect(lieyingEnrichBuyerContactsResultSchema).toBeDefined()
  })

  it('accepts a completed result only with the score-buyer-opportunity intent', () => {
    const base = {
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      evidenceRefs: [EVIDENCE_REF],
      telemetry: TELEMETRY,
      nextHandoffs: ['zhiyin/score-buyer-opportunity'],
    }
    expect(lieyingEnrichBuyerContactsResultSchema.parse({
      ...base,
      status: 'completed',
      data: enrichedData(),
    })).toMatchObject({ status: 'completed' })

    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({
      ...base,
      status: 'completed',
      nextHandoffs: [],
      data: enrichedData(),
    })).toThrow(/score-buyer-opportunity/)
  })

  it('accepts sanitized stopped and failed terminal data without a fake contact artifact', () => {
    const base = {
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      evidenceRefs: [],
      telemetry: TELEMETRY,
      nextHandoffs: [],
    }
    expect(lieyingEnrichBuyerContactsResultSchema.parse({
      ...base,
      status: 'stopped',
      data: { reasonCode: 'insufficient_or_stale_evidence', summary: 'No contact carried assertion-grade evidence.' },
    })).toMatchObject({ status: 'stopped' })
    expect(lieyingEnrichBuyerContactsResultSchema.parse({
      ...base,
      status: 'stopped',
      data: { reasonCode: 'unresolved_company_identity', summary: 'The company artifact has no resolved identity.' },
    })).toMatchObject({ status: 'stopped' })
    expect(lieyingEnrichBuyerContactsResultSchema.parse({
      ...base,
      status: 'failed',
      data: { reasonCode: 'LIEYING_FIXTURE_INVALID', summary: 'Lieying enrichment fixture was rejected safely.' },
      error: { code: 'LIEYING_FIXTURE_INVALID', message: 'invalid fixture', retryable: false },
    })).toMatchObject({ status: 'failed' })
  })

  it('rejects a stopped reason code outside the public stopped contract', () => {
    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      status: 'stopped',
      data: { reasonCode: 'arbitrary_stopped_reason', summary: 'unsafe status-specific reason' },
      evidenceRefs: [],
      telemetry: TELEMETRY,
      nextHandoffs: [],
    })).toThrow(/stopped reasonCode/i)
  })

  it('rejects needs_review: weak rows stay POSSIBLE, they never park a run', () => {
    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      status: 'needs_review',
      data: enrichedData(),
      evidenceRefs: [EVIDENCE_REF],
      telemetry: TELEMETRY,
      nextHandoffs: [],
    })).toThrow(/does not emit needs_review/)
  })

  it('rejects an asserted contact without exactly one structural company-domain email', () => {
    const withoutEmail = enrichedData()
    withoutEmail.contacts = [{
      ...assertedContact(),
      channels: [{ kind: 'phone', value: '+1-555-0100', verification: 'PROVIDER_CLAIM' }],
    }]
    withoutEmail.artifact.contacts = withoutEmail.contacts
    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      status: 'completed',
      data: withoutEmail,
      evidenceRefs: [EVIDENCE_REF],
      telemetry: TELEMETRY,
      nextHandoffs: ['zhiyin/score-buyer-opportunity'],
    })).toThrow(/structural company-domain email/)
  })

  it('rejects a possible contact that carries a usable channel', () => {
    const withChannel = enrichedData()
    withChannel.possibleContacts = [{
      contactId: 'possible-contact:' + 'f'.repeat(64),
      identityState: 'POSSIBLE',
      identityBasis: ['provider_claim_only'],
      fullName: 'Lee Sourcing',
      title: 'Supply Chain Analyst',
      roleRelevance: 'HIGH',
      channels: [{ kind: 'email', value: 'lee@buyer.example', verification: 'PROVIDER_CLAIM' }],
      reason: 'Provider claims employment; no structural evidence.',
      providerId: 'census-contacts',
      providerRecordId: 'p-101',
      evidenceRefs: ['contact-evidence:' + 'b'.repeat(64)],
    }] as never
    withChannel.artifact.possibleContacts = withChannel.possibleContacts
    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      status: 'completed',
      data: withChannel,
      evidenceRefs: [EVIDENCE_REF],
      telemetry: TELEMETRY,
      nextHandoffs: ['zhiyin/score-buyer-opportunity'],
    })).toThrow()
  })

  it('rejects result-artifact drift on company binding and contact content', () => {
    const base = {
      skillId: LIEYING_ENRICH_BUYER_CONTACTS_SKILL_ID,
      status: 'completed' as const,
      evidenceRefs: [EVIDENCE_REF],
      telemetry: TELEMETRY,
      nextHandoffs: ['zhiyin/score-buyer-opportunity'],
    }
    const rebound = enrichedData()
    rebound.artifact.entityId = 'company-rebound'
    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({ ...base, data: rebound })).toThrow()

    const renamed = enrichedData()
    renamed.artifact.contacts = [{ ...assertedContact(), fullName: 'Someone Else' }]
    expect(() => lieyingEnrichBuyerContactsResultSchema.parse({ ...base, data: renamed })).toThrow()
  })

  it('requires the company artifact and rejects cross-tenant input', () => {
    const companyArtifact = {
      artifactId: 'candidate-company-artifact-1',
      artifactType: 'candidate_company',
      schemaVersion: 'candidate-company/v1',
      version: '1.0.0',
      fingerprint: 'a'.repeat(64),
      contentFingerprint: 'b'.repeat(64),
      tenantId: TENANT,
      entityId: 'candidate-company:1',
      rawEvidenceIds: ['raw-a'],
    }
    const context = {
      tenantId: TENANT,
      actorId: '22222222-2222-4222-8222-222222222222',
      agentId: 'lieying',
      agentRunId: '66666666-6666-4666-8666-666666666666',
      skillRunId: '77777777-7777-4777-8777-777777777777',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: 'd'.repeat(64),
      idempotencyKey: 'lieying-enrich-contract',
      asOf: '2026-08-13T00:00:00.000Z',
    }
    const data = {
      companyArtifact,
      contactResponses: [{ fixtureId: 'contact-fixture-1', providerId: 'census-contacts', retrievedAt: '2026-08-13T00:00:00.000Z', sourceConfidence: 0.6 }],
    }
    expect(lieyingEnrichBuyerContactsInputSchema.parse({ context, data, evidenceRefs: [] })).toBeDefined()
    expect(() => lieyingEnrichBuyerContactsInputSchema.parse({
      context,
      data: { ...data, companyArtifact: { ...companyArtifact, tenantId: '33333333-3333-4333-8333-333333333333' } },
      evidenceRefs: [],
    })).toThrow(/tenant mismatch/)
    expect(() => lieyingEnrichBuyerContactsInputSchema.parse({
      context,
      data: { ...data, contactResponses: [...data.contactResponses, ...data.contactResponses] },
      evidenceRefs: [],
    })).toThrow(/distinct/)
  })
})
