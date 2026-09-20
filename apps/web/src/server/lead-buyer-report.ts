import { createHash, randomUUID } from 'node:crypto'
import { buyerAnalysisInstructions, buyerAnalysisResponseFormat, buyerEvidenceContext, parseBuyerAnalysis } from './lead-buyer-analysis'
import { reserveCredit } from './quota-gate'
import type { BuyerReportAnalysis, BuyerReportCapability, BuyerReportFact, BuyerReportFactLabel, BuyerReportProgress, BuyerReportSourceStatus, LeadBuyerReport } from '../lib/search-leads/buyer-report'
import type { CompanyTradeDetail } from './importyeti-company-profile'
import type { SearchLeadsServerContext, SearchLeadResult, ContactRecord } from './search-leads/contracts'

type Lead = NonNullable<Awaited<ReturnType<SearchLeadsServerContext['repository']['getLead']>>>
export interface BuyerReportResult extends SearchLeadResult { contacts: ContactRecord[]; buyerReport?: LeadBuyerReport }
export type BuyerReportTradeDetail = CompanyTradeDetail & { capturedAt: string; sourceId: string }
export interface BuyerReportDependencies {
  company(lead: Lead): Promise<BuyerReportSourceStatus>
  contacts(lead: Lead): Promise<BuyerReportSourceStatus>
  trade(lead: Lead): Promise<BuyerReportSourceStatus>
  cachedTrade(lead: Lead): Promise<BuyerReportTradeDetail | null>
}
const flights = new WeakMap<SearchLeadsServerContext['repository'], Map<string, { work: Promise<Response>; phase: BuyerReportProgress }>>()
const CACHE_MS = 7 * 24 * 60 * 60 * 1000
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const jobIdFor = (leadId: string) => `lead-buyer-report-v1:${leadId}`

/** GET reads saved data/progress; POST can create a missing report or explicitly refresh one. */
export async function handleLeadBuyerReport(request: Request, leadId: string, context: SearchLeadsServerContext, deps: BuyerReportDependencies): Promise<Response> {
  if (!['GET', 'POST'].includes(request.method)) return response({ ok: false, error: { code: 'METHOD_NOT_ALLOWED' } }, 405)
  const lead = await context.repository.getLead(leadId, context.actor.userId)
  if (!lead) return response({ ok: false, error: { code: 'LEAD_NOT_FOUND' } }, 404)
  const cached = await readReport(lead, context, deps)
  if (request.method === 'GET') return response({ ok: true, ...cached })
  const body = await request.json().catch(() => ({})) as { refresh?: unknown; onlyIfMissing?: unknown }
  let pending = flights.get(context.repository)
  if (!pending) { pending = new Map(); flights.set(context.repository, pending) }
  const existing = pending.get(leadId)
  if (existing) return (await existing.work).clone()
  if (cached.report && (body.onlyIfMissing === true || (cached.report.status === 'ready' && !cached.reportStale && body.refresh !== true))) return response({ ok: true, ...cached })
  const flight = {
    phase: 'company' as BuyerReportProgress,
    work: Promise.resolve().then(async () => {
      if (body.onlyIfMissing === true) {
        const current = await context.repository.getLead(leadId, context.actor.userId)
        if (!current) return response({ ok: false, error: { code: 'LEAD_NOT_FOUND' } }, 404)
        const latest = await readReport(current, context, deps)
        if (latest.report) return response({ ok: true, ...latest, progress: undefined })
      }
      return generateReport(lead, context, deps, phase => { flight.phase = phase })
    }).finally(() => pending.delete(leadId)),
  }
  // Install the flight before the next asynchronous read so repeated opens join it.
  pending.set(leadId, flight)
  return (await flight.work).clone()
}

async function readReport(lead: Lead, context: SearchLeadsServerContext, deps: BuyerReportDependencies) {
  const trade = await deps.cachedTrade(lead)
  const facts = await collectFacts(lead, trade, context)
  const fingerprint = fingerprintOf(facts, context)
  const saved = (await context.repository.getResults(jobIdFor(lead.id)))[0]?.buyerReport
  const age = saved ? Date.parse(context.now()) - Date.parse(saved.generatedAt) : NaN
  const report = saved && [1, 2].includes(saved.version) ? saved : null
  const reportStale = Boolean(report && (report.version !== 2 || report.fingerprint !== fingerprint || !(age >= 0 && age < CACHE_MS)))
  return { result: resultFor(lead, facts), report, reportStale, tradeDetail: trade, progress: flights.get(context.repository)?.get(lead.id)?.phase }
}

