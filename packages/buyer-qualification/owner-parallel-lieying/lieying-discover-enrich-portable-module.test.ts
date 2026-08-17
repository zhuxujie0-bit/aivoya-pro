import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  createLieyingPortableModule,
  createLieyingDiscoverEnrichPortableModule,
  createRawDiscoveryEvidence,
  createDiscoveryRunDefinition,
  createCanonicalCandidateCompany,
} from './index.js'
import {
  FileCaseReader,
  PortableAgentModuleRegistry,
  PortableAgentRunner,
} from '@aivoya/agent-portable-runtime'
import {
  lieyingContactEnrichmentResponseSchema,
  lieyingEnrichBuyerContactsInputSchema,
  agentEvidenceRefSchema,
  buyerSearchStrategySchema,
  computeAgentCanonicalFingerprint,
  lieyingBuyerSearchResponseSchema,
  lieyingDiscoverBuyersInputSchema,
  agentSkillInputSchema,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
} from '@aivoya/contracts'

const TENANT = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const AS_OF = '2026-08-14T00:00:00.000Z'

function strategy(evidenceId = 'raw-discovery:placeholder') {
  return buyerSearchStrategySchema.parse({
    schemaVersion: 'buyer-search-strategy/v1',
    version: 'buyer-search-strategy/1.0.0',
    fingerprint: 'a'.repeat(64),
    tenantId: TENANT,
    productId: 'product-1',
    productProfileVersion: 'product-profile/1.0.0',
    productProfileFingerprint: 'b'.repeat(64),
    marketBriefVersion: 'market-brief/1.0.0',
    marketBriefFingerprint: 'c'.repeat(64),
    queryFamilies: [{ type: 'EXACT', terms: ['industrial pump'], geographyCodes: ['US'] }],
    inclusionRules: ['active importer'],
    exclusionRules: ['consumer only'],
    executionMode: 'EXECUTABLE',
    evidenceRequirements: { requiredTypes: ['TRADE_ACTIVITY'], minimumEvidenceRefs: 1, freshnessWindowDays: 180 },
    freshness: { capturedAt: AS_OF, maxAgeDays: 180 },
    assumptions: [],
    evidenceRefs: [evidenceId],
    budgets: { maxResults: 100, maxProviderCalls: 2, maxCredits: 100 },
    deduplicationKeys: ['DOMAIN', 'PROVIDER_ENTITY_ID'],
  })
}

async function discoverFixture(status: 'COMPLETED' | 'PARTIAL' | 'CHALLENGED' = 'COMPLETED') {
  const raw = createRawDiscoveryEvidence({
    tenantId: TENANT,
    providerId: 'trade-index',
    providerRecordId: 'buyer-1',
    payload: { companyName: 'Northstar Pumps', domain: 'northstar.example' },
    retrievedAt: AS_OF,
    evidence: {
      tenantId: TENANT,
      referenceKind: 'canonical',
      sourceType: 'public_business',
      sourceId: 'trade-index',
      claim: 'Northstar Pumps is an industrial importer.',
      capturedAt: AS_OF,
      confidence: 0.9,
    },
  })
  const rawReference = { tenantId: TENANT, rawEvidenceId: raw.id }
  const run = createDiscoveryRunDefinition({
    draft: {
      tenantId: TENANT,
      productQualificationProfileVersion: 'product-profile/1.0.0',
      productQualificationProfileFingerprint: 'b'.repeat(64),
      searchStrategyVersion: 'buyer-search-strategy/1.0.0',
      searchStrategyFingerprint: 'a'.repeat(64),
      startedAt: AS_OF,
      providerRequests: [{
        tenantId: TENANT,
        providerId: 'trade-index',
        providerRequestId: 'request-1',
        requestFingerprint: 'd'.repeat(64),
        requestedAt: AS_OF,
        rawEvidenceRefs: [rawReference],
      }],
      warnings: [],
    },
    evidence: [raw],
  })
  const candidate = createCanonicalCandidateCompany({
    discoveryRun: run,
    evidence: [raw],
    draft: {
      tenantId: TENANT,
      resolvedCompanyId: 'company-1',
      discoveryRunId: run.id,
      discoveredAt: AS_OF,
      providerIdentities: [{ tenantId: TENANT, providerId: 'trade-index', providerCompanyId: 'buyer-1', state: 'OBSERVED', confidence: 0.9, evidenceRefs: [rawReference], provenance: { evidenceRefs: [rawReference] } }],
      facts: [
        { key: 'companyName', state: 'OBSERVED', value: 'Northstar Pumps', evidenceRefs: [rawReference], explanation: 'Normalized public company name.' },
        { key: 'domain', state: 'OBSERVED', value: 'northstar.example', evidenceRefs: [rawReference], explanation: 'Normalized company domain.' },
        { key: 'isOperating', state: 'OBSERVED', value: true, evidenceRefs: [rawReference], explanation: 'Normalized operating status.' },
      ],
      conflicts: [],
      provenance: { tenantId: TENANT, discoveryRunId: run.id, evidenceRefs: [rawReference] },
      warnings: [],
    },
  })
  const evidenceRef = agentEvidenceRefSchema.parse({ id: raw.id, tenantId: TENANT, referenceKind: 'canonical_external', sourceType: 'public_business', sourceId: 'trade-index', claim: 'Northstar Pumps is an industrial importer.', capturedAt: AS_OF, confidence: 0.9, critical: false })
  const candidateResponse = {
    schemaVersion: 'lieying-buyer-search-response/v1' as const,
    responseFingerprint: '',
    responseId: 'response-1',
    tenantId: TENANT,
    adapter: { adapterId: 'trade-index-normalized/1', adapterVersion: '1.0.0' },
    request: { tenantId: TENANT, providerId: 'trade-index', providerRequestId: 'request-1', requestFingerprint: 'd'.repeat(64), requestedAt: AS_OF, idempotencyKey: 'discover-1' },
    strategyVersion: 'buyer-search-strategy/1.0.0',
    strategyFingerprint: 'a'.repeat(64),
    capturedAt: AS_OF,
    license: { state: 'ALLOWED' as const, policyVersion: 'license/1' },
    usage: { providerCalls: 1, resultCount: 1, credits: 1, state: status === 'CHALLENGED' ? 'CHALLENGED' as const : 'OK' as const },
    evidenceRefs: [evidenceRef],
    status,
    discoveryRunId: run.id,
    candidates: [candidate],
    candidateEvidenceRefs: [rawReference],
  }
  candidateResponse.responseFingerprint = computeAgentCanonicalFingerprint((() => { const { responseFingerprint: _ignored, ...rest } = candidateResponse; void _ignored; return rest })())
  return { raw, run, candidate, evidenceRef, response: lieyingBuyerSearchResponseSchema.parse(candidateResponse), strategy: strategy(raw.id) }
}

