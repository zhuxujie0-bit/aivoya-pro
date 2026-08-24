import { createHash, randomUUID } from 'node:crypto'
import type { LeadCandidatePayload } from '@aivoya/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withTenantTransaction } from '../tenant-transaction.js'
import { getPostgres16Fixture } from '../testing/index.js'
import { ImportBatchStore } from './import-batch-store.js'
import { LeadStore } from './lead-store.js'

describe('lead import persistence', () => {
  const admin = getPostgres16Fixture().createAdminClient()
  const leads = new LeadStore()
  const batches = new ImportBatchStore(leads)
  let actorId: string
  let tenantId: string
  let foreignTenantId: string

  beforeAll(async () => {
    const actor = await admin.user.create({
      data: { emailNormalized: `lead-store-${randomUUID()}@aivoya.local`, displayName: 'Lead Store' },
    })
    actorId = actor.id
    tenantId = (await admin.tenant.create({
      data: { slug: `lead-store-${randomUUID()}`, name: 'Lead Store', createdById: actor.id },
    })).id
    foreignTenantId = (await admin.tenant.create({
      data: { slug: `lead-foreign-${randomUUID()}`, name: 'Foreign Leads', createdById: actor.id },
    })).id
  })

  afterAll(async () => admin.$disconnect())

  it('stores preview state without mutating leads and commits one batch once', async () => {
    const candidate = candidateFixture()
    const context = () => ({ tenantId, actorId, requestId: randomUUID() })
    const requestHash = createHash('sha256').update(JSON.stringify(candidate)).digest('hex')
    const preview = await batches.createPreview(context(), {
      clientBatchId: randomUUID(), requestHash, candidates: [candidate],
    })

    expect(preview.items).toEqual([expect.objectContaining({
      candidateId: candidate.candidateId,
      disposition: 'create',
      matchLeadId: null,
    })])
    await expect(withTenantTransaction(context(), (tx) => leads.count(tx))).resolves.toBe(0)

    const first = await batches.commit(context(), preview.batchId)
    const second = await batches.commit(context(), preview.batchId)

    expect(second).toEqual(first)
    expect(first.items).toEqual([expect.objectContaining({
      candidateId: candidate.candidateId,
      disposition: 'create',
      leadId: expect.any(String),
    })])
    await expect(withTenantTransaction(context(), (tx) => leads.count(tx))).resolves.toBe(1)
  })

  it('keeps preview and committed leads tenant-isolated', async () => {
    const context = { tenantId, actorId, requestId: randomUUID() }
    const foreignContext = { tenantId: foreignTenantId, actorId, requestId: randomUUID() }
    const ownCount = await withTenantTransaction(context, (tx) => leads.count(tx))
    const foreignCount = await withTenantTransaction(foreignContext, (tx) => leads.count(tx))

    expect(ownCount).toBeGreaterThan(0)
    expect(foreignCount).toBe(0)
  })

  it('previews an exact domain as enrichment and protects manual Aivoya fields on commit', async () => {
    const context = () => ({ tenantId, actorId, requestId: randomUUID() })
    const original = candidateFixture({
      candidateId: randomUUID(),
      primaryDomain: 'manual-example.de',
      websiteUrl: 'https://manual.example.de/',
      description: 'Original human description',
    })
    const seeded = await withTenantTransaction(context(), (tx) => leads.commitCandidate(tx, original, {
      disposition: 'create', matchLeadId: null, resolutions: [], actorId,
    }))
    await withTenantTransaction(context(), (tx) => tx.lead.update({
      where: { id: seeded.leadId },
      data: { manualFields: ['websiteUrl', 'description'] },
    }))

    const incoming = candidateFixture({
      candidateId: randomUUID(),
      primaryDomain: 'manual-example.de',
      websiteUrl: 'https://incoming.example.de/',
      description: 'Machine replacement',
    })
    const requestHash = createHash('sha256').update(JSON.stringify(incoming)).digest('hex')
    const preview = await batches.createPreview(context(), {
      clientBatchId: randomUUID(), requestHash, candidates: [incoming],
    })
    expect(preview.items[0]).toMatchObject({ disposition: 'conflict', matchLeadId: seeded.leadId })

    await batches.commit(context(), preview.batchId)
    const stored = await withTenantTransaction(context(), (tx) => tx.lead.findUniqueOrThrow({
      where: { id: seeded.leadId },
    }))
    expect(stored).toMatchObject({
      websiteUrl: 'https://manual.example.de/',
      description: 'Original human description',
    })
  })
})

function candidateFixture(overrides: Partial<LeadCandidatePayload> = {}): LeadCandidatePayload {
  const candidateId = overrides.candidateId ?? randomUUID()
  const sourceId = randomUUID()
  return {
    candidateId,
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
    contacts: [{ kind: 'email', value: 'sales@example-stamping.de', normalizedValue: 'sales@example-stamping.de' }],
    externalIdentities: [{ provider: 'google_maps', externalId: `ChIJ-${candidateId}` }],
    sources: [{
      sourceId,
      provider: 'official_website',
      sourceUrl: 'https://example-stamping.de/kontakt',
      query: 'automotive stamping Stuttgart',
      pageTitle: 'Kontakt | Example Stamping',
      collectedAt: '2026-08-12T08:00:00.000Z',
    }],
    evidence: [{
      field: 'email', value: 'sales@example-stamping.de',
      sourceUrl: 'https://example-stamping.de/kontakt',
      pageTitle: 'Kontakt | Example Stamping',
      collectedAt: '2026-08-12T08:00:00.000Z', method: 'mailto',
      excerpt: 'sales@example-stamping.de',
    }],
    relevanceReason: 'Supplies stamped automotive assemblies.',
    confidence: 0.91,
    ...overrides,
  }
}