async function generateReport(lead: Lead, context: SearchLeadsServerContext, deps: BuyerReportDependencies, onProgress: (phase: BuyerReportProgress) => void): Promise<Response> {
  const sources: LeadBuyerReport['sources'] = []
  const run = async (capability: BuyerReportCapability, action: () => Promise<BuyerReportSourceStatus>) => {
    try { sources.push({ capability, status: await action() }) }
    catch { sources.push({ capability, status: 'failed' }) }
  }
  // Company identity/website improves contact and customs matching. Independent lookups follow.
  await run('company', () => deps.company(lead))
  let current = await context.repository.getLead(lead.id, context.actor.userId)
  if (!current) return response({ ok: false, error: { code: 'LEAD_NOT_FOUND' } }, 404)
  const companyUpdated = current
  onProgress('data')
  await Promise.all([run('contacts', () => deps.contacts(companyUpdated)), run('trade', () => deps.trade(companyUpdated))])
  current = await context.repository.getLead(lead.id, context.actor.userId)
  if (!current) return response({ ok: false, error: { code: 'LEAD_NOT_FOUND' } }, 404)
  const trade = await deps.cachedTrade(current)
  const facts = await collectFacts(current, trade, context)
  const result = resultFor(current, facts)
  onProgress('analysis')
  const analysis = await interpretFacts(facts, context, lead.id, { company: result.company, contacts: result.contacts, customs: trade?.profile })
  sources.push({ capability: 'analysis', status: analysis.status })
  // A failed explicit refresh must not erase the last useful saved analysis.
  const previous = (await context.repository.getResults(jobIdFor(lead.id)))[0]?.buyerReport
  if (!analysis.value && previous?.analysis) return response({ ok: true, result, report: previous, reportStale: true, analysisRefreshFailed: true, tradeDetail: trade })
  const report: LeadBuyerReport = {
    version: 2,
    status: analysis.value && !sources.some(source => source.status === 'failed') ? 'ready' : 'partial',
    generatedAt: context.now(),
    fingerprint: fingerprintOf(facts, context), facts,
    sources: sources.sort((a, b) => a.capability.localeCompare(b.capability)),
    analysis: analysis.value,
  }
  await context.repository.saveJob({ id: jobIdFor(lead.id), query: { query: current.company.name, limit: 1, detailLevel: 'full' }, status: 'completed', cacheState: 'miss', resultCount: 1, sourceIds: [...new Set(facts.flatMap(fact => fact.sourceIds))], createdAt: report.generatedAt, completedAt: report.generatedAt }, [{ ...result, buyerReport: report }])
  return response({ ok: true, result, report, reportStale: false, tradeDetail: trade })
}

function resultFor(lead: Lead, facts: BuyerReportFact[]): BuyerReportResult {
  // Do not reintroduce excluded demo/generated values through the profile above the report.
  const company = facts.some(fact => fact.id === 'company.name') ? lead.company : {
    id: lead.company.id, name: lead.company.name, normalizedName: lead.company.normalizedName,
    sourceIds: lead.company.sourceIds, createdAt: lead.company.createdAt, updatedAt: lead.company.updatedAt,
  }
  const contacts = (lead.contacts ?? (lead.contact ? [lead.contact] : [])).slice(0, 25).filter((_, index) => facts.some(fact => fact.id.startsWith(`contacts.${index}.`)))
  const contact = contacts.find(item => item.id === lead.contact?.id) ?? contacts[0]
  const safeLead = { ...lead, company, contacts, contact }
  return { id: lead.id, lead: safeLead, company, contact, contacts, scores: lead.scores, evidence: lead.evidence, matchReasons: lead.scores.reasons, verification: lead.verification ?? { phone: 'unknown', email: 'unknown', reverseEvidence: 'unknown' } }
}

