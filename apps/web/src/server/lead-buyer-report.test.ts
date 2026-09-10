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
      const selection = {
        summary: { zh: 'Example Tools 是一家拥有 120 名员工的工业工具经销商。', en: 'Example Tools is an industrial tool distributor with 120 employees.', evidenceIds: [citation, 'company.description'] },
        purchaseSignals: [], suggestedApproach: null, timeline: [],
        recommendations: { valuePoint: { zh: '先向 Morgan Chen 了解工业工具的采购要求。', en: 'Ask Morgan Chen about industrial tool sourcing requirements.', evidenceIds: ['contacts.0.fullName', 'company.description'] }, channelAdvice: { zh: '通过已提供的工作邮箱联系 Morgan Chen。', en: 'Contact Morgan Chen using the supplied work email.', evidenceIds: ['contacts.0.email'] } },
        contactStrategy: null, linkedinSearch: null, publicQueries: [],
        outreachDrafts: { email: null, linkedin: null, whatsapp: null },
      }
      const fabricated = { ...selection, summary: { zh: '该企业拥有 9000 名员工。', en: 'This company has 9000 employees.', evidenceIds: ['company.employees'] } }
      return json({ id: 'ai-report', output_text: JSON.stringify(options.fabricatedClaim ? fabricated : selection) })
    }
    throw new Error(`Unexpected provider URL: ${url}`)
  })
  const context = createSearchLeadsServerContext({ repository, now: () => now, env: { OUTSCRAPER_API_KEY: 'test-key', LEAD_SEARCH_PROVIDER: 'outscraper', APOLLO_API_KEY: 'test-key', LEAD_ENRICHMENT_PROVIDER: 'apollo', APOLLO_ENABLE_PERSON_ENRICHMENT: 'true', OPENAI_API_KEY: 'test-key' }, fetch })
  return { repository, lead, context, fetch, suppliedFacts: () => suppliedFacts }
}

