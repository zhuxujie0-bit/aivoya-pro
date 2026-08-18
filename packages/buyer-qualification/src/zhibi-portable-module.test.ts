import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'

import {
  agentSkillInputSchema,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
  type AgentEvidenceRef,
  type AgentSkillInput,
} from '@aivoya/contracts'
import {
  FileCaseReader,
  PortableAgentModuleRegistry,
  PortableAgentRunner,
  type AgentPortableRun,
  type PortableReadPorts,
} from '@aivoya/agent-portable-runtime'

import {
  ZHIBI_PORTABLE_MODULE_VERSION,
  createZhibiPortableModule,
} from './zhibi-portable-module.js'

const FIXTURES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../test/fixtures/zhibi-portable',
)

const STATE_CASES = [
  ['outreach-completed', 'completed'],
  ['outreach-needs-review', 'needs_review'],
  ['outreach-stopped', 'stopped'],
  ['outreach-failed', 'failed'],
  ['inbox-completed', 'completed'],
  ['inbox-needs-review', 'needs_review'],
  ['inbox-stopped', 'stopped'],
  ['inbox-failed', 'failed'],
  ['revise-completed', 'completed'],
  ['revise-needs-review', 'needs_review'],
  ['revise-stopped', 'stopped'],
  ['revise-failed', 'failed'],
] as const

const roots: string[] = []

/**
 * The public half of the test-only approval key the portable fixtures are signed with. The key
 * is derived from a fixed seed so the checked-in signatures stay reproducible; it is a fixture
 * key, not a credential.
 */
const fixtureApprovalTrust = (() => {
  const seed = createHash('sha256').update('zhibi-portable-fixture-approval-key').digest()
  const privateKey = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString()
  return { approvalPublicKeys: new Map([['zhibi-fixture-review-key', publicKey]]) }
})()

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function fixtureCase(caseName: string): string {
  return join(FIXTURES_ROOT, caseName)
}

function registry(): PortableAgentModuleRegistry {
  return new PortableAgentModuleRegistry([createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust })])
}

async function freshOutputRoot(prefix = 'zhibi-portable-out-'): Promise<string> {
  const parent = await mkdtemp(join('/tmp', prefix))
  roots.push(parent)
  return join(parent, 'output')
}

async function runCase(caseName: string, outputRoot: string): Promise<AgentPortableRun> {
  return runCaseRoot(fixtureCase(caseName), outputRoot)
}

async function runCaseRoot(caseRoot: string, outputRoot: string): Promise<AgentPortableRun> {
  return PortableAgentRunner.run({
    caseRoot,
    outputRoot,
    moduleRegistry: registry(),
  })
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
}

describe('createZhibiPortableModule', () => {
  it('declares exactly the three Zhibi Skills under one frozen module', () => {
    const module = createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust })
    expect(module.agentId).toBe('zhibi')
    expect(module.moduleVersion).toBe(ZHIBI_PORTABLE_MODULE_VERSION)
    expect(module.skillIds).toEqual([
      'zhibi/draft-outreach-message',
      'zhibi/draft-inbox-reply',
      'zhibi/revise-content',
    ])
  })

  it('keeps twelve persistent state cases', async () => {
    const entries = await (await import('node:fs/promises')).readdir(FIXTURES_ROOT, { withFileTypes: true })
    expect(entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()).toEqual(
      STATE_CASES.map(([name]) => name).sort(),
    )
  })
})