async function collectFacts(lead: Lead, trade: BuyerReportTradeDetail | null, context: SearchLeadsServerContext): Promise<BuyerReportFact[]> {
  const facts: BuyerReportFact[] = []
  const add = (id: string, label: BuyerReportFactLabel, value: unknown, sourceIds: string[], subject?: string) => {
    if (typeof value === 'number' && Number.isFinite(value)) facts.push({ id, label, value, sourceIds, ...(subject ? { subject } : {}) })
    else if (typeof value === 'string' && value.trim()) facts.push({ id, label, value: value.trim().slice(0, 3000), sourceIds, ...(subject ? { subject } : {}) })
  }
  const sourceIds = [...new Set([...lead.sourceIds, ...lead.company.sourceIds, ...(lead.contacts ?? []).flatMap(contact => contact.sourceIds), ...lead.evidence.map(item => item.sourceId)])]
  const sourceRows = await Promise.all(sourceIds.map(id => context.repository.getSource(id)))
  const usable = new Set(sourceRows.filter(source => source && source.status === 'completed' && source.mode !== 'mock' && source.providerId !== 'mock' && source.providerId !== 'openai').map(source => source!.id))
  const rejected = new Set(sourceRows.filter(source => source && (source.mode === 'mock' || source.providerId === 'mock' || source.providerId === 'openai')).map(source => source!.id))
  const companySources = lead.company.sourceIds.filter(id => usable.has(id))
  const company = lead.company
  // Saved fields remain useful even when legacy source metadata is absent; do not invent a provider.
  if (!lead.company.sourceIds.some(id => rejected.has(id))) {
    add('company.name', 'name', company.name, companySources)
    add('company.website', 'website', company.website || company.domain, companySources)
    add('company.location', 'location', [company.city, company.state, company.country].filter(Boolean).join(', '), companySources)
    for (const key of ['industry', 'description', 'employees', 'revenue', 'foundedYear'] as const) add(`company.${key}`, key, company[key], companySources)
    if (!company.industry) add('company.industry', 'industry', company.category, companySources)
    else if (company.category !== company.industry) add('company.category', 'industry', company.category, companySources)
    add('company.phone', 'phone', company.phone, companySources)
    add('company.address', 'location', company.address, companySources)
    add('company.rating', 'rating', company.rating, companySources)
    add('company.reviewCount', 'reviewCount', company.reviewCount, companySources)
    for (const [channel, link] of Object.entries(company.socialLinks ?? {})) add(`company.social.${channel}`, 'socialProfile', link, companySources)
  }
  for (const [index, contact] of (lead.contacts ?? (lead.contact ? [lead.contact] : [])).slice(0, 25).entries()) {
    if (contact.sourceIds.some(id => rejected.has(id))) continue
    const refs = contact.sourceIds.filter(id => usable.has(id))
    for (const [key, label] of [['fullName', 'contact'], ['title', 'title'], ['email', 'email'], ['phone', 'phone'], ['linkedinUrl', 'linkedin']] as const) add(`contacts.${index}.${key}`, label, contact[key], refs)
  }
  for (const [index, item] of lead.evidence.entries()) {
    if (!usable.has(item.sourceId)) continue
    add(`evidence.${index}.claim`, 'evidence', item.claim, [item.sourceId])
    if (item.observedAt) add(`evidence.${index}.date`, 'observedAt', item.observedAt, [item.sourceId])
  }
  if (trade) {
    add('trade.firstShipment', 'firstShipment', trade.firstShipmentDate, [trade.sourceId])
    add('trade.shipments', 'shipments', trade.totalShipments ?? trade.profile.shipmentSummary.totalShipments, [trade.sourceId])
    add('trade.latestShipment', 'latestShipment', trade.lastShipmentDate, [trade.sourceId])
    add('trade.products', 'products', trade.profile.hsCodes.slice(0, 12).map(product => product.description || product.hsCode).filter(Boolean).join(', '), [trade.sourceId])
    add('trade.suppliers', 'suppliers', trade.profile.suppliers.slice(0, 30).map(supplier => supplier.name).filter(Boolean).join(', '), [trade.sourceId])
    for (const label of ['monthlyTeuRecent', 'monthlyTeuPrior', 'activeYears'] as const) add(`trade.${label}`, label, trade.profile.shipmentSummary[label], [trade.sourceId])
    add('trade.chinaSourcingShare', 'chinaSourcingShare', trade.chinaShipmentSharePct, [trade.sourceId])
    for (const [index, supplier] of trade.profile.suppliers.slice(0, 30).entries()) {
      add(`trade.suppliers.${index}.shipments`, 'supplierShipments', supplier.shipments12m, [trade.sourceId], supplier.name)
      add(`trade.suppliers.${index}.country`, 'location', supplier.country, [trade.sourceId], supplier.name)
    }
    for (const [index, product] of trade.profile.hsCodes.slice(0, 30).entries()) {
      add(`trade.products.${index}.code`, 'hsCode', product.hsCode, [trade.sourceId], product.description)
      add(`trade.products.${index}.shipments`, 'shipments', product.shipments, [trade.sourceId], product.description)
    }
    add('trade.tradingPartners', 'tradingPartners', trade.profile.tradingPartners.slice(0, 30).map(partner => partner.name).filter(Boolean).join(', '), [trade.sourceId])
  }
  return facts
}

