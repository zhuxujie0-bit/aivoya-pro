import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createPrismaClient } from './db'
import { createPrismaSearchLeadsRepositoryFactory } from './search-leads-prisma-repository'
import { createSearchLeadsServerContext } from './search-leads-api'
import { handleLeadBuyerReport, type BuyerReportDependencies } from './lead-buyer-report'

// Opt-in integration test. Apply Web migrations to a disposable local database first.
const url = process.env.BUYER_REPORT_TEST_DATABASE_URL
if (url && (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname) || new URL(url).pathname !== '/aivoya_report_test')) {
  throw new Error('Buyer report integration tests require the disposable local aivoya_report_test database')
}

describe.skipIf(!url)('buyer report PostgreSQL persistence', () => {
  const clients: ReturnType<typeof createPrismaClient>[] = []
  const client = () => { const value = createPrismaClient(url!); clients.push(value); return value }
  const tenantId = `buyer-report-test-${randomUUID()}`
  const now = '2026-09-10T08:00:00.000Z'
  afterAll(async () => { await Promise.all(clients.map(value => value.$disconnect())) })

  it('adds nullable enrichment columns without changing an existing company', async () => {
    const prisma = client()
    const sql = readFileSync(new URL('../../prisma/migrations/20260910113000_company_enrichment_fields/migration.sql', import.meta.url), 'utf8')
    await prisma.$transaction(async tx => {
      // A transaction-local shadow table exercises the actual migration SQL safely.
      await tx.$executeRawUnsafe('CREATE TEMP TABLE "Company" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL) ON COMMIT DROP')
      await tx.$executeRaw`INSERT INTO "Company" ("id", "name") VALUES ('existing', 'Original 原名')`
      for (const statement of sql.split(';').filter(value => value.trim())) await tx.$executeRawUnsafe(statement)
      expect(await tx.$queryRaw`SELECT * FROM "Company"`).toEqual([{ id: 'existing', name: 'Original 原名', employees: null, revenue: null, industry: null, foundedYear: null }])
    })
  })

  it('merges concurrent company and trade updates, survives new clients, and prevents cross-tenant writes', async () => {
    const prisma = client()
    const repository = createPrismaSearchLeadsRepositoryFactory(prisma).forTenant(tenantId)
    const { company } = await repository.upsertCompany({ name: 'Original 原名 Tools', normalizedName: 'original tools', description: 'Old discovery role blurb', sourceIds: ['original'] })
    const { lead } = await repository.upsertLead({ companyId: company.id, stage: 'new', sourceIds: [], evidenceIds: [], scores: { credibility: 0, maturity: 0, priority: 0, reasons: [] }, verificationStatus: 'unknown', squareStatus: 'LISTED' })
    await Promise.all([
      repository.updateCompanyProfile(company.id, { name: 'Must not replace the entity name', description: 'Current company description', employees: 120, revenue: '$25M', industry: 'Tools', foundedYear: 1998, sourceIds: ['organization'] }),
      repository.updateCompanyProfile(company.id, { importYetiSlug: 'original-tools', tradeStats: { shipments: 250 }, tradeCapturedAt: now, sourceIds: ['trade'] }),
    ])
    const reopened = createPrismaSearchLeadsRepositoryFactory(client()).forTenant(tenantId)
    expect((await reopened.getLead(lead.id))?.company).toMatchObject({ name: 'Original 原名 Tools', description: 'Current company description', employees: 120, revenue: '$25M', industry: 'Tools', foundedYear: 1998, importYetiSlug: 'original-tools', tradeStats: { shipments: 250 }, sourceIds: expect.arrayContaining(['original', 'organization', 'trade']) })
    const other = createPrismaSearchLeadsRepositoryFactory(client()).forTenant(`${tenantId}-other`)
    expect(await other.updateCompanyProfile(company.id, { employees: 987 })).toBeNull()
    expect(await other.getLead(lead.id)).toBeNull()
    expect((await reopened.getLead(lead.id))?.company.employees).toBe(120)
  })

  it('preserves saved company details when a provider omits fields while accepting a real zero', async () => {
    const repository = createPrismaSearchLeadsRepositoryFactory(client()).forTenant(tenantId)
    const { company } = await repository.upsertCompany({
      name: 'Sparse Profile Tools', normalizedName: 'sparse profile tools', domain: 'sparse-profile.test', phone: '+13125550100',
      country: 'United States', city: 'Chicago', address: '123 Main St', category: 'Tools',
      description: 'Saved company description', employees: 42, industry: 'Distribution', sourceIds: ['saved'],
    })
    await repository.updateCompanyProfile(company.id, {
      phone: '', country: '', city: '', address: '', category: '', description: '', industry: undefined,
      employees: 0, sourceIds: ['sparse-provider'],
    })
    const reopened = createPrismaSearchLeadsRepositoryFactory(client()).forTenant(tenantId)
    expect(await reopened.getCompanyByDomain('sparse-profile.test')).toMatchObject({
      phone: '+13125550100', country: 'United States', city: 'Chicago', address: '123 Main St', category: 'Tools',
      description: 'Saved company description', employees: 0, industry: 'Distribution',
      sourceIds: expect.arrayContaining(['saved', 'sparse-provider']),
    })
  })

  it('reloads a saved report from PostgreSQL after replacing the runtime and its repository', async () => {
    const repository = createPrismaSearchLeadsRepositoryFactory(client()).forTenant(tenantId)
    const { company } = await repository.upsertCompany({ name: 'Saved Report Tools', normalizedName: 'saved report tools', employees: 42, foundedYear: 2001, sourceIds: [] })
    const { lead } = await repository.upsertLead({ companyId: company.id, stage: 'new', sourceIds: [], evidenceIds: [], scores: { credibility: 0, maturity: 0, priority: 0, reasons: [] }, verificationStatus: 'unknown', squareStatus: 'LISTED' })
    const actor = { tenantId, userId: 'report-test-user', role: 'sales' as const }
    const analysis = {
      summary: { zh: 'Saved Report Tools 有 42 名员工。', en: 'Saved Report Tools has 42 employees.', evidenceIds: ['company.employees'] },
      purchaseSignals: [], suggestedApproach: null,
      timeline: [{ dateFactId: 'company.foundedYear', statement: { zh: '企业于 2001 年成立。', en: 'The company was founded in 2001.', evidenceIds: ['company.foundedYear'] } }],
      recommendations: { valuePoint: null, channelAdvice: null }, contactStrategy: null, linkedinSearch: null, publicQueries: [],
      outreachDrafts: { email: null, linkedin: null, whatsapp: null },
    }
    const context = createSearchLeadsServerContext({ repository, actor, now: () => now, env: { OPENAI_API_KEY: 'local-test-only' }, fetch: async () => new Response(JSON.stringify({ output_text: JSON.stringify(analysis) })) })
    const deps: BuyerReportDependencies = { company: vi.fn(async () => 'not_configured'), contacts: vi.fn(async () => 'not_configured'), trade: vi.fn(async () => 'not_configured'), cachedTrade: vi.fn(async () => null) }
    const endpoint = `https://local.test/api/v1/leads/${lead.id}/buyer-report`
    const saved = await (await handleLeadBuyerReport(new Request(endpoint, { method: 'POST' }), lead.id, context, deps)).json()
    const reopened = createSearchLeadsServerContext({ repository: createPrismaSearchLeadsRepositoryFactory(client()).forTenant(tenantId), actor, now: () => now })
    const loaded = await (await handleLeadBuyerReport(new Request(endpoint), lead.id, reopened, deps)).json()
    expect(loaded.report).toEqual(saved.report)
    expect(loaded.report.analysis).toEqual(analysis)
    expect(loaded.report.facts).toContainEqual(expect.objectContaining({ id: 'company.employees', value: 42 }))
    expect(deps.company).toHaveBeenCalledTimes(1)
  })
})
