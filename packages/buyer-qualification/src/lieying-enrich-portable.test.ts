import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  computeAgentCanonicalFingerprint,
  fromLieyingEnrichBuyerContactsInputManifest,
  fromLieyingEnrichBuyerContactsResultManifest,
  lieyingEnrichBuyerContactsInputSchema,
  lieyingEnrichBuyerContactsResultSchema,
  toLieyingEnrichBuyerContactsInputManifest,
  toLieyingEnrichBuyerContactsResultManifest,
} from '@aivoya/contracts'
import {
  FileCaseReader,
  PortableAgentModuleRegistry,
  runPortableAgentCli,
  type PortableReadPorts,
} from '@aivoya/agent-portable-runtime'

import { createLieyingPortableModule } from './lieying-portable-module.js'

const CASE_ROOT = fileURLToPath(new URL('../test/fixtures/lieying-portable/enrich-buyer-contacts', import.meta.url))

async function openCase(name: string) {
  return FileCaseReader.open(join(CASE_ROOT, name))
}

describe('Lieying enrich-buyer-contacts through the Agent module', () => {
  it('asserts only the contact with a personal company-domain email', async () => {
    const snapshot = await openCase('enrich-completed')
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const result = lieyingEnrichBuyerContactsResultSchema.parse(prepared.result)

    expect(result.status).toBe('completed')
    if (!('contacts' in result.data)) expect.unreachable('expected an enrichment outcome')
    expect(result.data.contacts).toHaveLength(1)
    expect(result.data.contacts[0]).toMatchObject({
      fullName: 'Dana Buyer',
      identityState: 'ASSERTED',
      identityBasis: ['company_domain_email'],
      roleRelevance: 'HIGH',
    })
    expect(result.data.contacts[0]!.channels[0]).toMatchObject({
      kind: 'email',
      value: 'dana.buyer@acme-hvac.example',
      verification: 'STRUCTURAL_DOMAIN_MATCH',
    })
    // The provider claim with no structural evidence is reported as possible, with empty channels:
    // a channel on an unasserted person would be used as if the person were known.
    expect(result.data.possibleContacts).toHaveLength(1)
    expect(result.data.possibleContacts[0]).toMatchObject({
      fullName: 'Lee Sourcing',
      identityState: 'POSSIBLE',
      identityBasis: ['provider_claim_only'],
      channels: [],
    })
    expect(prepared.artifacts).toHaveLength(1)
    expect(prepared.artifacts[0]!.artifactType).toBe('enriched_contact_set')
    expect(prepared.artifacts[0]!.schemaVersion).toBe('enriched-contact-set/v1')
    expect(result.nextHandoffs).toEqual(['zhiyin/score-buyer-opportunity'])
  })

  it('does not merge the other Dana Buyer who belongs to a different company', async () => {
    const snapshot = await openCase('enrich-completed')
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const result = lieyingEnrichBuyerContactsResultSchema.parse(prepared.result)
    if (!('contacts' in result.data)) expect.unreachable('expected an enrichment outcome')

    // Two rows named Dana Buyer arrived; one is bound to acme-hvac.example, one to
    // other-corp.example. The asserted contact keeps only the structurally bound mailbox, and the
    // foreign row is excluded — a shared name never merges two people.
    expect(result.data.contacts).toHaveLength(1)
    expect(JSON.stringify(result.data.contacts)).not.toContain('other-corp.example')
    expect(result.data.excluded).toHaveLength(1)
    expect(result.data.excluded[0]).toMatchObject({ fullName: 'Dana Buyer', reasonCode: 'OTHER_COMPANY_DOMAIN' })
  })

  it('stops with an empty result and an explanation when nothing is assertable', async () => {
    const snapshot = await openCase('enrich-stopped')
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const result = lieyingEnrichBuyerContactsResultSchema.parse(prepared.result)

    // Both rows bound to the company; one offered only a shared mailbox, the other only a social
    // profile. Neither is personal identity evidence, so the Skill stops rather than shipping the
    // closest-looking contact.
    expect(result.status).toBe('stopped')
    expect(result.data).toMatchObject({ reasonCode: 'insufficient_or_stale_evidence' })
    if (!('summary' in result.data)) expect.unreachable('expected a terminal summary')
    expect(result.data.summary).toMatch(/none carried a personal email on the company domain/)
    expect(result.data.summary).toMatch(/shared mailbox/)
    expect(result.evidenceRefs).toEqual([])
    expect(result.nextHandoffs).toEqual([])
    expect(prepared.artifacts).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
    expect(prepared.domainMutations).toEqual([])
  })

  it('fails when a named contact response cannot be read', async () => {
    // The deletion test. If it still succeeded, the answer was never coming from the provider.
    const snapshot = await openCase('enrich-completed')
    const ports: PortableReadPorts = {
      ...snapshot.ports,
      readProviderFixture: async () => { throw new Error('no such contact response') },
    }
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, ports)
    expect(prepared.result.status).toBe('failed')
    expect(prepared.result.error?.code).toBe('LIEYING_PROVIDER_RESPONSE_UNAVAILABLE')
    expect(prepared.artifacts).toHaveLength(0)
    expect(prepared.evidenceProjections).toHaveLength(0)
  })

  it('has nowhere in the request to put a finished contact list', async () => {
    const snapshot = await openCase('enrich-completed')
    expect(Object.keys(snapshot.input.data).sort()).toEqual(['companyArtifact', 'contactResponses'])
    const withContacts = structuredClone(snapshot.input) as unknown as { data: Record<string, unknown> }
    withContacts.data.contacts = [{ id: 'planted-person' }]
    expect(lieyingEnrichBuyerContactsInputSchema.safeParse(withContacts).success).toBe(false)
  })

  it('binds the stored artifact to its own content', async () => {
    const snapshot = await openCase('enrich-completed')
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const artifact = prepared.artifacts[0]!
    const content = { ...artifact.canonicalJson } as Record<string, unknown>
    for (const identityField of ['artifactId', 'artifactType', 'schemaVersion', 'version', 'fingerprint', 'contentFingerprint', 'tenantId', 'entityId']) {
      delete content[identityField]
    }
    expect(computeAgentCanonicalFingerprint(content)).toBe(artifact.fingerprint)
    expect(artifact.canonicalJson.tenantId).toBe(snapshot.manifest.context.tenantId)
    expect(artifact.entityId).toBe('company-acme-1')
  })

  it('produces the same output when the same case is run twice', async () => {
    const snapshot = await openCase('enrich-completed')
    const module = createLieyingPortableModule()
    const first = await module.prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    const second = await module.prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)
    expect(second).toEqual(first)
  })

  it('round-trips the dedicated enrichment manifests', async () => {
    const snapshot = await openCase('enrich-completed')
    const prepared = await createLieyingPortableModule().prepare(snapshot.manifest.context, snapshot.input, snapshot.ports)

    const inputManifest = toLieyingEnrichBuyerContactsInputManifest(snapshot.input)
    const publicCompany = inputManifest.data.company_artifact as Record<string, unknown>
    expect(publicCompany.artifact_id).toBe(snapshot.input.data.companyArtifact.artifactId)
    expect(publicCompany).not.toHaveProperty('artifactId')
    expect(inputManifest.data.contact_responses).toHaveLength(1)
    expect(fromLieyingEnrichBuyerContactsInputManifest(inputManifest)).toEqual(snapshot.input)

    const resultManifest = toLieyingEnrichBuyerContactsResultManifest(prepared.result)
    expect(fromLieyingEnrichBuyerContactsResultManifest(resultManifest)).toEqual(prepared.result)
    expect(resultManifest.skill_id).toBe('lieying/enrich-buyer-contacts')
  })

  it('declares all three Lieying Skills and still routes the older two', async () => {
    const module = createLieyingPortableModule()
    expect(module.skillIds).toEqual([
      'lieying/verify-company-identity',
      'lieying/discover-buyers',
      'lieying/enrich-buyer-contacts',
    ])
    const verifyRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/verify-company-identity/verify-completed', import.meta.url))
    const verifySnapshot = await FileCaseReader.open(verifyRoot)
    const verifyPrepared = await module.prepare(verifySnapshot.manifest.context, verifySnapshot.input, verifySnapshot.ports)
    expect(verifyPrepared.result.skillId).toBe('lieying/verify-company-identity')
    const discoverRoot = fileURLToPath(new URL('../test/fixtures/lieying-portable/discover-buyers/discover-completed', import.meta.url))
    const discoverSnapshot = await FileCaseReader.open(discoverRoot)
    const discoverPrepared = await module.prepare(discoverSnapshot.manifest.context, discoverSnapshot.input, discoverSnapshot.ports)
    expect(discoverPrepared.result.skillId).toBe('lieying/discover-buyers')
  })

  it('runs both authorized static fixtures through the shared CLI on fresh output paths', async () => {
    const fixtureCases = [
      ['enrich-completed', 'completed'],
      ['enrich-stopped', 'stopped'],
    ] as const
    const outputRoot = await mkdtemp(join(tmpdir(), 'aivoya-lieying-enrich-cli-'))
    try {
      for (const [fixtureName, expectedStatus] of fixtureCases) {
        const stdout: string[] = []
        const stderr: string[] = []
        const exitCode = await runPortableAgentCli([
          '--case', join(CASE_ROOT, fixtureName),
          '--out', join(outputRoot, `${fixtureName}-fresh-output`),
          '--module', 'lieying',
        ], {
          stdout: (line) => stdout.push(line),
          stderr: (line) => stderr.push(line),
        }, {
          moduleRegistry: new PortableAgentModuleRegistry([createLieyingPortableModule()]),
        })
        expect(exitCode).toBe(0)
        expect(stderr).toEqual([])
        expect(stdout).toHaveLength(1)
        expect(JSON.parse(stdout[0]!)).toMatchObject({
          status: 'ok',
          agentId: 'lieying',
          skillId: 'lieying/enrich-buyer-contacts',
          runStatus: expectedStatus,
          replayed: false,
        })
      }
    } finally {
      await rm(outputRoot, { recursive: true, force: true })
    }
  })
})
