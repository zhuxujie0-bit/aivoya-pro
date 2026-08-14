import { describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createShouhengPortableModule } from './shouheng-portable-module.js'
import { shouhengCanonicalHash } from '@aivoya/contracts'
import {
  FileCaseReader,
  PortableAgentModuleRegistry,
  PortableAgentRunner,
  type PortableReadPorts,
} from '@aivoya/agent-portable-runtime'

const FIXTURE_ROOT = join(import.meta.dirname, '../test/fixtures/shouheng-portable')

type SkillId = 'shouheng/validate-claims' | 'shouheng/preflight-action' | 'shouheng/open-review-gate'

async function prepareFixture(
  name: string,
  skillId: SkillId,
  mutatePorts?: (ports: PortableReadPorts, snapshot: Awaited<ReturnType<typeof FileCaseReader.open>>) => PortableReadPorts,
) {
  const snapshot = await FileCaseReader.open(join(FIXTURE_ROOT, name))
  const ports = mutatePorts ? mutatePorts(snapshot.ports, snapshot) : snapshot.ports
  const module = createShouhengPortableModule()
  const prepared = await module.prepare(
    snapshot.input.context,
    snapshot.input,
    ports,
    { agentId: 'shouheng', skillId },
  )
  return { snapshot, prepared }
}