describe('Zhibi portable File conformance', () => {
  it.each(STATE_CASES)('%s runs through FileCaseReader + PortableAgentRunner as %s', async (caseName, expectedStatus) => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase(caseName, outputRoot)
    expect(run.status).toBe(expectedStatus)

    const result = await readJson(join(outputRoot, run.outputPaths.result))
    expect(result.skillId).toBe(run.skillId)
    expect(result.status).toBe(expectedStatus)
    if (expectedStatus === 'completed') {
      expect(run.outputPaths.artifacts).toHaveLength(1)
      expect(run.outputPaths.domain).toHaveLength(1)
      expect(run.outputPaths.evidence).toHaveLength(1)
      expect(result.nextHandoffs).toEqual(['shouheng/validate-claims'])
      const artifact = result.data as Record<string, unknown>
      expect(artifact.artifactId).toMatch(/^content:[0-9a-f]{64}$/)
      expect(artifact.reviewIntent).toEqual({ target: 'shouheng/validate-claims', state: 'PENDING_CLAIM_VALIDATION' })
      const storedArtifact = await readJson(join(outputRoot, run.outputPaths.artifacts[0]!))
      const storedDomain = await readJson(join(outputRoot, run.outputPaths.domain[0]!))
      expect(storedArtifact.canonicalJson).toEqual(artifact)
      expect(storedDomain.canonicalJson).toEqual(artifact)
      expect(storedDomain.domainType).toBe('content-version-draft')
    } else if (expectedStatus === 'needs_review') {
      expect(run.outputPaths.artifacts).toHaveLength(0)
      expect(run.outputPaths.domain).toHaveLength(0)
      expect(run.outputPaths.evidence).toHaveLength(1)
      expect(result.nextHandoffs).toEqual([])
      expect(result.data).toMatchObject({ tenantId: expect.any(String), asOf: expect.any(String), reasonCode: expect.any(String) })
      expect((result.evidenceRefs as unknown[]).length).toBe(1)
    } else {
      expect(run.outputPaths.artifacts).toHaveLength(0)
      expect(run.outputPaths.domain).toHaveLength(0)
      expect(run.outputPaths.evidence).toHaveLength(0)
      expect(result.nextHandoffs).toEqual([])
      if (expectedStatus === 'failed') expect(result.error).toMatchObject({ retryable: false })
    }
  })

  it('replays byte-identically without rewriting the completed output', async () => {
    const outputRoot = await freshOutputRoot()
    const first = await runCase('outreach-completed', outputRoot)
    const committedPaths = [
      'run.json',
      first.outputPaths.result,
      ...first.outputPaths.artifacts,
      ...first.outputPaths.domain,
      ...first.outputPaths.evidence,
    ]
    const before = await Promise.all(committedPaths.map(async (path) => [path, await readFile(join(outputRoot, path))] as const))
    const second = await runCase('outreach-completed', outputRoot)
    expect(second).toEqual({ ...first, replayed: true })
    const after = await Promise.all(committedPaths.map(async (path) => [path, await readFile(join(outputRoot, path))] as const))
    expect(after).toEqual(before)
  })

  it('conflicts when the same output identity carries a changed asOf', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase('outreach-completed', outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))

    const parent = await mkdtemp(join('/tmp', 'zhibi-portable-conflict-'))
    roots.push(parent)
    const caseRoot = join(parent, 'case')
    await cp(fixtureCase('outreach-completed'), caseRoot, { recursive: true })
    const inputPath = join(caseRoot, 'input.json')
    const casePath = join(caseRoot, 'case.json')
    const input = await readJson(inputPath) as unknown as { context: Record<string, unknown> }
    input.context.asOf = '2026-08-14T10:00:00.000Z'
    await writeFile(inputPath, `${JSON.stringify(input, null, 2)}\n`, 'utf8')
    const parsedInput = agentSkillInputSchema.parse(input)
    const manifest = await readJson(casePath)
    ;(manifest.context as Record<string, unknown>).asOf = '2026-08-14T10:00:00.000Z'
    ;(manifest.input as Record<string, unknown>).fingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(parsedInput))
    await writeFile(casePath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

    await expect(runCaseRoot(caseRoot, outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('uses the manifest requested Skill as authority when untrusted operation data conflicts', async () => {
    const parent = await mkdtemp(join('/tmp', 'zhibi-portable-operation-'))
    roots.push(parent)
    const caseRoot = join(parent, 'case')
    await cp(fixtureCase('outreach-completed'), caseRoot, { recursive: true })
    const inputPath = join(caseRoot, 'input.json')
    const casePath = join(caseRoot, 'case.json')
    const input = await readJson(inputPath) as unknown as { context: Record<string, unknown>; data: Record<string, unknown>; evidenceRefs: AgentEvidenceRef[] }
    input.data.operation = 'revise-content'
    await writeFile(inputPath, `${JSON.stringify(input, null, 2)}\n`, 'utf8')
    const parsedInput = agentSkillInputSchema.parse(input)
    const manifest = await readJson(casePath)
    ;(manifest.input as Record<string, unknown>).fingerprint = computeAgentInputFingerprint(toSafeAgentInputSnapshot(parsedInput))
    await writeFile(casePath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

    const snapshot = await FileCaseReader.open(caseRoot)
    const prepared = await createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust }).prepare(
      snapshot.manifest.context,
      snapshot.input,
      snapshot.ports,
      { agentId: 'zhibi', skillId: 'zhibi/draft-outreach-message' },
    )
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
    expect(prepared.domainMutations).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
  })

  it.each(['unknown-operation', undefined])('safe-fails missing or unknown operation under the requested Skill %s', async (operation) => {
    const snapshot = await FileCaseReader.open(fixtureCase('outreach-completed'))
    const input = structuredClone(snapshot.input) as unknown as { data: Record<string, unknown> }
    if (operation === undefined) delete input.data.operation
    else input.data.operation = operation
    const prepared = await createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust }).prepare(
      snapshot.manifest.context,
      input as AgentSkillInput,
      snapshot.ports,
      { agentId: 'zhibi', skillId: 'zhibi/draft-outreach-message' },
    )
    expect(prepared.result.skillId).toBe('zhibi/draft-outreach-message')
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
    expect(prepared.domainMutations).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
  })

  it('safe-fails an unknown invocation Skill without reading ports or trusting operation data', async () => {
    const snapshot = await FileCaseReader.open(fixtureCase('outreach-completed'))
    const input = structuredClone(snapshot.input) as unknown as { data: Record<string, unknown> }
    input.data.operation = 'revise-content'
    let reads = 0
    const ports: PortableReadPorts = {
      ...snapshot.ports,
      readArtifact: async (...args) => { reads += 1; return snapshot.ports.readArtifact(...args) },
      readEvidence: async (...args) => { reads += 1; return snapshot.ports.readEvidence(...args) },
      readSource: async (...args) => { reads += 1; return snapshot.ports.readSource(...args) },
      readProviderFixture: async (...args) => { reads += 1; return snapshot.ports.readProviderFixture(...args) },
    }
    const prepared = await createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust }).prepare(
      snapshot.manifest.context,
      input as AgentSkillInput,
      ports,
      { agentId: 'zhibi', skillId: 'zhibi/not-a-real-skill' as never },
    )
    expect(prepared.result.skillId).toBe('zhibi/draft-outreach-message')
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
    expect(prepared.domainMutations).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
    expect(prepared.result.nextHandoffs).toEqual([])
    expect(reads).toBe(0)
  })

  it('safe-fails an invocation from another Agent without reading ports', async () => {
    const snapshot = await FileCaseReader.open(fixtureCase('inbox-completed'))
    let reads = 0
    const ports: PortableReadPorts = {
      ...snapshot.ports,
      readArtifact: async (...args) => { reads += 1; return snapshot.ports.readArtifact(...args) },
      readEvidence: async (...args) => { reads += 1; return snapshot.ports.readEvidence(...args) },
      readSource: async (...args) => { reads += 1; return snapshot.ports.readSource(...args) },
      readProviderFixture: async (...args) => { reads += 1; return snapshot.ports.readProviderFixture(...args) },
    }
    const prepared = await createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust }).prepare(
      snapshot.manifest.context,
      snapshot.input,
      ports,
      { agentId: 'other-agent' as never, skillId: 'zhibi/draft-inbox-reply' },
    )
    expect(prepared.result.skillId).toBe('zhibi/draft-inbox-reply')
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
    expect(prepared.domainMutations).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
    expect(prepared.result.nextHandoffs).toEqual([])
    expect(reads).toBe(0)
  })

  it('preserves legacy three-argument Skill inference when no invocation is supplied', async () => {
    const snapshot = await FileCaseReader.open(fixtureCase('outreach-completed'))
    const prepared = await createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust }).prepare(
      snapshot.manifest.context,
      snapshot.input,
      snapshot.ports,
    )
    expect(prepared.result.skillId).toBe('zhibi/draft-outreach-message')
    expect(prepared.result.status).toBe('completed')
    expect(prepared.artifacts).toHaveLength(1)
  })
})