function fingerprintOf(facts: BuyerReportFact[], context: SearchLeadsServerContext): string {
  const env = context.env
  const configuration = {
    company: env.LEAD_SEARCH_PROVIDER, companyConnected: Boolean(env.OUTSCRAPER_API_KEY?.trim()),
    contacts: env.LEAD_ENRICHMENT_PROVIDER, contactsConnected: Boolean(env.APOLLO_API_KEY?.trim()),
    fallbackConnected: Boolean(env.PEOPLEDATALABS_API_KEY?.trim()), unlock: env.APOLLO_ENABLE_PERSON_ENRICHMENT,
    trade: env.TRADE_DATA_PROVIDER, tradeConnected: Boolean(env.IMPORTYETI_API_KEY?.trim()),
    analysis: env.LEAD_INTELLIGENCE_PROVIDER, analysisConnected: Boolean(env.OPENAI_API_KEY?.trim()),
    model: env.OPENAI_MODEL, base: env.OPENAI_BASE_URL,
  }
  return createHash('sha256').update(JSON.stringify({ contract: 'buyer-intelligence-prose-v2-structured', facts, configuration })).digest('hex')
}

async function interpretFacts(facts: BuyerReportFact[], context: SearchLeadsServerContext, leadId: string, providerData: unknown): Promise<{ value: BuyerReportAnalysis | null; status: BuyerReportSourceStatus }> {
  if (!context.env.OPENAI_API_KEY?.trim() || (context.env.LEAD_INTELLIGENCE_PROVIDER && context.env.LEAD_INTELLIGENCE_PROVIDER !== 'openai')) return { value: null, status: 'not_configured' }
  if (!context.fetch || !facts.length) return { value: null, status: 'failed' }
  const marker = `buyer-report:${leadId}:${randomUUID()}`
  const base = (context.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com').replace(/\/+$/, '').replace(/\/v1$/, '')
  let value: BuyerReportAnalysis | null = null
  const reservation = await reserveCredit({ tenantId: context.actor.tenantId, actorId: context.actor.userId, entitlementKey: 'phase0.test.jobs', amount: 1 }).catch(() => null)
  if (!reservation) return { value: null, status: 'failed' }
  try {
    const result = await context.fetch(`${base}/v1/responses`, {
      method: 'POST', signal: AbortSignal.timeout(45_000),
      headers: { Authorization: `Bearer ${context.env.OPENAI_API_KEY.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: context.env.OPENAI_MODEL?.trim() || 'gpt-4.1-mini', store: false, max_output_tokens: 6500, text: { format: buyerAnalysisResponseFormat(facts) }, input: [
        { role: 'system', content: buyerAnalysisInstructions },
        { role: 'user', content: JSON.stringify({ facts, providerData: buyerEvidenceContext(providerData) }) },
      ] }),
    })
    if (result.ok) {
      const payload = await result.json() as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> }
      const output = payload.output_text ?? payload.output?.flatMap(item => item.content ?? []).filter(item => item.type === 'output_text').map(item => item.text ?? '').join('') ?? ''
      value = parseBuyerAnalysis(JSON.parse(output), facts)
    }
  } catch { /* Retrieved facts remain available; no generated success fallback. */ }
  if (value) await reservation.commit()
  else await reservation.release()
  await context.repository.appendUsage({ id: marker, providerId: 'openai', operation: 'lead_buyer_report', credits: 0, totalCallCount: 1, newCallCount: 1, cachedCallCount: 0, status: value ? 'completed' : 'failed', searchJobId: jobIdFor(leadId), recordedAt: context.now() })
  return { value, status: value ? 'ready' : 'failed' }
}
