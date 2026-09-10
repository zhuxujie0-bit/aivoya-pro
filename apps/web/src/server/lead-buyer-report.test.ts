import { describe, expect, it, vi } from 'vitest'
import { createInMemorySearchLeadsRepository, createSearchLeadsServerContext, handleSearchLeadsApiRequest } from './search-leads-api'

const now = '2026-09-10T08:00:00.000Z'
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const request = (id: string, method = 'GET') => new Request(`https://aivoya.test/api/v1/leads/${id}/buyer-report`, { method })

async function fixture(options: { badCitation?: boolean; aiFailure?: boolean; fabricatedClaim?: boolean; wrongEmployer?: boolean } = {}) {
  const repository = createInMemorySearchLeadsRepository()
  await repository.appendSource({ id: 'discovery', providerId: 'outscraper', operation: 'google_maps_search', mode: 'live', status: 'completed', capturedAt: now, license: '' })
  const { company } = await repository.upsertCompany({ name: 'Example Tools', normalizedName: 'example tools', country: 'United States', sourceIds: ['discovery'] })
  const { lead } = await repository.upsertLead({ companyId: company.id, stage: 'new', sourceIds: ['discovery'], evidenceIds: [], scores: { credibility: 40, maturity: 80, priority: 58, reasons: [] }, verificationStatus: 'unknown', squareStatus: 'LISTED' })
  let suppliedFacts: Array<{ id: string; value: unknown }> = []
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('outscraper')) return json({ id: 'maps-report', data: [[{ name: 'Example Tools', site: 'https://example-tools.test', country: 'United States', city: 'Chicago', phone: '+13125550100', type: 'Tool distributor' }]] })
    if (url.includes('organizations/enrich')) return json({ organization: { name: 'Example Tools', primary_domain: 'example-tools.test', website_url: 'https://example-tools.test', estimated_num_employees: 120, short_description: 'Industrial tool distributor.' } })
    if (url.includes('mixed_people')) return json({ people: [{ id: 'person-1', first_name: 'Morgan', last_name_obfuscated: 'C***', title: 'Owner', organization: { name: options.wrongEmployer ? 'Completely Different Business' : 'Example Tools' } }] })
    if (url.includes('people/match')) return json({ person: { id: 'person-1', name: 'Morgan Chen', title: 'Owner', email: 'morgan@example-tools.test', email_status: 'verified', organization: { name: 'Example Tools', primary_domain: 'example-tools.test' } } })
    if (url.endsWith('/v1/responses')) {
      if (options.aiFailure) return json({ error: 'unavailable' }, 503)
      const body = JSON.parse(String(init?.body))
      suppliedFacts = JSON.parse(body.input[1].content).facts
      const citation = options.badCitation ? 'made-up-fact' : 'company.employees'
      const selection = { summaryFactIds: [citation], tradeFactIds: [], nextStep: null }
      const fabricated = { summary: { zh: '该企业下周采购。', en: 'This company has 9000 employees and will buy next week.', evidenceIds: ['company.employees'] }, purchaseSignals: [], suggestedApproach: null }
      return json({ id: 'ai-report', output_text: JSON.stringify(options.fabricatedClaim ? fabricated : selection) })
    }
    throw new Error(`Unexpected provider URL: ${url}`)
  })
  const context = createSearchLeadsServerContext({ repository, now: () => now, env: { OUTSCRAPER_API_KEY: 'test-key', LEAD_SEARCH_PROVIDER: 'outscraper', APOLLO_API_KEY: 'test-key', LEAD_ENRICHMENT_PROVIDER: 'apollo', APOLLO_ENABLE_PERSON_ENRICHMENT: 'true', OPENAI_API_KEY: 'test-key' }, fetch })
  return { repository, lead, context, fetch, suppliedFacts: () => suppliedFacts }
}