describe('Lieying discover/enrich portable module', () => {
  it('executes a normalized discover response through the requested Skill', async () => {
    const fixture = await discoverFixture()
    const strategyPayload = { strategy: fixture.strategy }
    const strategyIdentity = {
      artifactId: 'strategy-artifact-1', artifactType: 'buyer_search_strategy' as const, schemaVersion: 'buyer-search-strategy/v1' as const, version: fixture.strategy.version, fingerprint: fixture.strategy.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint(strategyPayload), tenantId: TENANT, entityId: fixture.strategy.productId,
    }
    const input = lieyingDiscoverBuyersInputSchema.parse({
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'discover-test', asOf: AS_OF },
      data: {
        strategyArtifact: strategyIdentity,
        responseFixtureIds: ['response-fixture-1'],
        expectedResponses: [{ fixtureId: 'response-fixture-1', adapterId: fixture.response.adapter.adapterId, adapterVersion: fixture.response.adapter.adapterVersion, policyVersion: fixture.response.license.policyVersion, providerId: fixture.response.request.providerId, providerRequestId: fixture.response.request.providerRequestId, requestFingerprint: fixture.response.request.requestFingerprint, requestedAt: fixture.response.request.requestedAt, idempotencyKey: fixture.response.request.idempotencyKey }],
        budget: { maxProviderCalls: 2, maxResults: 100, maxCredits: 100 },
      },
      evidenceRefs: [fixture.evidenceRef],
    })
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, {
      readArtifact: async () => ({ identity: strategyIdentity, canonicalJson: strategyPayload, evidenceIds: [fixture.raw.id] }),
      readEvidence: async () => fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => fixture.response as unknown as Record<string, unknown>,
    }, { agentId: 'lieying', skillId: 'lieying/discover-buyers' })
    expect(execution.result.status).toBe('completed')
    expect(execution.result.nextHandoffs).toEqual(['lieying/verify-company-identity'])
    expect(execution.artifacts).toHaveLength(1)
    expect(execution.domainMutations).toEqual([])
  })

  it('stops a normalized provider challenge without reading a second output path', async () => {
    const fixture = await discoverFixture('CHALLENGED')
    const strategyPayload = { strategy: fixture.strategy }
    const strategyIdentity = {
      artifactId: 'strategy-artifact-1', artifactType: 'buyer_search_strategy' as const, schemaVersion: 'buyer-search-strategy/v1' as const, version: fixture.strategy.version, fingerprint: fixture.strategy.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint(strategyPayload), tenantId: TENANT, entityId: fixture.strategy.productId,
    }
    const input = lieyingDiscoverBuyersInputSchema.parse({
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'discover-stop-test', asOf: AS_OF },
      data: {
        strategyArtifact: strategyIdentity,
        responseFixtureIds: ['response-fixture-1'],
        expectedResponses: [{ fixtureId: 'response-fixture-1', adapterId: fixture.response.adapter.adapterId, adapterVersion: fixture.response.adapter.adapterVersion, policyVersion: fixture.response.license.policyVersion, providerId: fixture.response.request.providerId, providerRequestId: fixture.response.request.providerRequestId, requestFingerprint: fixture.response.request.requestFingerprint, requestedAt: fixture.response.request.requestedAt, idempotencyKey: fixture.response.request.idempotencyKey }],
        budget: { maxProviderCalls: 2, maxResults: 100, maxCredits: 100 },
      },
      evidenceRefs: [fixture.evidenceRef],
    })
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, {
      readArtifact: async () => ({ identity: strategyIdentity, canonicalJson: strategyPayload, evidenceIds: [fixture.raw.id] }),
      readEvidence: async () => fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => fixture.response as unknown as Record<string, unknown>,
    }, { agentId: 'lieying', skillId: 'lieying/discover-buyers' })
    expect(execution.result.status).toBe('stopped')
    expect(execution.artifacts).toEqual([])
    expect(execution.evidenceProjections).toEqual([])
  })

  it('treats the requested invocation as authority and performs no reads on mismatch', async () => {
    const fixture = await discoverFixture()
    const strategyPayload = { strategy: fixture.strategy }
    const strategyIdentity = {
      artifactId: 'strategy-artifact-1', artifactType: 'buyer_search_strategy' as const, schemaVersion: 'buyer-search-strategy/v1' as const, version: fixture.strategy.version, fingerprint: fixture.strategy.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint(strategyPayload), tenantId: TENANT, entityId: fixture.strategy.productId,
    }
    const input = lieyingDiscoverBuyersInputSchema.parse({ context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'invocation-authority', asOf: AS_OF }, data: { strategyArtifact: strategyIdentity, responseFixtureIds: ['response-fixture-1'], expectedResponses: [{ fixtureId: 'response-fixture-1', adapterId: fixture.response.adapter.adapterId, adapterVersion: fixture.response.adapter.adapterVersion, policyVersion: fixture.response.license.policyVersion, providerId: fixture.response.request.providerId, providerRequestId: fixture.response.request.providerRequestId, requestFingerprint: fixture.response.request.requestFingerprint, requestedAt: fixture.response.request.requestedAt, idempotencyKey: fixture.response.request.idempotencyKey }], budget: { maxProviderCalls: 2, maxResults: 100, maxCredits: 100 } }, evidenceRefs: [fixture.evidenceRef] })
    let reads = 0
    const ports = { readArtifact: async () => { reads += 1; throw new Error('must not read') }, readEvidence: async () => { reads += 1; throw new Error('must not read') }, readSource: async () => new Uint8Array(), readProviderFixture: async () => { reads += 1; throw new Error('must not read') } }
    const module = createLieyingDiscoverEnrichPortableModule()
    const missing = await module.prepare(input.context, input, ports)
    expect(missing.result.status).toBe('failed')
    const wrongAgent = await module.prepare(input.context, input, ports, { agentId: 'zhiyin', skillId: 'lieying/discover-buyers' } as never)
    expect(wrongAgent.result.status).toBe('failed')
    expect(reads).toBe(0)
  })

  it('composes an accepted Verify artifact into Enrich and emits only the Zhiyin intent', async () => {
    const fixture = await discoverFixture()
    const candidateArtifactIdentity = {
      artifactId: 'candidate-company-artifact-1', artifactType: 'candidate_company' as const, schemaVersion: 'candidate-company/v1' as const, version: '1.0.0', fingerprint: fixture.candidate.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint({ candidate: fixture.candidate, evidence: [fixture.raw] }), tenantId: TENANT, entityId: fixture.candidate.id, rawEvidenceIds: [fixture.raw.id],
    }
    const verifyInput = {
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying' as const, agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'verify-compose', asOf: AS_OF },
      data: { candidateArtifact: candidateArtifactIdentity }, evidenceRefs: [fixture.evidenceRef],
    }
    const verifiedExecution = await createLieyingPortableModule().prepare(verifyInput.context, verifyInput, {
      readArtifact: async () => ({ identity: candidateArtifactIdentity, canonicalJson: { candidate: fixture.candidate, evidence: [fixture.raw] }, evidenceIds: [fixture.raw.id] }),
      readEvidence: async () => fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => ({}),
    })
    expect(verifiedExecution.result.status, JSON.stringify(verifiedExecution.result)).toBe('completed')
    const verified = verifiedExecution.artifacts[0]!
    const verifiedIdentity = { artifactId: verified.artifactId, artifactType: 'verified_company_identity' as const, schemaVersion: 'verified-company-identity/v1' as const, version: verified.version, fingerprint: verified.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint(verified.canonicalJson), tenantId: TENANT, entityId: verified.entityId, evidenceIds: [fixture.raw.id] }
    const response = {
      schemaVersion: 'lieying-contact-enrichment-response/v1' as const,
      responseFingerprint: '',
      responseId: 'contact-response-1', tenantId: TENANT,
      adapter: { adapterId: 'contact-index-normalized/1', adapterVersion: '1.0.0' },
      request: { tenantId: TENANT, providerId: 'contact-index', providerRequestId: 'contact-request-1', requestFingerprint: 'e'.repeat(64), requestedAt: AS_OF, idempotencyKey: 'enrich-1' },
      strategyVersion: fixture.strategy.version, strategyFingerprint: fixture.strategy.fingerprint,
      capturedAt: AS_OF, license: { state: 'ALLOWED' as const, policyVersion: 'license/1' }, usage: { providerCalls: 1, resultCount: 1, credits: 1, state: 'OK' as const }, evidenceRefs: [fixture.evidenceRef],
      status: 'COMPLETED' as const, verifiedCompanyId: verified.entityId, verifiedCompanyFingerprint: verified.fingerprint, companyDomain: 'northstar.example',
      contacts: [{ contactId: 'contact-1', providerContactId: 'provider-contact-1', displayName: 'Riley Chen', title: 'Procurement Director', role: 'purchasing' as const, employerState: 'CURRENT' as const, employerCompanyId: verified.entityId, employerDomain: 'northstar.example', channels: [{ type: 'email' as const, addressFingerprint: 'f'.repeat(64), state: 'CURRENT' as const, verified: true, evidenceIds: [fixture.raw.id] }], evidenceIds: [fixture.raw.id], warnings: [] }],
    }
    response.responseFingerprint = computeAgentCanonicalFingerprint((() => { const { responseFingerprint: _ignored, ...rest } = response; void _ignored; return rest })())
    const parsedResponse = lieyingContactEnrichmentResponseSchema.parse(response)
    const enrichInput = lieyingEnrichBuyerContactsInputSchema.parse({
      context: verifyInput.context,
      data: {
        verifiedCompanyArtifact: verifiedIdentity,
        candidateArtifact: candidateArtifactIdentity,
        responseFixtureIds: ['contact-response-1'],
        expectedResponse: {
          fixtureId: 'contact-response-1', adapterId: parsedResponse.adapter.adapterId, adapterVersion: parsedResponse.adapter.adapterVersion, policyVersion: parsedResponse.license.policyVersion, providerId: parsedResponse.request.providerId, providerRequestId: parsedResponse.request.providerRequestId, requestFingerprint: parsedResponse.request.requestFingerprint, requestedAt: parsedResponse.request.requestedAt, idempotencyKey: parsedResponse.request.idempotencyKey, strategyVersion: parsedResponse.strategyVersion, strategyFingerprint: parsedResponse.strategyFingerprint,
        },
      },
      evidenceRefs: [fixture.evidenceRef],
    })
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(enrichInput.context, enrichInput, {
      readArtifact: async (identity: { artifactType: string }) => identity.artifactType === 'candidate_company'
        ? { identity: candidateArtifactIdentity, canonicalJson: { candidate: fixture.candidate, evidence: [fixture.raw] }, evidenceIds: [fixture.raw.id] }
        : { identity: verifiedIdentity, canonicalJson: verified.canonicalJson, evidenceIds: [fixture.raw.id] },
      readEvidence: async () => fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => parsedResponse as unknown as Record<string, unknown>,
    }, { agentId: 'lieying', skillId: 'lieying/enrich-buyer-contacts' })
    expect(execution.result.status).toBe('completed')
    expect(execution.result.nextHandoffs).toEqual(['zhiyin/score-buyer-opportunity'])
    expect(execution.artifacts).toHaveLength(1)
  })

  it.each([
    ['discover-completed', 'completed'],
    ['discover-needs-review', 'needs_review'],
    ['discover-stopped', 'stopped'],
    ['discover-failed', 'failed'],
    ['enrich-completed', 'completed'],
    ['enrich-needs-review', 'needs_review'],
    ['enrich-stopped', 'stopped'],
    ['enrich-failed', 'failed'],
  ] as const)('%s runs through FileCaseReader + PortableAgentRunner as %s', async (caseName, expectedStatus) => {
    const fixtureRoot = fileURLToPath(new URL(`../test/fixtures/lieying-portable/${caseName}`, import.meta.url))
    const outputParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-file-'))
    const outputRoot = join(outputParent, 'output')
    try {
      const snapshot = await FileCaseReader.open(fixtureRoot)
      const run = await PortableAgentRunner.run({ caseRoot: fixtureRoot, outputRoot, moduleRegistry: new PortableAgentModuleRegistry([createLieyingDiscoverEnrichPortableModule()]) })
      expect(run.status).toBe(expectedStatus)
      const result = JSON.parse(await readFile(join(outputRoot, run.outputPaths.result), 'utf8')) as Record<string, unknown>
      expect(result.status).toBe(expectedStatus)
      if (expectedStatus === 'completed') {
        expect(run.outputPaths.artifacts).toHaveLength(1)
        expect(run.outputPaths.domain).toHaveLength(0)
        expect(run.outputPaths.evidence).toHaveLength(1)
        expect((result.nextHandoffs as string[]).length).toBe(1)
      } else if (expectedStatus === 'needs_review') {
        expect(run.outputPaths.artifacts).toHaveLength(0)
        expect(run.outputPaths.domain).toHaveLength(0)
        expect(run.outputPaths.evidence).toHaveLength(1)
        expect(result.nextHandoffs).toEqual([])
      } else {
        expect(run.outputPaths.artifacts).toHaveLength(0)
        expect(run.outputPaths.domain).toHaveLength(0)
        expect(run.outputPaths.evidence).toHaveLength(0)
        expect(result.nextHandoffs).toEqual([])
      }
      expect(snapshot.manifest.agentId).toBe('lieying')
    } finally {
      await rm(outputParent, { recursive: true, force: true })
    }
  })

  it.each(['discover-completed', 'enrich-completed'] as const)('%s replays exactly without rewriting run history', async (caseName) => {
    const fixtureRoot = fileURLToPath(new URL(`../test/fixtures/lieying-portable/${caseName}`, import.meta.url))
    const outputParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-replay-'))
    const outputRoot = join(outputParent, 'output')
    try {
      const request = { caseRoot: fixtureRoot, outputRoot, moduleRegistry: new PortableAgentModuleRegistry([createLieyingDiscoverEnrichPortableModule()]) }
      const first = await PortableAgentRunner.run(request)
      const runPath = join(outputRoot, 'run.json')
      const before = await readFile(runPath)
      const second = await PortableAgentRunner.run(request)
      expect(second).toEqual({ ...first, replayed: true })
      expect(await readFile(runPath)).toEqual(before)
    } finally {
      await rm(outputParent, { recursive: true, force: true })
    }
  })

  it.each([
    ['discover-completed', 'asOf', (input: Record<string, unknown>) => {
      const context = input.context as Record<string, unknown>
      context.asOf = '2026-08-13T00:00:00.000Z'
    }],
    ['discover-completed', 'evidence', (input: Record<string, unknown>) => {
      const refs = input.evidenceRefs as Array<Record<string, unknown>>
      refs[0] = { ...refs[0], confidence: 0.3 }
    }],
    ['discover-completed', 'strategy identity', (input: Record<string, unknown>) => {
      const data = input.data as Record<string, unknown>
      const strategyArtifact = data.strategyArtifact as Record<string, unknown>
      strategyArtifact.fingerprint = 'b'.repeat(64)
    }],
    ['enrich-completed', 'asOf', (input: Record<string, unknown>) => {
      const context = input.context as Record<string, unknown>
      context.asOf = '2026-08-13T00:00:00.000Z'
    }],
    ['enrich-completed', 'evidence', (input: Record<string, unknown>) => {
      const refs = input.evidenceRefs as Array<Record<string, unknown>>
      refs[0] = { ...refs[0], confidence: 0.3 }
    }],
    ['enrich-completed', 'verified identity', (input: Record<string, unknown>) => {
      const data = input.data as Record<string, unknown>
      const verifiedArtifact = data.verifiedCompanyArtifact as Record<string, unknown>
      verifiedArtifact.fingerprint = 'b'.repeat(64)
    }],
  ] as const)('%s rejects changed %s with a stable output conflict', async (caseName, _label, mutate) => {
    const sourceRoot = fileURLToPath(new URL(`../test/fixtures/lieying-portable/${caseName}`, import.meta.url))
    const caseParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-conflict-case-'))
    const caseRoot = join(caseParent, caseName)
    const outputParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-conflict-output-'))
    const outputRoot = join(outputParent, 'output')
    try {
      await cp(sourceRoot, caseRoot, { recursive: true })
      const inputPath = join(caseRoot, 'input.json')
      const casePath = join(caseRoot, 'case.json')
      const registry = new PortableAgentModuleRegistry([createLieyingDiscoverEnrichPortableModule()])
      const first = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })
      expect(first.replayed).toBe(false)
      const runPath = join(outputRoot, 'run.json')
      const before = await readFile(runPath)

      const input = JSON.parse(await readFile(inputPath, 'utf8')) as Record<string, unknown>
      mutate(input)
      const parsedInput = agentSkillInputSchema.parse(input)
      const manifest = JSON.parse(await readFile(casePath, 'utf8')) as Record<string, unknown>
      manifest.context = parsedInput.context
      const inputPointer = manifest.input as Record<string, unknown>
      inputPointer.fingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(parsedInput))
      await writeFile(inputPath, `${JSON.stringify(input, null, 2)}\n`, 'utf8')
      await writeFile(casePath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

      await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry }))
        .rejects.toThrow(/conflict|existing|input/i)
      expect(await readFile(runPath)).toEqual(before)
    } finally {
      await rm(caseParent, { recursive: true, force: true })
      await rm(outputParent, { recursive: true, force: true })
    }
  })

  it('rejects changed normalized response lineage with a stable output conflict', async () => {
    const sourceRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/discover-completed', import.meta.url))
    const caseParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-response-case-'))
    const caseRoot = join(caseParent, 'discover-completed')
    const outputParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-response-output-'))
    const outputRoot = join(outputParent, 'output')
    try {
      await cp(sourceRoot, caseRoot, { recursive: true })
      const registry = new PortableAgentModuleRegistry([createLieyingDiscoverEnrichPortableModule()])
      const first = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })
      expect(first.replayed).toBe(false)
      const runPath = join(outputRoot, 'run.json')
      const before = await readFile(runPath)

      const fixturePath = join(caseRoot, 'provider-fixtures/response-fixture-1.json')
      const fixture = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>
      const canonical = fixture.canonicalJson as Record<string, unknown>
      canonical.strategyFingerprint = 'c'.repeat(64)
      fixture.fingerprint = computeAgentCanonicalFingerprint(canonical)
      await writeFile(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`, 'utf8')
      const casePath = join(caseRoot, 'case.json')
      const manifest = JSON.parse(await readFile(casePath, 'utf8')) as Record<string, unknown>
      const providerFixtures = manifest.providerFixtures as Array<Record<string, unknown>>
      providerFixtures[0]!.fingerprint = fixture.fingerprint
      await writeFile(casePath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

      await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry }))
        .rejects.toThrow(/conflict|existing|input/i)
      expect(await readFile(runPath)).toEqual(before)
    } finally {
      await rm(caseParent, { recursive: true, force: true })
      await rm(outputParent, { recursive: true, force: true })
    }
  })

  it.each([
    ['identity', (artifact: Record<string, unknown>) => { artifact.fingerprint = 'f'.repeat(64) }],
    ['native content', (artifact: Record<string, unknown>) => {
      const canonical = artifact.canonicalJson as Record<string, unknown>
      canonical.warnings = [...(canonical.warnings as unknown[] ?? []), 'tampered-native-content']
    }],
    ['wrapper evidence', (artifact: Record<string, unknown>) => { artifact.evidenceIds = [] }],
  ] as const)('rejects completed discover output tampering: %s', async (_label, mutate) => {
    const fixtureRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/discover-completed', import.meta.url))
    const outputParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-output-tamper-'))
    const outputRoot = join(outputParent, 'output')
    try {
      const registry = new PortableAgentModuleRegistry([createLieyingDiscoverEnrichPortableModule()])
      const first = await PortableAgentRunner.run({ caseRoot: fixtureRoot, outputRoot, moduleRegistry: registry })
      const artifactPath = join(outputRoot, first.outputPaths.artifacts[0]!)
      const artifact = JSON.parse(await readFile(artifactPath, 'utf8')) as Record<string, unknown>
      mutate(artifact)
      await writeFile(artifactPath, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8')
      await expect(PortableAgentRunner.run({ caseRoot: fixtureRoot, outputRoot, moduleRegistry: registry }))
        .rejects.toThrow(/conflict|changed|content|existing/i)
    } finally {
      await rm(outputParent, { recursive: true, force: true })
    }
  })

  it('rejects tampered returned full EvidenceRef projections on replay', async () => {
    const fixtureRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/discover-completed', import.meta.url))
    const outputParent = await mkdtemp(join(tmpdir(), 'lieying-discover-enrich-evidence-tamper-'))
    const outputRoot = join(outputParent, 'output')
    try {
      const registry = new PortableAgentModuleRegistry([createLieyingDiscoverEnrichPortableModule()])
      const first = await PortableAgentRunner.run({ caseRoot: fixtureRoot, outputRoot, moduleRegistry: registry })
      const evidencePath = join(outputRoot, first.outputPaths.evidence[0]!)
      const evidence = JSON.parse(await readFile(evidencePath, 'utf8')) as Record<string, unknown>
      evidence.claim = 'tampered full EvidenceRef claim'
      await writeFile(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8')
      await expect(PortableAgentRunner.run({ caseRoot: fixtureRoot, outputRoot, moduleRegistry: registry }))
        .rejects.toThrow(/conflict|changed|existing/i)
    } finally {
      await rm(outputParent, { recursive: true, force: true })
    }
  })
})

describe('Lieying discover/enrich D-027 corrections', () => {
  function discoverPorts(fixture: Awaited<ReturnType<typeof discoverFixture>>, strategyIdentity: Record<string, unknown>, strategyPayload: unknown) {
    return {
      readArtifact: async () => ({ identity: strategyIdentity, canonicalJson: strategyPayload, evidenceIds: [(strategyPayload as { strategy: { evidenceRefs: string[] } }).strategy.evidenceRefs[0]!] }),
      readEvidence: async () => fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => fixture.response as unknown as Record<string, unknown>,
    }
  }

  function discoverInput(fixture: Awaited<ReturnType<typeof discoverFixture>>, strategyIdentity: Record<string, unknown>, expectedOverrides: Record<string, unknown> = {}) {
    return lieyingDiscoverBuyersInputSchema.parse({
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'discover-d027', asOf: AS_OF },
      data: {
        strategyArtifact: strategyIdentity,
        responseFixtureIds: ['response-fixture-1'],
        expectedResponses: [{
          fixtureId: 'response-fixture-1',
          adapterId: fixture.response.adapter.adapterId,
          adapterVersion: fixture.response.adapter.adapterVersion,
          policyVersion: fixture.response.license.policyVersion,
          providerId: fixture.response.request.providerId,
          providerRequestId: fixture.response.request.providerRequestId,
          requestFingerprint: fixture.response.request.requestFingerprint,
          requestedAt: fixture.response.request.requestedAt,
          idempotencyKey: fixture.response.request.idempotencyKey,
          ...expectedOverrides,
        }],
        budget: { maxProviderCalls: 2, maxResults: 100, maxCredits: 100 },
      },
      evidenceRefs: [fixture.evidenceRef],
    })
  }

  function strategyIdentityFor(strategyPayload: unknown, strategyValue: ReturnType<typeof strategy>, entityId = strategyValue.productId) {
    return {
      artifactId: 'strategy-artifact-1', artifactType: 'buyer_search_strategy' as const, schemaVersion: 'buyer-search-strategy/v1' as const, version: strategyValue.version, fingerprint: strategyValue.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint(strategyPayload), tenantId: TENANT, entityId,
    }
  }

  it('rejects a re-signed discover request for the same strategy', async () => {
    const fixture = await discoverFixture()
    const strategyPayload = { strategy: fixture.strategy }
    const strategyIdentity = strategyIdentityFor(strategyPayload, fixture.strategy)
    const input = discoverInput(fixture, strategyIdentity, { requestFingerprint: '9'.repeat(64), requestedAt: '2026-08-13T01:00:00.000Z' })
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, discoverPorts(fixture, strategyIdentity, strategyPayload), { agentId: 'lieying', skillId: 'lieying/discover-buyers' })
    expect(execution.result.status).toBe('failed')
    expect((execution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH')
    expect(execution.artifacts).toEqual([])
  })

  it('rejects a strategy identity whose entity differs from the strategy product', async () => {
    const fixture = await discoverFixture()
    const strategyPayload = { strategy: fixture.strategy }
    const strategyIdentity = strategyIdentityFor(strategyPayload, fixture.strategy, 'product-2')
    const input = discoverInput(fixture, strategyIdentity)
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, discoverPorts(fixture, strategyIdentity, strategyPayload), { agentId: 'lieying', skillId: 'lieying/discover-buyers' })
    expect(execution.result.status).toBe('failed')
    expect((execution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_STRATEGY_PRODUCT_MISMATCH')
  })

  it('requires the strategy wrapper evidence to be declared and byte-equal readable', async () => {
    const fixture = await discoverFixture()
    const undeclared = 'raw-discovery:undeclared-strategy-evidence'
    const strategyValue = strategy(undeclared)
    const strategyPayload = { strategy: strategyValue }
    const strategyIdentity = strategyIdentityFor(strategyPayload, strategyValue)
    const input = discoverInput(fixture, strategyIdentity)
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, discoverPorts(fixture, strategyIdentity, strategyPayload), { agentId: 'lieying', skillId: 'lieying/discover-buyers' })
    expect(execution.result.status).toBe('failed')
    expect((execution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_EVIDENCE_CLOSURE')
  })

  async function enrichWorld() {
    const fixture = await discoverFixture()
    const candidateArtifactIdentity = {
      artifactId: 'candidate-company-artifact-1', artifactType: 'candidate_company' as const, schemaVersion: 'candidate-company/v1' as const, version: '1.0.0', fingerprint: fixture.candidate.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint({ candidate: fixture.candidate, evidence: [fixture.raw] }), tenantId: TENANT, entityId: fixture.candidate.id, rawEvidenceIds: [fixture.raw.id],
    }
    const verifyInput = {
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying' as const, agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'verify-d027', asOf: AS_OF },
      data: { candidateArtifact: candidateArtifactIdentity }, evidenceRefs: [fixture.evidenceRef],
    }
    const verifiedExecution = await createLieyingPortableModule().prepare(verifyInput.context, verifyInput, {
      readArtifact: async () => ({ identity: candidateArtifactIdentity, canonicalJson: { candidate: fixture.candidate, evidence: [fixture.raw] }, evidenceIds: [fixture.raw.id] }),
      readEvidence: async () => fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => ({}),
    })
    expect(verifiedExecution.result.status).toBe('completed')
    const verified = verifiedExecution.artifacts[0]!
    const verifiedIdentity = { artifactId: verified.artifactId, artifactType: 'verified_company_identity' as const, schemaVersion: 'verified-company-identity/v1' as const, version: verified.version, fingerprint: verified.fingerprint, contentFingerprint: computeAgentCanonicalFingerprint(verified.canonicalJson), tenantId: TENANT, entityId: verified.entityId, evidenceIds: [fixture.raw.id] }
    const response = {
      schemaVersion: 'lieying-contact-enrichment-response/v1' as const,
      responseFingerprint: '',
      responseId: 'contact-response-1', tenantId: TENANT,
      adapter: { adapterId: 'contact-index-normalized/1', adapterVersion: '1.0.0' },
      request: { tenantId: TENANT, providerId: 'contact-index', providerRequestId: 'contact-request-1', requestFingerprint: 'e'.repeat(64), requestedAt: AS_OF, idempotencyKey: 'enrich-1' },
      strategyVersion: fixture.strategy.version, strategyFingerprint: fixture.strategy.fingerprint,
      capturedAt: AS_OF, license: { state: 'ALLOWED' as const, policyVersion: 'license/1' }, usage: { providerCalls: 1, resultCount: 1, credits: 1, state: 'OK' as const }, evidenceRefs: [fixture.evidenceRef],
      status: 'COMPLETED' as const, verifiedCompanyId: verified.entityId, verifiedCompanyFingerprint: verified.fingerprint, companyDomain: 'northstar.example',
      contacts: [{ contactId: 'contact-1', providerContactId: 'provider-contact-1', displayName: 'Riley Chen', title: 'Procurement Director', role: 'purchasing' as const, employerState: 'CURRENT' as const, employerCompanyId: verified.entityId, employerDomain: 'northstar.example', channels: [{ type: 'email' as const, addressFingerprint: 'f'.repeat(64), state: 'CURRENT' as const, verified: true, evidenceIds: [fixture.raw.id] }], evidenceIds: [fixture.raw.id], warnings: [] }],
    }
    response.responseFingerprint = computeAgentCanonicalFingerprint((() => { const { responseFingerprint: _ignored, ...rest } = response; void _ignored; return rest })())
    return { fixture, candidateArtifactIdentity, verified, verifiedIdentity, response: lieyingContactEnrichmentResponseSchema.parse(response) }
  }

  function enrichPorts(world: Awaited<ReturnType<typeof enrichWorld>>, responseOverride?: Record<string, unknown>) {
    return {
      readArtifact: async (identity: { artifactType: string }) => identity.artifactType === 'candidate_company'
        ? { identity: world.candidateArtifactIdentity, canonicalJson: { candidate: world.fixture.candidate, evidence: [world.fixture.raw] }, evidenceIds: [world.fixture.raw.id] }
        : { identity: world.verifiedIdentity, canonicalJson: world.verified.canonicalJson, evidenceIds: [world.fixture.raw.id] },
      readEvidence: async () => world.fixture.evidenceRef,
      readSource: async () => new Uint8Array(),
      readProviderFixture: async () => (responseOverride ?? world.response) as unknown as Record<string, unknown>,
    }
  }

  function enrichInputFor(world: Awaited<ReturnType<typeof enrichWorld>>, expectedOverrides: Record<string, unknown> = {}, dataOverrides: Record<string, unknown> = {}) {
    return lieyingEnrichBuyerContactsInputSchema.parse({
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'enrich-d027', asOf: AS_OF },
      data: {
        verifiedCompanyArtifact: world.verifiedIdentity,
        candidateArtifact: world.candidateArtifactIdentity,
        responseFixtureIds: ['contact-response-1'],
        expectedResponse: {
          fixtureId: 'contact-response-1',
          adapterId: world.response.adapter.adapterId,
          adapterVersion: world.response.adapter.adapterVersion,
          policyVersion: world.response.license.policyVersion,
          providerId: world.response.request.providerId,
          providerRequestId: world.response.request.providerRequestId,
          requestFingerprint: world.response.request.requestFingerprint,
          requestedAt: world.response.request.requestedAt,
          idempotencyKey: world.response.request.idempotencyKey,
          strategyVersion: world.response.strategyVersion,
          strategyFingerprint: world.response.strategyFingerprint,
          ...expectedOverrides,
        },
        ...dataOverrides,
      },
      evidenceRefs: [world.fixture.evidenceRef],
    })
  }

  it('derives company domain and provider identity set from the trusted Verify/candidate lineage', async () => {
    const world = await enrichWorld()
    const input = enrichInputFor(world)
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, enrichPorts(world), { agentId: 'lieying', skillId: 'lieying/enrich-buyer-contacts' })
    expect(execution.result.status, JSON.stringify(execution.result)).toBe('completed')
    const artifact = execution.artifacts[0]!.canonicalJson as { companyDomain?: string; providerIdentityKeys?: string[]; suppression?: { state: string } }
    expect(artifact.companyDomain, 'domain must come from the candidate lineage, not caller self-report').toBe('northstar.example')
    expect(artifact.providerIdentityKeys).toEqual(['trade-index:buyer-1'])
    expect(artifact.suppression).toMatchObject({ state: 'UNKNOWN' })
  })

  it('rejects a normalized contact response whose domain differs from the trusted lineage', async () => {
    const world = await enrichWorld()
    const input = enrichInputFor(world)
    const tampered = { ...world.response, companyDomain: 'caller-self-report.example' } as unknown as Record<string, unknown>
    tampered.responseFingerprint = computeAgentCanonicalFingerprint((() => { const { responseFingerprint: _ignored, ...rest } = tampered; void _ignored; return rest })())
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(input.context, input, enrichPorts(world, tampered), { agentId: 'lieying', skillId: 'lieying/enrich-buyer-contacts' })
    expect(execution.result.status).toBe('failed')
    expect((execution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_RESPONSE_COMPANY_BINDING_MISMATCH')
  })

  it('rejects a re-signed enrich request or strategy fingerprint for the same company', async () => {
    const world = await enrichWorld()
    const resigned = enrichInputFor(world, { requestFingerprint: '9'.repeat(64) })
    const resignedExecution = await createLieyingDiscoverEnrichPortableModule().prepare(resigned.context, resigned, enrichPorts(world), { agentId: 'lieying', skillId: 'lieying/enrich-buyer-contacts' })
    expect(resignedExecution.result.status).toBe('failed')
    expect((resignedExecution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH')
    const restrategized = enrichInputFor(world, { strategyFingerprint: '9'.repeat(64) })
    const restrategizedExecution = await createLieyingDiscoverEnrichPortableModule().prepare(restrategized.context, restrategized, enrichPorts(world), { agentId: 'lieying', skillId: 'lieying/enrich-buyer-contacts' })
    expect(restrategizedExecution.result.status).toBe('failed')
    expect((restrategizedExecution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_RESPONSE_REQUEST_BINDING_MISMATCH')
  })

  it('rejects a caller self-reported company_domain field outright', async () => {
    const world = await enrichWorld()
    const raw = {
      context: { tenantId: TENANT, actorId: ACTOR, agentId: 'lieying', agentRunId: '33333333-3333-4333-8333-333333333333', skillRunId: '44444444-4444-4444-8444-444444444444', productProfileVersion: 'product-profile/1.0.0', productProfileFingerprint: 'b'.repeat(64), idempotencyKey: 'enrich-d027-self-report', asOf: AS_OF },
      data: {
        verifiedCompanyArtifact: world.verifiedIdentity,
        candidateArtifact: world.candidateArtifactIdentity,
        companyDomain: 'northstar.example',
        responseFixtureIds: ['contact-response-1'],
        expectedResponse: {
          fixtureId: 'contact-response-1',
          adapterId: world.response.adapter.adapterId,
          adapterVersion: world.response.adapter.adapterVersion,
          policyVersion: world.response.license.policyVersion,
          providerId: world.response.request.providerId,
          providerRequestId: world.response.request.providerRequestId,
          requestFingerprint: world.response.request.requestFingerprint,
          requestedAt: world.response.request.requestedAt,
          idempotencyKey: world.response.request.idempotencyKey,
          strategyVersion: world.response.strategyVersion,
          strategyFingerprint: world.response.strategyFingerprint,
        },
      },
      evidenceRefs: [world.fixture.evidenceRef],
    }
    const execution = await createLieyingDiscoverEnrichPortableModule().prepare(raw.context as never, raw as never, enrichPorts(world), { agentId: 'lieying', skillId: 'lieying/enrich-buyer-contacts' })
    expect(execution.result.status).toBe('failed')
    expect((execution.result.data as { reasonCode: string }).reasonCode).toBe('LIEYING_INPUT_INVALID')
  })
})