describe('connected-provider buyer reports', () => {
  it.each([false, true])('automatic creation reuses even stale saved reports without new provider calls (partial: %s)', async aiFailure => {
    const f = await fixture({ aiFailure })
    const saved = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    const calls = f.fetch.mock.calls.length
    f.context.now = () => '2026-10-10T08:00:00.000Z'
    const reopened = await (await handleSearchLeadsApiRequest(new Request(`https://aivoya.test/api/v1/leads/${f.lead.id}/buyer-report`, { method: 'POST', body: JSON.stringify({ onlyIfMissing: true }) }), f.context)).json()
    expect(reopened.report).toEqual(saved.report)
    expect(reopened.reportStale).toBe(true)
    expect(f.fetch).toHaveBeenCalledTimes(calls)
  })

  it('exposes retrieved company fields and current progress while analysis is running, then clears progress after saving', async () => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    let finish: () => void = () => {}
    const gate = new Promise<void>(resolve => { finish = resolve })
    f.fetch.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/v1/responses')) await gate
      return original(url, init)
    })
    const pending = handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)
    await vi.waitFor(() => expect(f.fetch.mock.calls.some(([url]) => String(url).endsWith('/v1/responses'))).toBe(true))
    const progress = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    finish()
    const saved = await (await pending).json()
    expect(progress.result.company.employees).toBe(120)
    expect(progress.report).toBeNull()
    expect(progress.progress).toBe('analysis')
    const reopened = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(reopened.progress).toBeUndefined()
    expect(reopened.report).toEqual(saved.report)
  })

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
    expect(body.report.analysis.summary.en).toBe('Example Tools is an industrial tool distributor with 120 employees.')
    expect(body.report.analysis.recommendations.channelAdvice.en).toBe('Contact Morgan Chen using the supplied work email.')
    expect(f.suppliedFacts()).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'company.employees', value: 120 })]))
    expect(body.report.sources).toEqual(expect.arrayContaining([expect.objectContaining({ capability: 'trade', status: 'not_configured' })]))
    const after = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(after.report).toEqual(body.report)
    const calls = f.fetch.mock.calls.length
    await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)
    expect(f.fetch).toHaveBeenCalledTimes(calls)
    expect((await f.repository.getLead(f.lead.id))?.company.employees).toBe(120)
  })

  it('requires structured bilingual statements and citations from the live Responses API', async () => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => {
      const response = await original(url, init)
      if (!String(url).endsWith('/v1/responses')) return response
      const output = (await response.json()).output_text
      return json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: output }] }] })
    })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    const call = f.fetch.mock.calls.find(([url]) => String(url).endsWith('/v1/responses'))!
    const format = JSON.parse(String(call[1]?.body)).text.format
    expect(format).toMatchObject({ type: 'json_schema', name: 'buyer_intelligence', strict: true })
    expect(format.schema.additionalProperties).toBe(false)
    expect(format.schema.required).toEqual(expect.arrayContaining(['summary', 'suggestedApproach', 'timeline', 'recommendations', 'outreachDrafts']))
    expect(format.schema.properties.summary.required).toEqual(expect.arrayContaining(['zh', 'en', 'evidenceIds']))
    expect(format.schema.properties.summary.properties.evidenceIds.minItems).toBe(1)
    expect(format.schema.properties.summary.properties.evidenceIds.items).toEqual({ $ref: '#/$defs/factId' })
    expect(format.schema.$defs.factId.enum).toEqual(f.suppliedFacts().map(fact => fact.id))
    expect(format.schema.properties.timeline.maxItems).toBe(0)
    expect(body.report.analysis?.summary.en).toBe('Example Tools is an industrial tool distributor with 120 employees.')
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

  it.each([
    { zh: '年营收 76 亿美元。', en: 'Annual revenue is $7.6B.', valid: true },
    { zh: '年营收 7,600,000,000 美元。', en: 'Annual revenue is $7.6 billion.', valid: true },
    { zh: '年营收 7.6 亿美元。', en: 'Annual revenue is $7.6B.', valid: false },
    { zh: '年营收 76 亿美元。', en: 'Annual revenue is $7.6M.', valid: false },
  ])('checks the actual numeric amount across bilingual units: $zh / $en', async ({ zh, en, valid }) => {
    const f = await fixture()
    await f.repository.updateCompanyProfile(f.lead.companyId, { revenue: '$7.6B' })
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => {
      const response = await original(url, init)
      if (!String(url).endsWith('/v1/responses')) return response
      const output = JSON.parse((await response.json()).output_text)
      output.summary = { zh, en, evidenceIds: ['company.revenue'] }
      return json({ output_text: JSON.stringify(output) })
    })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(Boolean(body.report.analysis)).toBe(valid)
  })

  it('rejects a person whose current employer differs even when the search matches a past employer', async () => {
    const f = await fixture({ wrongEmployer: true })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.contacts).toEqual([])
    expect(f.fetch.mock.calls.some(([url]) => String(url).includes('people/match'))).toBe(false)
  })

  it.each([400, 503])('preserves retrieved contacts when the secondary contact provider returns HTTP %s', async status => {
    const f = await fixture()
    f.context.env.PEOPLEDATALABS_API_KEY = 'test-secondary-key'
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => {
      if (String(url).includes('peopledatalabs')) return json({ error: { message: 'Provider request failed' } }, status)
      const response = await original(url, init)
      if (!String(url).includes('people/match')) return response
      const payload = await response.json()
      payload.person.email = null
      return json(payload)
    })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.contacts).toEqual([expect.objectContaining({ fullName: 'Morgan Chen', title: 'Owner' })])
    expect(body.report.facts).toContainEqual(expect.objectContaining({ id: 'contacts.0.fullName', value: 'Morgan Chen' }))
    expect(await f.repository.listUsage()).toEqual(expect.arrayContaining([
      expect.objectContaining({ providerId: 'apollo', status: 'completed' }),
      expect.objectContaining({ providerId: 'peopledatalabs', status: 'failed' }),
    ]))
  })

  it('treats a contact search with no matching records as an empty result', async () => {
    const f = await fixture()
    f.context.env.LEAD_ENRICHMENT_PROVIDER = 'peopledatalabs'
    f.context.env.PEOPLEDATALABS_API_KEY = 'test-secondary-key'
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => String(url).includes('peopledatalabs')
      ? json({ status: 404, data: [], total: 0 }, 404) : original(url, init))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.report.sources).toContainEqual({ capability: 'contacts', status: 'no_match' })
  })

  it.each([
    { job_company_website: 'unrelated-tools.test', job_company_location_country: 'United States' },
    { job_company_website: 'example-tools.test', job_company_location_country: 'Canada' },
  ])('rejects secondary contacts whose current employer conflicts with the known company: %j', async employer => {
    const f = await fixture()
    f.context.env.LEAD_ENRICHMENT_PROVIDER = 'peopledatalabs'
    f.context.env.PEOPLEDATALABS_API_KEY = 'test-secondary-key'
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => String(url).includes('peopledatalabs')
      ? json({ data: [{ full_name: 'Unrelated Buyer', work_email: 'buyer@unrelated-tools.test', job_company_name: 'Example Tools', job_title: 'Owner', ...employer }] })
      : original(url, init))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(await f.repository.listCompanyContacts(f.lead.companyId)).toEqual([])
    expect(body.result.company.domain).toBe('example-tools.test')
    expect(body.report.sources).toContainEqual({ capability: 'contacts', status: 'no_match' })
    expect(JSON.stringify(body.report.facts)).not.toContain('Unrelated Buyer')
  })

  it('takes the secondary company website only from an identity-matched contact', async () => {
    const f = await fixture()
    f.context.env.LEAD_ENRICHMENT_PROVIDER = 'peopledatalabs'
    f.context.env.PEOPLEDATALABS_API_KEY = 'test-secondary-key'
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => String(url).includes('peopledatalabs')
      ? json({ data: [
        { full_name: 'Unrelated Buyer', work_email: 'buyer@unrelated-tools.test', job_company_name: 'Other Business', job_company_website: 'unrelated-tools.test' },
        { full_name: 'Morgan Chen', work_email: 'morgan@example-tools.test', job_company_name: 'Example Tools', job_company_website: 'example-tools.test', job_company_location_country: 'United States' },
      ] }) : original(url, init))
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.company.domain).toBe('example-tools.test')
    expect(body.result.contact).toMatchObject({ fullName: 'Morgan Chen', email: 'morgan@example-tools.test' })
    expect(await f.repository.listCompanyContacts(f.lead.companyId)).toHaveLength(1)
    expect(JSON.stringify(body.report.facts)).not.toContain('unrelated-tools.test')
  })

  it.each([false, true])('retains organization fields from a matched contact only for the current company (conflict: %s)', async conflict => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => {
      const response = await original(url, init)
      if (!String(url).includes('people/match')) return response
      const payload = await response.json()
      payload.person.organization = { name: conflict ? 'Other Business' : 'Example Tools', primary_domain: conflict ? 'other.test' : 'example-tools.test', estimated_num_employees: 42, founded_year: 1998, industry: 'Industrial distribution' }
      return json(payload)
    })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.result.company.employees).toBe(conflict ? 120 : 42)
    if (!conflict) {
      expect(body.result.company.foundedYear).toBe(1998)
      expect(body.report.facts).toContainEqual(expect.objectContaining({ id: 'company.industry', value: 'Industrial distribution' }))
      expect(body.report.facts).toContainEqual(expect.objectContaining({ id: 'company.category', value: 'Tool distributor' }))
      expect((await f.repository.getLead(f.lead.id))?.company.description).toBe('Industrial tool distributor.')
    }
  })

  it('keeps saved analysis visible after the configured model changes without buying another report', async () => {
    const f = await fixture()
    const saved = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    const calls = f.fetch.mock.calls.length
    f.context.env.OPENAI_MODEL = 'another-configured-model'
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(body.report).toEqual(saved.report)
    expect(body.reportStale).toBe(true)
    expect(f.fetch).toHaveBeenCalledTimes(calls)
  })

  it('keeps a report beyond the freshness window until an explicit update', async () => {
    const f = await fixture()
    const saved = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    const calls = f.fetch.mock.calls.length
    f.context.now = () => '2026-10-10T08:00:00.000Z'
    const loaded = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(loaded.report).toEqual(saved.report)
    expect(loaded.reportStale).toBe(true)
    expect(f.fetch).toHaveBeenCalledTimes(calls)
  })

  it('supplies customs details and dated evidence to the model and persists its timeline text', async () => {
    const f = await fixture()
    await f.repository.updateCompanyProfile(f.lead.companyId, { importYetiSlug: 'example-tools' })
    await f.context.importYetiProfileRepository.upsertSuccessfulSnapshot({ tenantId: f.context.actor.tenantId, slug: 'example-tools', profileData: { title: 'Example Tools', website: 'https://example-tools.test', country: 'United States', total_shipments: 250, date_range: { end_date: '01/07/2026' }, suppliers_table: [{ supplier_name: 'Industrial Supplier 原名', shipments_12m: 24 }], hs_codes: [{ hs_code: '8205', description: 'Hand tools' }] }, schemaVersion: 'importyeti-company-profile-v1', fetchedAt: now })
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => {
      const response = await original(url, init)
      if (!String(url).endsWith('/v1/responses')) return response
      const supplied = JSON.parse(JSON.parse(String(init?.body)).input[1].content)
      expect(supplied.facts).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'trade.latestShipment', value: '2026-07-01' })]))
      expect(JSON.stringify(supplied)).toContain('Industrial Supplier 原名')
      expect(JSON.stringify(supplied)).toContain('24')
      expect(JSON.stringify(supplied)).not.toContain('test-key')
      const output = JSON.parse((await response.json()).output_text)
      output.timeline = [{ dateFactId: 'trade.latestShipment', statement: { zh: '最近一次有记录的进口活动；不能据此认定当前需求。', en: 'Latest recorded import activity; current demand remains unconfirmed.', evidenceIds: ['trade.latestShipment'] } }]
      return json({ output_text: JSON.stringify(output) })
    })
    const generated = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(generated.report.analysis.timeline[0]).toMatchObject({ dateFactId: 'trade.latestShipment', statement: { en: 'Latest recorded import activity; current demand remains unconfirmed.' } })
    const loaded = await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()
    expect(loaded.report.analysis).toEqual(generated.report.analysis)
  })

  it('rejects a timeline item that treats an undated employee count as an event date', async () => {
    const f = await fixture()
    const original = f.fetch.getMockImplementation()!
    f.fetch.mockImplementation(async (url, init) => {
      const response = await original(url, init)
      if (!String(url).endsWith('/v1/responses')) return response
      const output = JSON.parse((await response.json()).output_text)
      output.timeline = [{ dateFactId: 'company.employees', statement: output.summary }]
      return json({ output_text: JSON.stringify(output) })
    })
    const body = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    expect(body.report.analysis).toBeNull()
    expect(body.result.company.employees).toBe(120)
  })

  it('preserves the last successful analysis when an explicitly requested update fails', async () => {
    const f = await fixture()
    const saved = await (await handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)).json()
    f.fetch.mockImplementation(async () => json({}, 503))
    const updated = await (await handleSearchLeadsApiRequest(new Request(`https://aivoya.test/api/v1/leads/${f.lead.id}/buyer-report`, { method: 'POST', body: JSON.stringify({ refresh: true }) }), f.context)).json()
    expect(updated.report).toEqual(saved.report)
    expect(updated.analysisRefreshFailed).toBe(true)
    expect((await (await handleSearchLeadsApiRequest(request(f.lead.id), f.context)).json()).report).toEqual(saved.report)
  })

  it('coalesces concurrent generation requests', async () => {
    const f = await fixture()
    const responses = await Promise.all([1, 2].map(() => handleSearchLeadsApiRequest(request(f.lead.id, 'POST'), f.context)))
    expect(await responses[0].json()).toEqual(await responses[1].json())
    expect(f.fetch.mock.calls.filter(([url]) => String(url).endsWith('/v1/responses'))).toHaveLength(1)
  })

  it.each(['mock', 'live'] as const)('excludes mock-provider records and signals even when source mode is %s', async mode => {
    const f = await fixture()
    await f.repository.appendSource({ id: 'discovery', providerId: 'mock', operation: 'demo', mode, status: 'completed', capturedAt: now, license: '' })
    await f.repository.appendEvidence({ id: 'demo-signal', leadId: f.lead.id, companyId: f.lead.companyId, providerId: 'mock', sourceId: 'discovery', claim: 'Invented purchasing activity', observedAt: now, capturedAt: now, confidence: 1, license: '' })
    await f.repository.upsertLead({ ...f.lead, evidenceIds: ['demo-signal'] })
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