describe('Zhibi portable immutable read boundaries', () => {
  async function snapshot(caseName: string) {
    return FileCaseReader.open(fixtureCase(caseName))
  }

  async function prepareWithPorts(caseName: string, ports: PortableReadPorts) {
    const current = await snapshot(caseName)
    const module = createZhibiPortableModule({ approvalTrust: fixtureApprovalTrust })
    return module.prepare(
      current.manifest.context,
      current.input,
      ports,
      { agentId: 'zhibi', skillId: current.manifest.skillId },
    )
  }

  it.each([
    ['returned identity', (base: PortableReadPorts): PortableReadPorts => ({
      ...base,
      readArtifact: async (identity) => {
        const resolved = await base.readArtifact(identity)
        return { ...resolved, identity: { ...resolved.identity, fingerprint: 'f'.repeat(64) } }
      },
    })],
    ['content fingerprint', (base: PortableReadPorts): PortableReadPorts => ({
      ...base,
      readArtifact: async (identity) => {
        const resolved = await base.readArtifact(identity)
        return { ...resolved, canonicalJson: { ...resolved.canonicalJson, tampered: true } }
      },
    })],
    ['duplicate wrapper evidence', (base: PortableReadPorts): PortableReadPorts => ({
      ...base,
      readArtifact: async (identity) => {
        const resolved = await base.readArtifact(identity)
        return { ...resolved, evidenceIds: [...resolved.evidenceIds, resolved.evidenceIds[0]!] }
      },
    })],
    ['full EvidenceRef content', (base: PortableReadPorts): PortableReadPorts => ({
      ...base,
      readEvidence: async (id) => ({ ...(await base.readEvidence(id)), claim: 'tampered evidence' }),
    })],
  ])('fails closed on %s tamper without secondary outputs', async (_name, tamper) => {
    const current = await snapshot('outreach-completed')
    const prepared = await prepareWithPorts('outreach-completed', tamper(current.ports))
    expect(prepared.result.status).toBe('failed')
    expect(prepared.artifacts).toEqual([])
    expect(prepared.domainMutations).toEqual([])
    expect(prepared.evidenceProjections).toEqual([])
  })

  it('binds the exact revision predecessor through a second immutable read', async () => {
    const current = await snapshot('revise-completed')
    const reads: string[] = []
    const ports: PortableReadPorts = {
      ...current.ports,
      readArtifact: async (identity) => {
        reads.push(identity.artifactId)
        return current.ports.readArtifact(identity)
      },
    }
    const prepared = await prepareWithPorts('revise-completed', ports)
    expect(prepared.result.status).toBe('completed')
    expect(reads).toEqual(['qualification-1', 'content:3eb283333837daa2f9787377954229730efea60c1fce159238d01caeed1a3a14'])
  })
})
