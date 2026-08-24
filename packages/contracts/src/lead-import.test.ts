import { describe, expect, it } from 'vitest'
import {
  LeadCandidatePayloadSchema,
  LeadImportCommitRequestSchema,
  LeadImportPreviewResponseSchema,
} from './lead-import.js'

const UUID = {
  candidate: '30000000-0000-4000-8000-000000000001',
  source: '30000000-0000-4000-8000-000000000002',
  batch: '30000000-0000-4000-8000-000000000003',
  lead: '30000000-0000-4000-8000-000000000004',
} as const

describe('lead import contracts', () => {
  it('accepts an evidence-backed public company candidate', () => {
    const candidate = LeadCandidatePayloadSchema.parse({
      candidateId: UUID.candidate,
      displayName: 'Example Stamping GmbH',
      legalName: 'Example Stamping GmbH',
      companyRoles: ['manufacturer', 'buyer'],
      description: 'Automotive metal stamping company.',
      primaryDomain: 'example-stamping.de',
      websiteUrl: 'https://example-stamping.de/',
      country: 'Germany',
      region: 'Baden-Württemberg',
      city: 'Stuttgart',
      address: 'Example Straße 1, Stuttgart',
      latitude: 48.7758,
      longitude: 9.1829,
      contacts: [
        { kind: 'email', value: 'sales@example-stamping.de', normalizedValue: 'sales@example-stamping.de' },
        { kind: 'phone', value: '+49 711 123456', normalizedValue: '+49711123456' },
      ],
      externalIdentities: [{ provider: 'google_maps', externalId: 'ChIJ-example' }],
      sources: [{
        sourceId: UUID.source,
        provider: 'official_website',
        sourceUrl: 'https://example-stamping.de/kontakt',
        query: 'automotive stamping company Stuttgart',
        pageTitle: 'Kontakt | Example Stamping',
        collectedAt: '2026-08-12T08:00:00.000Z',
      }],
      evidence: [{
        field: 'email',
        value: 'sales@example-stamping.de',
        sourceUrl: 'https://example-stamping.de/kontakt',
        pageTitle: 'Kontakt | Example Stamping',
        collectedAt: '2026-08-12T08:00:00.000Z',
        method: 'mailto',
        excerpt: 'E-Mail: sales@example-stamping.de',
      }],
      relevanceReason: 'Supplies stamped automotive assemblies.',
      confidence: 0.91,
    })

    expect(candidate.evidence[0]?.field).toBe('email')
    expect(candidate.contacts).toHaveLength(2)
  })

  it('rejects evidence excerpts over 500 characters', () => {
    const parsed = LeadCandidatePayloadSchema.safeParse({
      candidateId: UUID.candidate,
      displayName: 'Example Stamping GmbH',
      companyRoles: ['manufacturer'],
      contacts: [],
      externalIdentities: [],
      sources: [],
      evidence: [{
        field: 'displayName',
        value: 'Example Stamping GmbH',
        sourceUrl: 'https://example-stamping.de/',
        pageTitle: 'Example Stamping',
        collectedAt: '2026-08-12T08:00:00.000Z',
        method: 'visible_text',
        excerpt: 'x'.repeat(501),
      }],
      confidence: 0.5,
    })

    expect(parsed.success).toBe(false)
  })

  it('parses a preview without treating conflicts as committed mutations', () => {
    const preview = LeadImportPreviewResponseSchema.parse({
      batchId: UUID.batch,
      clientBatchId: '30000000-0000-4000-8000-000000000005',
      expiresAt: '2026-08-13T08:00:00.000Z',
      items: [{
        candidateId: UUID.candidate,
        disposition: 'conflict',
        matchLeadId: UUID.lead,
        conflicts: [{
          field: 'websiteUrl',
          existingValue: 'https://old.example/',
          incomingValue: 'https://example-stamping.de/',
          manuallyEdited: true,
          defaultResolution: 'keep_aivoya',
        }],
        errors: [],
      }],
      summary: { create: 0, enrich: 0, unchanged: 0, conflict: 1, invalid: 0, forbidden: 0 },
    })

    expect(preview.items[0]?.conflicts[0]?.defaultResolution).toBe('keep_aivoya')
  })

  it('requires one explicit resolution per candidate field and rejects duplicates', () => {
    const parsed = LeadImportCommitRequestSchema.safeParse({
      resolutions: [
        { candidateId: UUID.candidate, field: 'websiteUrl', resolution: 'keep_aivoya' },
        { candidateId: UUID.candidate, field: 'websiteUrl', resolution: 'use_incoming' },
      ],
    })

    expect(parsed.success).toBe(false)
  })
})
