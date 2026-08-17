import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import {
  lieyingDiscoverBuyersInputSchema,
  lieyingDiscoverBuyersResultSchema,
  computeAgentCanonicalFingerprint,
} from '@aivoya/contracts'
import { FileCaseReader, type PortableReadPorts } from '@aivoya/agent-portable-runtime'

import { createLieyingPortableModule } from './lieying-portable-module.js'

const CASE_ROOT = fileURLToPath(new URL('../test/fixtures/lieying-portable/discover-buyers', import.meta.url))

async function openCompletedCase() {
  return FileCaseReader.open(join(CASE_ROOT, 'discover-completed'))
}

/** Ports that serve only provider responses, so a variation costs one object instead of one case. */
function providerOnlyPorts(fixtures: Record<string, Record<string, unknown>>): PortableReadPorts {
  return {
    readArtifact: async () => { throw new Error('this Skill reads no artifacts') },
    readEvidence: async () => { throw new Error('this Skill reads no evidence') },
    readSource: async () => { throw new Error('this Skill reads no sources') },
    readProviderFixture: async (fixtureId: string) => {
      const fixture = fixtures[fixtureId]
      if (!fixture) throw new Error(`no such provider response: ${fixtureId}`)
      return fixture
    },
  }
}

describe('Lieying discover-buyers through the Agent module', () => {
  it('derives candidates from the provider responses named by the request', async () => {
    const snapshot = await openCompletedCase()
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const result = lieyingDiscoverBuyersResultSchema.parse(prepared.result)

    expect(result.status).toBe('completed')
    if (!('candidates' in result.data)) expect.unreachable('expected a discovery outcome')
    // Two providers, three usable rows, one of them a forwarder that the exclusions drop.
    expect(result.data.candidates).toHaveLength(3)
    expect(result.data.excluded.map((entry) => entry.reasonCode)).toEqual(['LIKELY_INTERMEDIARY'])
    expect(prepared.artifacts).toHaveLength(1)
    expect(prepared.result.nextHandoffs).toEqual(['lieying/verify-company-identity'])
  })

  it('links the same company across two providers without merging it', async () => {
    const snapshot = await openCompletedCase()
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const result = lieyingDiscoverBuyersResultSchema.parse(prepared.result)
    if (!('duplicateGroups' in result.data)) expect.unreachable('expected a discovery outcome')

    // One business appears in both the customs records and the business directory. Both records
    // survive. The customs record carries only a name and a country, and a cross-family review
    // showed that two firms can share both — so the link is reported as possible rather than
    // asserted as sameness, which the directory record's website would have been needed for.
    expect(result.data.duplicateGroups).toEqual([])
    expect(result.data.possibleDuplicateGroups).toHaveLength(1)
    expect(result.data.possibleDuplicateGroups[0]!.candidateIds).toHaveLength(2)
    expect(result.data).toHaveProperty('manualReviewSignals')
    expect((result.data as unknown as { manualReviewSignals: unknown[] }).manualReviewSignals).toHaveLength(1)
    expect(result.data.candidates).toHaveLength(3)
  })

  it('projects evidence it created rather than evidence it was given', async () => {
    const snapshot = await openCompletedCase()
    expect(snapshot.input.evidenceRefs).toHaveLength(0)
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    expect(prepared.evidenceProjections.length).toBeGreaterThan(0)
    expect(prepared.evidenceProjections.every((ref) => ref.tenantId === snapshot.manifest.context.tenantId)).toBe(true)
  })

  it('refuses a request that arrives carrying evidence', () => {
    // Discovery makes its own evidence out of what providers returned. Evidence handed in ahead of
    // the search would be evidence the Skill is asked to vouch for without having retrieved it.
    const withEvidence = {
      context: { agentId: 'lieying' },
      data: {},
      evidenceRefs: [{ id: 'planted' }],
    }
    expect(lieyingDiscoverBuyersInputSchema.safeParse(withEvidence).success).toBe(false)
  })

  it('has nowhere in the request to put a finished candidate list', async () => {
    const snapshot = await openCompletedCase()
    expect(Object.keys(snapshot.input.data).sort()).toEqual([
      'binding', 'budget', 'exclusions', 'providerResponses', 'queryFamilies',
    ])
    const withCandidates = structuredClone(snapshot.input) as unknown as { data: Record<string, unknown> }
    withCandidates.data.candidates = [{ id: 'planted-company' }]
    expect(lieyingDiscoverBuyersInputSchema.safeParse(withCandidates).success).toBe(false)
  })

  it('fails when a named provider response cannot be read', async () => {
    // The deletion test. If it still succeeded, the answer was never coming from the provider.
    const snapshot = await openCompletedCase()
    const module = createLieyingPortableModule()
    const prepared = await module.prepare(snapshot.manifest.context, snapshot.input, providerOnlyPorts({}))
    expect(prepared.result.status).toBe('failed')
    expect(prepared.result.error?.code).toBe('LIEYING_PROVIDER_RESPONSE_UNAVAILABLE')
    expect(prepared.artifacts).toHaveLength(0)
    expect(prepared.evidenceProjections).toHaveLength(0)
  })

  it('moves its output when a single provider row changes', async () => {
    // The sensitivity test. A fingerprint that does not move is fingerprinting the request, not the
    // findings.
    const snapshot = await openCompletedCase()
    const module = createLieyingPortableModule()
    const original = {
      'provider-trade-records': { data: [{ id: 'iy-1001', company_name: 'Acme HVAC Supply', country: 'United States', total_shipments: 38 }] },
      'provider-public-business': { data: [{ place_id: 'ChIJ-acme', name: 'Acme HVAC Supply', site: 'https://www.acme.example/', country: 'United States', business_status: 'OPERATIONAL' }] },
    }
    const changed = structuredClone(original)
    changed['provider-trade-records'].data[0]!.company_name = 'Superior Air Systems'

    const before = await module.prepare(snapshot.manifest.context, snapshot.input, providerOnlyPorts(original))
    const after = await module.prepare(snapshot.manifest.context, snapshot.input, providerOnlyPorts(changed))

    expect(before.artifacts[0]!.fingerprint).not.toBe(after.artifacts[0]!.fingerprint)
  })

  it('binds the stored artifact to its own content', async () => {
    const snapshot = await openCompletedCase()
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const artifact = prepared.artifacts[0]!
    const content = { ...artifact.canonicalJson } as Record<string, unknown>
    for (const identityField of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
      delete content[identityField]
    }
    expect(computeAgentCanonicalFingerprint(content)).toBe(artifact.fingerprint)
    expect(artifact.canonicalJson.tenantId).toBe(snapshot.manifest.context.tenantId)
  })

  it('produces the same output when the same case is run twice', async () => {
    const snapshot = await openCompletedCase()
    const module = createLieyingPortableModule()
    const first = await module.prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const second = await module.prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    expect(second).toEqual(first)
  })

  it('still routes the verification Skill after discovery joined the module', async () => {
    const module = createLieyingPortableModule()
    expect(module.skillIds).toContain('lieying/verify-company-identity')
    expect(module.skillIds).toContain('lieying/discover-buyers')
    const verifyRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/verify-company-identity/verify-completed', import.meta.url))
    const snapshot = await FileCaseReader.open(verifyRoot)
    const prepared = await module.prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    expect(prepared.result.skillId).toBe('lieying/verify-company-identity')
  })
})