describe('Shouheng Portable module', () => {
  it('exports the three-skill module boundary', () => {
    const module = createShouhengPortableModule()
    expect(module.agentId).toBe('shouheng')
    expect(module.skillIds).toEqual([
      'shouheng/validate-claims',
      'shouheng/preflight-action',
      'shouheng/open-review-gate',
    ])
  })

  it('runs all twelve persistent File states with no domain mutations', async () => {
    const expected = new Map([
      ['claims-completed', 'completed'], ['claims-needs-review', 'needs_review'], ['claims-stopped', 'stopped'], ['claims-failed', 'failed'],
      ['preflight-completed', 'completed'], ['preflight-needs-review', 'needs_review'], ['preflight-stopped', 'stopped'], ['preflight-failed', 'failed'],
      ['review-completed', 'completed'], ['review-needs-review', 'needs_review'], ['review-stopped', 'stopped'], ['review-failed', 'failed'],
    ])
    const outputRoot = await mkdtemp(join(tmpdir(), 'shouheng-portable-'))
    try {
      const registry = new PortableAgentModuleRegistry([createShouhengPortableModule()])
      for (const [name, status] of expected) {
        const run = await PortableAgentRunner.run({
          caseRoot: join(FIXTURE_ROOT, name),
          outputRoot: join(outputRoot, name),
          moduleRegistry: registry,
          expectedAgentId: 'shouheng',
        })
        expect(run.status, name).toBe(status)
        const snapshot = await FileCaseReader.open(join(FIXTURE_ROOT, name))
        expect(snapshot.manifest.agentId).toBe('shouheng')
      }
    } finally {
      await rm(outputRoot, { recursive: true, force: true })
    }
  })

  it('replays a completed claim case byte-stably', async () => {
    const outputParent = await mkdtemp(join(tmpdir(), 'shouheng-replay-'))
    const outputRoot = join(outputParent, 'run')
    try {
      const request = {
        caseRoot: join(FIXTURE_ROOT, 'claims-completed'),
        outputRoot,
        moduleRegistry: new PortableAgentModuleRegistry([createShouhengPortableModule()]),
        expectedAgentId: 'shouheng' as const,
      }
      const first = await PortableAgentRunner.run(request)
      const replay = await PortableAgentRunner.run(request)
      expect(first.replayed).toBe(false)
      expect(replay.replayed).toBe(true)
      expect(replay.semanticOutputFingerprint).toBe(first.semanticOutputFingerprint)
    } finally {
      await rm(outputParent, { recursive: true, force: true })
    }
  })

  it.each([
    ['claims-completed', 'shouheng/validate-claims', () => []],
    ['preflight-completed', 'shouheng/preflight-action', (ids: readonly string[]) => [...ids].reverse()],
    ['review-completed', 'shouheng/open-review-gate', (ids: readonly string[]) => [...ids, ids[0]!]],
  ] as const)('fails closed when %s returned artifact evidence wrapper is invalid', async (name, skillId, mutateEvidenceIds) => {
    const { prepared } = await prepareFixture(name, skillId, (ports) => ({
      ...ports,
      async readArtifact(identity) {
        const resolved = await ports.readArtifact(identity)
        return { ...resolved, evidenceIds: mutateEvidenceIds(resolved.evidenceIds) }
      },
    }))

    expect(prepared.result.status, name).toBe('failed')
    expect(prepared.artifacts, name).toEqual([])
    expect(prepared.domainMutations, name).toEqual([])
    expect(prepared.evidenceProjections, name).toEqual([])
  })

  it('fails closed when a returned artifact wrapper adds evidence outside its canonical body and input closure', async () => {
    const { prepared } = await prepareFixture('claims-completed', 'shouheng/validate-claims', (ports) => ({
      ...ports,
      async readArtifact(identity) {
        const resolved = await ports.readArtifact(identity)
        return { ...resolved, evidenceIds: [...resolved.evidenceIds, 'ev-extra'] }
      },
    }))

    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
  })

  it.each([
    ['claims-completed', 'shouheng/validate-claims', 'contentArtifact'],
    ['preflight-completed', 'shouheng/preflight-action', 'subjectArtifact'],
    ['review-completed', 'shouheng/open-review-gate', 'subjectArtifact'],
  ] as const)('rejects a %s input artifact with a wrong role type and schema', async (name, skillId, roleKey) => {
    const snapshot = await FileCaseReader.open(join(FIXTURE_ROOT, name))
    const input = structuredClone(snapshot.input)
    const data = input.data as Record<string, unknown>
    const originalIdentity = data[roleKey] as Record<string, unknown>
    data[roleKey] = {
      ...originalIdentity,
      artifactType: 'wrong_role',
      schemaVersion: 'wrong-schema/v1',
    }
    const module = createShouhengPortableModule()
    const ports = {
      ...snapshot.ports,
      async readArtifact(identity: Parameters<PortableReadPorts['readArtifact']>[0]) {
        const stored = snapshot.artifacts.find((artifact) => artifact.identity.artifactId === identity.artifactId)
        if (!stored) throw new Error('missing test artifact')
        const resolved = await snapshot.ports.readArtifact(stored.identity)
        return {
          ...resolved,
          identity: {
            ...resolved.identity,
            artifactType: identity.artifactType,
            schemaVersion: identity.schemaVersion,
          },
        }
      },
    } satisfies PortableReadPorts
    const tampered = await module.prepare(snapshot.input.context, input, ports, { agentId: 'shouheng', skillId })
    expect(tampered.result.status, name).toBe('failed')
    expect(tampered.artifacts, name).toEqual([])
  })

  it('rejects a review lineage whose related artifact entities drift', async () => {
    const snapshot = await FileCaseReader.open(join(FIXTURE_ROOT, 'review-completed'))
    const input = structuredClone(snapshot.input)
    const data = input.data as Record<string, unknown>
    const preflightIdentity = data.preflightArtifact as Record<string, unknown>
    preflightIdentity.entityId = 'other-contact'
    const ports = {
      ...snapshot.ports,
      async readArtifact(identity: Parameters<PortableReadPorts['readArtifact']>[0]) {
        const stored = snapshot.artifacts.find((artifact) => artifact.identity.artifactId === identity.artifactId)
        if (!stored) throw new Error('missing test artifact')
        const resolved = await snapshot.ports.readArtifact(stored.identity)
        return {
          ...resolved,
          identity: {
            ...resolved.identity,
            entityId: identity.entityId,
          },
        }
      },
    } satisfies PortableReadPorts
    const prepared = await createShouhengPortableModule().prepare(
      snapshot.input.context,
      input,
      ports,
      { agentId: 'shouheng', skillId: 'shouheng/open-review-gate' },
    )
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
  })

  it('fails closed on read-port evidence claim or critical-field drift', async () => {
    const snapshot = await FileCaseReader.open(join(FIXTURE_ROOT, 'claims-completed'))
    const ports = {
      ...snapshot.ports,
      async readEvidence(id: string) {
        const ref = await snapshot.ports.readEvidence(id)
        return { ...ref, claim: `${ref.claim} changed`, critical: false }
      },
    } satisfies PortableReadPorts
    const prepared = await createShouhengPortableModule().prepare(
      snapshot.input.context,
      snapshot.input,
      ports,
      { agentId: 'shouheng', skillId: 'shouheng/validate-claims' },
    )
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
  })

  it('does not read any port when the requested invocation is missing or conflicting', async () => {
    const snapshot = await FileCaseReader.open(join(FIXTURE_ROOT, 'claims-completed'))
    let reads = 0
    const ports = {
      ...snapshot.ports,
      async readArtifact(identity: Parameters<PortableReadPorts['readArtifact']>[0]) {
        reads += 1
        return snapshot.ports.readArtifact(identity)
      },
      async readEvidence(id: string) {
        reads += 1
        return snapshot.ports.readEvidence(id)
      },
    } satisfies PortableReadPorts
    const module = createShouhengPortableModule()
    const missing = await module.prepare(snapshot.input.context, snapshot.input, ports)
    const conflicting = await module.prepare(snapshot.input.context, snapshot.input, ports, {
      agentId: 'shouheng',
      skillId: 'shouheng/open-review-gate',
    })
    expect(missing.result.status).toBe('failed')
    expect(conflicting.result.status).toBe('failed')
    expect(reads).toBe(0)
  })

  it.each([
    ['claims-completed', 'shouheng/validate-claims', 'validationFingerprint'],
    ['preflight-completed', 'shouheng/preflight-action', 'preflight_fingerprint'],
    ['review-completed', 'shouheng/open-review-gate', 'review_item_fingerprint'],
  ] as const)('persists the %s native fingerprint separately from canonical content fingerprint', async (name, skillId, nativeKey) => {
    const outputParent = await mkdtemp(join(tmpdir(), 'shouheng-fingerprint-'))
    const outputRoot = join(outputParent, 'run')
    try {
      const run = await PortableAgentRunner.run({
        caseRoot: join(FIXTURE_ROOT, name),
        outputRoot,
        moduleRegistry: new PortableAgentModuleRegistry([createShouhengPortableModule()]),
        expectedAgentId: 'shouheng',
      })
      const result = JSON.parse(await readFile(join(outputRoot, run.outputPaths.result), 'utf8')) as { data: Record<string, unknown> }
      const artifactPath = run.outputPaths.artifacts[0]
      expect(artifactPath).toBeDefined()
      const artifact = JSON.parse(await readFile(join(outputRoot, artifactPath!), 'utf8')) as {
        fingerprint: string
        contentFingerprint: string
        canonicalJson: Record<string, unknown>
      }
      expect(artifact.fingerprint).toBe(result.data[nativeKey])
      expect(artifact.contentFingerprint).toBe(shouhengCanonicalHash(artifact.canonicalJson))
    } finally {
      await rm(outputParent, { recursive: true, force: true })
    }
  })
})