describe('connected-provider buyer reports', () => {
  it('loads saved facts without making paid provider or AI calls', async () => {
    const f = await fixture()
    const response = await handleSearchLeadsApiRequest(request(f.lead.id), f.context)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.result.company.name).toBe('Example Tools')
    expect(body.report).toBeNull()
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it('retrieves connected provider data, supplies it to AI, and keeps the report across reloads', async () => {
    const f = await fixture()
    const response = await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.result.company).toMatchObject({ id: f.lead.companyId, website: 'https://example-tools.test', employees: 120 })
    expect(body.result.contact).toMatchObject({ fullName: 'Morgan Chen', email: 'morgan@example-tools.test' })
    expect(body.report.analysis.summary.en).toBe('Employees: 120')
    expect(f.suppliedFacts()).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'company.employees', value: 120 })]))
    expect(body.report.sources).toEqual(expect.arrayContaining([expect.objectContaining({ capability: 'trade', status: 'not_configured' })]))
    const after = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(after.report).toEqual(body.report)
    const calls = f.fetch.mock.calls.length
    await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)
    expect(f.fetch).toHaveBeenCalledTimes(calls)
    expect((await f.repository.getLead(f.lead.id))?.company.employees).toBe(120)
  })

  it.each([{ badCitation: true }, { aiFailure: true }, { fabricatedClaim: true }])('keeps retrieved facts but never substitutes a fabricated AI report on %j', async (options) => {
    const f = await fixture(options)
    const response = await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.result.company.employees).toBe(120)
    expect(body.report.analysis).toBeNull()
    expect(body.report.status).toBe('partial')
    expect(body.report.sources).toEqual(expect.arrayContaining([expect.objectContaining({ capability: 'analysis', status: 'failed' })]))
  })

  it('rejects a person whose current employer differs even when the search matches a past employer', async () => {
    const f = await fixture({ wrongEmployer: true })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.contacts).toEqual([])
    expect(f.fetch.mock.calls.some(([url]) => String(url).includes('people/match'))).toBe(false)
  })

  it('invalidates saved analysis after the configured model changes', async () => {
    const f = await fixture()
    await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)
    f.context.env.OPENAI_MODEL = 'another-configured-model'
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(body.report).toBeNull()
  })

  it('coalesces concurrent generation requests', async () => {
    const f = await fixture()
    const responses = await Promise.all([1, 2].map(() => handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)))
    expect(await responses[0].json()).toEqual(await responses[1].json())
    expect(f.fetch.mock.calls.filter(([url]) => String(url).endsWith('/v1/responses'))).toHaveLength(1)
  })

  it('excludes explicitly mock and generated records from factual analysis', async () => {
    const f = await fixture()
    await f.repository.appendSource({ id: 'discovery', providerId: 'mock', operation: 'demo', mode: 'mock', status: 'completed', capturedAt: now, license: '' })
    await f.repository.updateCompanyProfile(f.lead.companyId, { employees: 700 })
    f.context.env = {}
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.report.facts).toEqual([])
    expect(body.result.company.employees).toBeUndefined()
    expect(body.result.company.description).toBeUndefined()
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it('includes legacy saved customs data without fetching it again', async () => {
    const f = await fixture()
    f.context.env = { IMPORTYETI_API_KEY: 'test-key' }
    await f.repository.updateCompanyProfile(f.lead.companyId, { importYetiSlug: 'example-tools' })
    await f.repository.saveCompanyTradeDetail({ slug: 'example-tools', totalShipments: 250, lastShipmentDate: '2026-07-01', capturedAt: now })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.report.facts).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'trade.shipments', value: 250, sourceIds: [expect.any(String)] })]))
    expect(body.tradeDetail).toMatchObject({ totalShipments: 250, capturedAt: now })
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it.each([{ website: 'https://different.test', country: 'United States' }, { website: 'https://example-tools.test', country: 'China' }])('rejects a customs profile with a conflicting known identity: %j', async identity => {
    const f = await fixture()
    f.context.env = { IMPORTYETI_API_KEY: 'test-key' }
    await f.repository.updateCompanyProfile(f.lead.companyId, { domain: 'example-tools.test', importYetiSlug: 'example-tools' })
    await f.context.importYetiProfileRepository.upsertSuccessfulSnapshot({ tenantId: f.context.actor.tenantId, slug: 'example-tools', profileData: { title: 'Example Tools', ...identity, total_shipments: 999 }, schemaVersion: 'importyeti-company-profile-v1', fetchedAt: now })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.tradeDetail).toBeNull()
    expect(body.report.facts.some((fact: {id: string}) => fact.id.startsWith('trade.'))).toBe(false)
    expect((await f.repository.getLead(f.lead.id))?.company.tradeStats).toBeUndefined()
    expect(f.fetch).not.toHaveBeenCalled()
  })

  it('never overwrites saved shipment totals when a newly fetched customs profile belongs to a different company', async () => {
    const f = await fixture()
    f.context.env = { IMPORTYETI_API_KEY: 'test-key' }
    await f.repository.updateCompanyProfile(f.lead.companyId, { domain: 'example-tools.test', importYetiSlug: 'example-tools', tradeStats: { shipments: 5 } })
    f.fetch.mockImplementation(async () => json({ data: { title: 'Example Tools', website: 'https://different.test', country: 'China', total_shipments: 999 } }))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.tradeDetail).toBeNull()
    expect((await f.repository.getLead(f.lead.id))?.company.tradeStats?.shipments).toBe(5)
  })

  it('keeps independently retrieved data when one connected provider fails', async () => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => String(url).includes('organizations/enrich') ? json({}, 503) : original(url, init))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.company.website).toBe('https://example-tools.test')
    expect(body.result.contact.fullName).toBe('Morgan Chen')
    expect(body.result.company.employees).toBeUndefined()
    expect(body.report.status).toBe('partial')
  })

  it('does not treat a contact record as proof of purchasing intent', async () => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => String(url).endsWith('/v1/responses') ? json({ output_text: JSON.stringify({ summaryFactIds: ['company.name'], tradeFactIds: ['contacts.0.fullName'], nextStep: { action: 'discuss_requirements', evidenceIds: ['contacts.0.fullName'] } }) }) : original(url, init))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.report.analysis).toBeNull()
  })

  it('rejects an organization enrichment result for a different business', async () => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => String(url).includes('organizations/enrich') ? json({ organization: { name: 'Wrong Business', estimated_num_employees: 987, short_description: 'Not this company' } }) : original(url, init))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.company.employees).toBeUndefined()
    expect(body.result.company.description).toBeUndefined()
    expect(body.result.contact.fullName).toBe('Morgan Chen')
  })

  it('does not return another tenant’s report or call providers for an inaccessible lead', async () => {
    const f = await fixture()
    const other = createSearchLeadsServerContext({ fetch: f.fetch, repository: createInMemorySearchLeadsRepository() })
    expect((await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), other)).status).toBe(404)
    expect(f.fetch).not.toHaveBeenCalled()
  })
})
