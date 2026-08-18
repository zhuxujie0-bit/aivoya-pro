import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it, afterEach } from 'vitest'

import {
  computeAgentCanonicalFingerprint,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
  type AgentEvidenceRef,
  type AgentSkillInput,
} from '@aivoya/contracts'
import {
  PortableAgentModuleRegistry,
  PortableAgentRunner,
  runPortableAgentCli,
  type AgentPortableRun,
  type PortableReadPorts,
  type PortableResolvedArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  createProductQualificationProfile,
  type ProductQualificationProfileDraft,
} from './product-qualification-profile.js'
import {
  GUANLAN_PORTABLE_MODULE_VERSION,
  createGuanlanPortableModule,
} from './guanlan-portable-module.js'

const FIXTURES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../test/fixtures/guanlan-portable',
)

const EV_PROFILE_ID = 'e1000000-0000-4000-8000-000000000001'
const EV_MARKET_DE_ID = 'e2000000-0000-4000-8000-000000000001'
const EV_MARKET_NL_ID = 'e2000000-0000-4000-8000-000000000002'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function conformanceRegistry(): PortableAgentModuleRegistry {
  return new PortableAgentModuleRegistry([createGuanlanPortableModule()])
}

async function freshOutputRoot(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'guanlan-portable-out-'))
  roots.push(parent)
  return join(parent, 'output')
}

async function runCase(caseRoot: string, outputRoot: string): Promise<AgentPortableRun> {
  return PortableAgentRunner.run({
    caseRoot,
    outputRoot,
    moduleRegistry: conformanceRegistry(),
  })
}

function fixtureCase(caseName: string): string {
  return join(FIXTURES_ROOT, caseName)
}

async function readOutputJson(outputRoot: string, relativePath: string) {
  return JSON.parse(await readFile(join(outputRoot, relativePath), 'utf8')) as Record<string, unknown>
}

async function readResult(outputRoot: string, run: AgentPortableRun) {
  return readOutputJson(outputRoot, run.outputPaths.result) as {
    status: string
    skillId: string
    data: Record<string, unknown>
    evidenceRefs: Array<{ id: string }>
    nextHandoffs: string[]
    error?: { code: string; message: string; retryable: boolean }
  }
}

describe('createGuanlanPortableModule', () => {
  it('declares exactly the three Guanlan skills with a frozen module version', () => {
    const module = createGuanlanPortableModule()
    expect(module.agentId).toBe('guanlan')
    expect(module.moduleVersion).toBe(GUANLAN_PORTABLE_MODULE_VERSION)
    expect(module.moduleVersion).toBe('guanlan-portable-module/1')
    expect(module.skillIds).toEqual([
      'guanlan/research-target-market',
      'guanlan/design-buyer-search',
      'guanlan/monitor-market-signals',
    ])
  })
})

describe('guanlan portable golden cases', () => {
  it('completes fresh closed DE/NL research with one brief artifact, one domain mutation, and a design handoff intent', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase(fixtureCase('research-completed'), outputRoot)

    expect(run.status).toBe('completed')
    expect(run.skillId).toBe('guanlan/research-target-market')
    expect(run.outputPaths.artifacts).toHaveLength(1)
    expect(run.outputPaths.domain).toHaveLength(1)
    expect(run.outputPaths.evidence).toHaveLength(3)
    const manifest = JSON.parse(
      await readFile(join(fixtureCase('research-completed'), 'case.json'), 'utf8'),
    ) as CaseManifestFile
    expect(run.sourceLineage.map((entry) => entry.artifactId)).toEqual([manifest.artifacts[0]!.id])

    const result = await readResult(outputRoot, run)
    expect(result.nextHandoffs).toEqual(['guanlan/design-buyer-search'])
    expect(result.data.kind).toBe('market_brief')
    const brief = result.data.brief as Record<string, unknown>
    expect(brief.version).toBe('market-brief/2.0.0')
    expect(brief.schemaVersion).toBe('market-brief/v1')
    expect(brief.targetGeographies).toEqual(['DE', 'NL'])

    const artifact = await readOutputJson(outputRoot, run.outputPaths.artifacts[0]!)
    expect(artifact.artifactType).toBe('market_brief')
    expect(artifact.version).toBe('market-brief/2.0.0')
    expect(artifact.fingerprint).toBe(brief.fingerprint)

    const domain = await readOutputJson(outputRoot, run.outputPaths.domain[0]!)
    expect(domain.domainType).toBe('market-brief')
    expect(domain.version).toBe('market-brief/2.0.0')
    expect(domain.fingerprint).toBe(brief.fingerprint)

    const replayRoot = await freshOutputRoot()
    const replay = await runCase(fixtureCase('research-completed'), replayRoot)
    expect(replay.semanticOutputFingerprint).toBe(run.semanticOutputFingerprint)
    expect(replay.inputFingerprint).toBe(run.inputFingerprint)
  })

  it('routes an evidence-backed material contradiction to needs_review without mutation or handoff', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase(fixtureCase('research-needs-review'), outputRoot)

    expect(run.status).toBe('needs_review')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(3)

    const result = await readResult(outputRoot, run)
    expect(result.data.kind).toBe('market_brief_review')
    expect(result.nextHandoffs).toEqual([])
  })

  it('stops excluded-geography research with zero artifacts, projections, mutations, and handoffs', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase(fixtureCase('research-stopped'), outputRoot)

    expect(run.status).toBe('stopped')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)

    const result = await readResult(outputRoot, run)
    expect(result.data.kind).toBe('stopped')
    expect(result.data.reasonCode).toBe('EXCLUDED_GEOGRAPHY')
    expect(result.nextHandoffs).toEqual([])
  })

  it('safe-fails a coordinated wrapper/profile native-binding tamper with zero outputs', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase(fixtureCase('research-failed'), outputRoot)

    expect(run.status).toBe('failed')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)

    const result = await readResult(outputRoot, run)
    expect(result.data).toEqual({ kind: 'failed', reasonCode: 'GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH' })
    expect(result.error).toBeDefined()
    expect(result.error!.code).toBe('GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH')
    expect(result.error!.retryable).toBe(false)
    expect(result.error!.message).not.toContain('prompt')
    expect(result.error!.message).not.toContain('authorization')
  })

  it('replays an exact run without rewriting committed output', async () => {
    const outputRoot = await freshOutputRoot()
    const first = await runCase(fixtureCase('research-completed'), outputRoot)
    const runPath = join(outputRoot, 'run.json')
    const committed = await readFile(runPath)

    const second = await runCase(fixtureCase('research-completed'), outputRoot)

    expect(second).toEqual({ ...first, replayed: true })
    expect(await readFile(runPath)).toEqual(committed)
  })

  it('conflicts when the same output identity carries a changed asOf', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase(fixtureCase('research-completed'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))

    const changed = await copyCaseWithInputChange('research-completed', (input, manifest) => {
      input.context.asOf = '2026-08-14T10:00:00.000Z'
      manifest.context.asOf = '2026-08-14T10:00:00.000Z'
    })
    await expect(runCase(changed, outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('conflicts when the same output identity carries a changed output version', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase(fixtureCase('research-completed'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))

    const changed = await copyCaseWithInputChange('research-completed', (input) => {
      const data = input.data as { targetMarketBriefVersion: string }
      data.targetMarketBriefVersion = 'market-brief/9.9.9'
    })
    await expect(runCase(changed, outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it.each([
    'market-brief/rev-A',
    'market-brief/2026-08-14',
    'market-brief/2026.8.14',
  ])('completes with bounded opaque version %j echoed through result, prepared artifact, and domain mutation', async (version) => {
    const changed = await copyCaseWithInputChange('research-completed', (input) => {
      const data = input.data as { targetMarketBriefVersion: string }
      data.targetMarketBriefVersion = version
    })
    const outputRoot = await freshOutputRoot()
    const run = await runCase(changed, outputRoot)

    expect(run.status).toBe('completed')
    expect(run.outputPaths.artifacts).toHaveLength(1)
    expect(run.outputPaths.domain).toHaveLength(1)
    const result = await readResult(outputRoot, run)
    expect(result.data.kind).toBe('market_brief')
    const brief = result.data.brief as Record<string, unknown>
    expect(brief.version).toBe(version)
    const artifact = await readOutputJson(outputRoot, run.outputPaths.artifacts[0]!)
    expect(artifact.version).toBe(version)
    expect((artifact.canonicalJson as Record<string, unknown>).version).toBe(version)
    const domain = await readOutputJson(outputRoot, run.outputPaths.domain[0]!)
    expect(domain.version).toBe(version)
    expect(domain.identity).toBe(`33333333-3333-4333-8333-333333333333:${version}`)
    expect((domain.canonicalJson as Record<string, unknown>).version).toBe(version)
  })

  it.each([
    ' market-brief/rev-A',
    'market-brief/rev-A ',
    '\tmarket-brief/rev-A',
    'market-brief/rev-A\n',
    'market-brief/rev-\rA',
    'market-brief/rev-\u0000A',
    'market-brief/',
    'rev-A',
    'seller-profile/rev-A',
    'product-profile/rev-A',
    'product-v3:rev-A',
  ])('safe-fails invalid raw or aliased portable output version %j with zero outputs', async (version) => {
    const changed = await copyCaseWithInputChange('research-completed', (input) => {
      const data = input.data as { targetMarketBriefVersion: string }
      data.targetMarketBriefVersion = version
    })
    const outputRoot = await freshOutputRoot()
    const run = await runCase(changed, outputRoot)
    expect(run.status).toBe('failed')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)
  })

  it('conflicts when the same output identity carries changed upstream artifact lineage', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase(fixtureCase('research-completed'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))

    // The source-bundle lineage inside the consumed Xiwei artifact drifts while
    // every fingerprint stays internally consistent, so the module itself would
    // pass — the shared replay store must be what rejects the run.
    const changed = await copyCaseWithArtifactChange('research-completed', (payload) => {
      const bundles = payload['sourceBundles'] as Array<{ fingerprint: string }>
      bundles[0]!.fingerprint = '9'.repeat(64)
    })
    await expect(runCase(changed, outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('rejects a module selection mismatch through the shared CLI', async () => {
    const outputRoot = await freshOutputRoot()
    const stdout: string[] = []
    const exitCode = await runPortableAgentCli(
      ['--case', fixtureCase('research-completed'), '--out', outputRoot, '--module', 'xiwei'],
      { stdout: (line) => stdout.push(line), stderr: () => undefined },
      { moduleRegistry: conformanceRegistry() },
    )

    expect(exitCode).toBe(3)
    const report = JSON.parse(stdout[0]!) as { status: string; code: string }
    expect(report.status).toBe('error')
    expect(report.code).toBe('module_selection_mismatch')
  })

  it('keeps the default uninjected registry fail-closed with module_missing', async () => {
    const outputRoot = await freshOutputRoot()
    const stdout: string[] = []
    const exitCode = await runPortableAgentCli(
      ['--case', fixtureCase('research-completed'), '--out', outputRoot, '--module', 'guanlan'],
      { stdout: (line) => stdout.push(line), stderr: () => undefined },
    )

    expect(exitCode).toBe(3)
    const report = JSON.parse(stdout[0]!) as { status: string; code: string }
    expect(report.code).toBe('module_missing')
  })

  it('succeeds end to end through the shared CLI with the conformance registry', async () => {
    const outputRoot = await freshOutputRoot()
    const stdout: string[] = []
    const exitCode = await runPortableAgentCli(
      ['--case', fixtureCase('research-completed'), '--out', outputRoot, '--module', 'guanlan'],
      { stdout: (line) => stdout.push(line), stderr: () => undefined },
      { moduleRegistry: conformanceRegistry() },
    )

    expect(exitCode).toBe(0)
    const report = JSON.parse(stdout[0]!) as {
      status: string
      runStatus: string
      replayed: boolean
      agentId: string
      skillId: string
    }
    expect(report).toMatchObject({
      status: 'ok',
      agentId: 'guanlan',
      skillId: 'guanlan/research-target-market',
      runStatus: 'completed',
      replayed: false,
    })
    const runJson = await readFile(join(outputRoot, 'run.json'), 'utf8')
    expect(runJson).not.toContain(outputRoot)
  })
})

// --- Changed-input conflict fixtures -----------------------------------------

interface MutableCaseInput {
  context: { asOf: string } & Record<string, unknown>
  data: Record<string, unknown>
  evidenceRefs: unknown[]
}

interface MutableCaseManifest {
  context: { asOf: string } & Record<string, unknown>
  input: { path: string; fingerprint: string }
}

async function copyCaseWithInputChange(
  caseName: string,
  change: (input: MutableCaseInput, manifest: MutableCaseManifest) => void,
): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'guanlan-portable-case-'))
  roots.push(parent)
  const caseRoot = join(parent, 'case')
  await cp(fixtureCase(caseName), caseRoot, { recursive: true })
  const input = JSON.parse(await readFile(join(caseRoot, 'input.json'), 'utf8')) as MutableCaseInput
  const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as MutableCaseManifest
  change(input, manifest)
  manifest.input.fingerprint = computeAgentInputFingerprint(
    toSafeAgentInputSnapshot(input as unknown as AgentSkillInput),
  )
  await writeFile(join(caseRoot, 'input.json'), `${JSON.stringify(input, null, 2)}\n`, 'utf8')
  await writeFile(join(caseRoot, 'case.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return caseRoot
}

async function copyCaseWithArtifactChange(
  caseName: string,
  change: (payload: Record<string, unknown>) => void,
): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'guanlan-portable-case-'))
  roots.push(parent)
  const caseRoot = join(parent, 'case')
  await cp(fixtureCase(caseName), caseRoot, { recursive: true })
  const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as CaseManifestFile & MutableCaseManifest
  const artifactPath = manifest.artifacts[0]!.path
  const artifact = JSON.parse(await readFile(join(caseRoot, artifactPath), 'utf8')) as StoredArtifactFile
  change(artifact.canonicalJson)
  // Keep the tampered lineage readable: the outer content fingerprint and every
  // declared copy of the identity are recomputed so the run would succeed on its own.
  artifact.contentFingerprint = computeAgentCanonicalFingerprint(artifact.canonicalJson)
  ;(manifest.artifacts[0] as { contentFingerprint: string }).contentFingerprint = artifact.contentFingerprint
  await writeFile(join(caseRoot, artifactPath), `${JSON.stringify(artifact, null, 2)}\n`, 'utf8')
  const input = JSON.parse(await readFile(join(caseRoot, 'input.json'), 'utf8')) as MutableCaseInput
  ;(input.data as { profileArtifact: { contentFingerprint: string } }).profileArtifact.contentFingerprint =
    artifact.contentFingerprint
  manifest.input.fingerprint = computeAgentInputFingerprint(
    toSafeAgentInputSnapshot(input as unknown as AgentSkillInput),
  )
  await writeFile(join(caseRoot, 'input.json'), `${JSON.stringify(input, null, 2)}\n`, 'utf8')
  await writeFile(join(caseRoot, 'case.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return caseRoot
}

async function copyCaseWithUpstreamArtifactChange(
  caseName: string,
  artifactIndex: number,
  inputIdentityKey: 'marketBriefArtifact' | 'strategyArtifact',
  change: (payload: Record<string, unknown>) => void,
): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'guanlan-portable-upstream-conflict-'))
  roots.push(parent)
  const caseRoot = join(parent, 'case')
  await cp(fixtureCase(caseName), caseRoot, { recursive: true })
  const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as CaseManifestFile & MutableCaseManifest & {
    artifacts: Array<StoredArtifactFile & { path: string }>
  }
  const entry = manifest.artifacts[artifactIndex]!
  const artifactPath = entry.path
  const artifact = JSON.parse(await readFile(join(caseRoot, artifactPath), 'utf8')) as StoredArtifactFile
  const canonicalJson = structuredClone(artifact.canonicalJson)
  delete canonicalJson.fingerprint
  change(canonicalJson)
  const fingerprint = computeAgentCanonicalFingerprint(canonicalJson)
  canonicalJson.fingerprint = fingerprint
  artifact.fingerprint = fingerprint
  artifact.contentFingerprint = computeAgentCanonicalFingerprint(canonicalJson)
  artifact.canonicalJson = canonicalJson
  entry.fingerprint = artifact.fingerprint
  entry.contentFingerprint = artifact.contentFingerprint
  await writeFile(join(caseRoot, artifactPath), `${JSON.stringify(artifact, null, 2)}\n`, 'utf8')
  const input = JSON.parse(await readFile(join(caseRoot, 'input.json'), 'utf8')) as MutableCaseInput
  const identity = (input.data as Record<string, Record<string, unknown>>)[inputIdentityKey]
  identity.fingerprint = artifact.fingerprint
  identity.contentFingerprint = artifact.contentFingerprint
  manifest.input.fingerprint = computeAgentInputFingerprint(
    toSafeAgentInputSnapshot(input as unknown as AgentSkillInput),
  )
  await writeFile(join(caseRoot, 'input.json'), `${JSON.stringify(input, null, 2)}\n`, 'utf8')
  await writeFile(join(caseRoot, 'case.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return caseRoot
}

async function copyCaseWithPreparedArtifact(
  caseName: string,
  artifactIndex: number,
  inputIdentityKey: 'marketBriefArtifact' | 'strategyArtifact',
  prepared: StoredArtifactFile,
): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'guanlan-portable-composition-'))
  roots.push(parent)
  const caseRoot = join(parent, 'case')
  await cp(fixtureCase(caseName), caseRoot, { recursive: true })
  const manifest = JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as CaseManifestFile & MutableCaseManifest & {
    artifacts: Array<StoredArtifactFile & { path: string }>
  }
  const entry = manifest.artifacts[artifactIndex]!
  await writeFile(join(caseRoot, entry.path), `${JSON.stringify(prepared, null, 2)}\n`, 'utf8')
  entry.id = prepared.artifactId
  entry.artifactType = prepared.artifactType
  entry.schemaVersion = prepared.schemaVersion
  entry.version = prepared.version
  entry.fingerprint = prepared.fingerprint
  entry.contentFingerprint = prepared.contentFingerprint
  entry.tenantId = prepared.tenantId
  entry.entityId = prepared.entityId
  const input = JSON.parse(await readFile(join(caseRoot, 'input.json'), 'utf8')) as MutableCaseInput
  const identity = (input.data as Record<string, Record<string, unknown>>)[inputIdentityKey]
  identity.artifactId = prepared.artifactId
  identity.artifactType = prepared.artifactType
  identity.schemaVersion = prepared.schemaVersion
  identity.version = prepared.version
  identity.fingerprint = prepared.fingerprint
  identity.contentFingerprint = prepared.contentFingerprint
  identity.tenantId = prepared.tenantId
  identity.entityId = prepared.entityId
  manifest.input.fingerprint = computeAgentInputFingerprint(
    toSafeAgentInputSnapshot(input as unknown as AgentSkillInput),
  )
  await writeFile(join(caseRoot, 'input.json'), `${JSON.stringify(input, null, 2)}\n`, 'utf8')
  await writeFile(join(caseRoot, 'case.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return caseRoot
}

// --- In-memory prepare harness -----------------------------------------------
//
// These tests drive module.prepare directly with ports stubbed from the real
// golden case files, so tampered identity/payload variants can be exercised
// without weakening the file-mode fingerprint binding of the golden cases.

const OTHER_TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_PRODUCT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

interface StoredArtifactFile {
  artifactId: string
  artifactType: string
  schemaVersion: string
  version: string
  fingerprint: string
  contentFingerprint: string
  tenantId: string
  entityId: string
  canonicalJson: Record<string, unknown>
  evidenceIds: string[]
}

interface CaseManifestFile {
  artifacts: Array<{ id: string; path: string }>
  evidence: Array<{ id: string; path: string }>
}

interface CaseParts {
  input: AgentSkillInput
  profileArtifactId: string
  artifacts: Map<string, StoredArtifactFile>
  evidence: Map<string, AgentEvidenceRef>
}

async function loadCaseParts(caseName: string): Promise<CaseParts> {
  const root = fixtureCase(caseName)
  const input = JSON.parse(await readFile(join(root, 'input.json'), 'utf8')) as AgentSkillInput
  const manifest = JSON.parse(await readFile(join(root, 'case.json'), 'utf8')) as CaseManifestFile
  const artifacts = new Map<string, StoredArtifactFile>()
  for (const entry of manifest.artifacts) {
    const stored = JSON.parse(await readFile(join(root, entry.path), 'utf8')) as StoredArtifactFile
    artifacts.set(entry.id, stored)
  }
  const evidence = new Map<string, AgentEvidenceRef>()
  for (const entry of manifest.evidence) {
    evidence.set(entry.id, JSON.parse(await readFile(join(root, entry.path), 'utf8')) as AgentEvidenceRef)
  }
  return { input, profileArtifactId: manifest.artifacts[0]!.id, artifacts, evidence }
}

function stubPorts(parts: CaseParts, seenIdentities?: unknown[]): PortableReadPorts {
  return {
    readArtifact: (identity) => {
      seenIdentities?.push(structuredClone(identity))
      const found = parts.artifacts.get(identity.artifactId)
      if (!found) return Promise.reject(new Error(`undeclared artifact:${identity.artifactId}`))
      return Promise.resolve({
        identity: {
          artifactId: found.artifactId,
          artifactType: found.artifactType,
          schemaVersion: found.schemaVersion,
          version: found.version,
          fingerprint: found.fingerprint,
          contentFingerprint: found.contentFingerprint,
          tenantId: found.tenantId,
          entityId: found.entityId,
        },
        canonicalJson: structuredClone(found.canonicalJson),
        evidenceIds: found.evidenceIds,
      })
    },
    readEvidence: (evidenceId) => {
      const found = parts.evidence.get(evidenceId)
      if (!found) return Promise.reject(new Error(`undeclared evidence:${evidenceId}`))
      return Promise.resolve(structuredClone(found))
    },
    readSource: () => Promise.reject(new Error('unexpected readSource')),
    readProviderFixture: () => Promise.reject(new Error('unexpected readProviderFixture')),
  }
}

async function prepareCase(parts: CaseParts): Promise<PreparedAgentExecution> {
  return createGuanlanPortableModule().prepare(parts.input.context, parts.input, stubPorts(parts))
}

function preparedArtifactToStored(artifact: PreparedAgentExecution['artifacts'][number]): StoredArtifactFile {
  const canonical = artifact.canonicalJson as { tenantId?: string }
  return {
    artifactId: artifact.artifactId,
    artifactType: artifact.artifactType,
    schemaVersion: artifact.schemaVersion,
    version: artifact.version,
    fingerprint: artifact.fingerprint,
    contentFingerprint: computeAgentCanonicalFingerprint(artifact.canonicalJson),
    tenantId: canonical.tenantId ?? '11111111-1111-4111-8111-111111111111',
    entityId: artifact.entityId,
    canonicalJson: structuredClone(artifact.canonicalJson),
    evidenceIds: [...artifact.evidenceIds],
  }
}

interface ComposedDesign {
  parts: CaseParts
  input: AgentSkillInput
  marketBriefArtifactId: string
}

async function composeDesignInput(): Promise<ComposedDesign> {
  const parts = await loadCaseParts('research-completed')
  const research = await prepareCase(parts)
  const marketArtifact = research.artifacts[0]
  if (!marketArtifact) throw new Error('research did not prepare a market brief artifact')
  const stored = preparedArtifactToStored(marketArtifact)
  parts.artifacts.set(stored.artifactId, stored)
  const researchInput = parts.input.data as unknown as MutableResearchData
  const input = structuredClone(parts.input)
  input.data = {
    operation: 'design-buyer-search',
    productId: researchInput.productId,
    profileArtifact: structuredClone(researchInput.profileArtifact),
    marketBriefArtifact: {
      artifactId: stored.artifactId,
      artifactType: stored.artifactType,
      schemaVersion: stored.schemaVersion,
      version: stored.version,
      fingerprint: stored.fingerprint,
      contentFingerprint: stored.contentFingerprint,
      tenantId: stored.tenantId,
      entityId: stored.entityId,
    },
    targetBuyerSearchStrategyVersion: 'buyer-search-strategy/rev-A',
    policy: {
      maxResults: 250,
      maxProviderCalls: 12,
      maxCredits: 500,
      freshnessWindowDays: 30,
      requiredEvidenceTypes: ['PUBLIC_MARKET'],
      minimumEvidenceRefs: 1,
    },
    marketEvidence: structuredClone(researchInput.marketEvidence),
    evidenceRefs: structuredClone(researchInput.evidenceRefs),
  }
  return { parts, input, marketBriefArtifactId: stored.artifactId }
}

interface ComposedMonitor {
  parts: CaseParts
  input: AgentSkillInput
  strategyArtifactId: string
}

async function composeMonitorInput(): Promise<ComposedMonitor> {
  const composed = await composeDesignInput()
  const module = createGuanlanPortableModule()
  const design = await module.prepare(composed.input.context, composed.input, stubPorts(composed.parts))
  const strategyArtifact = design.artifacts[0]
  if (!strategyArtifact) throw new Error('design did not prepare a strategy artifact')
  const stored = preparedArtifactToStored(strategyArtifact)
  composed.parts.artifacts.set(stored.artifactId, stored)
  const designData = composed.input.data as unknown as {
    productId: string
    profileArtifact: Record<string, unknown>
    marketBriefArtifact: Record<string, unknown>
    marketEvidence: unknown[]
    evidenceRefs: AgentEvidenceRef[]
  }
  const input = structuredClone(composed.input)
  input.data = {
    operation: 'monitor-market-signals',
    productId: designData.productId,
    profileArtifact: structuredClone(designData.profileArtifact),
    marketBriefArtifact: structuredClone(designData.marketBriefArtifact),
    strategyArtifact: {
      artifactId: stored.artifactId,
      artifactType: stored.artifactType,
      schemaVersion: stored.schemaVersion,
      version: stored.version,
      fingerprint: stored.fingerprint,
      contentFingerprint: stored.contentFingerprint,
      tenantId: stored.tenantId,
      entityId: stored.entityId,
    },
    signals: [],
    materialityPolicy: { minimumScore: 0.7 },
    marketEvidence: structuredClone(designData.marketEvidence),
    evidenceRefs: structuredClone(designData.evidenceRefs),
  }
  return { parts: composed.parts, input, strategyArtifactId: stored.artifactId }
}

interface MutableResearchData {
  productId: string
  profileArtifact: {
    artifactId: string
    artifactType: string
    schemaVersion: string
    version: string
    fingerprint: string
    contentFingerprint: string
    tenantId: string
    entityId: string
  }
  targetMarketBriefVersion: string
  targetGeographies: string[]
  excludedGeographies: string[]
  observations: Array<Record<string, unknown>>
  marketEvidence: Array<{ id: string; evidenceType: string }>
  evidenceRefs: AgentEvidenceRef[]
}

function researchData(parts: CaseParts): MutableResearchData {
  return parts.input.data as unknown as MutableResearchData
}

function mutateStoredArtifact(parts: CaseParts, mutate: (artifact: StoredArtifactFile) => void): void {
  const artifact = structuredClone(parts.artifacts.get(parts.profileArtifactId)!)
  mutate(artifact)
  parts.artifacts.set(parts.profileArtifactId, artifact)
}

function refreshContentFingerprint(parts: CaseParts): void {
  // Keep the tampered artifact readable: the outer content fingerprint is
  // recomputed so the payload-level checks are what actually fire.
  mutateStoredArtifact(parts, (artifact) => {
    artifact.contentFingerprint = computeAgentCanonicalFingerprint(artifact.canonicalJson)
  })
  researchData(parts).profileArtifact.contentFingerprint =
    parts.artifacts.get(parts.profileArtifactId)!.contentFingerprint
}

const EV_PROFILE_SECOND_ID = 'e1000000-0000-4000-8000-000000000002'

/**
 * Coordinatedly adds a second profile evidence ref to the consumed artifact:
 * descriptor, full ref, nested profile dependency, recomputed native profile
 * fingerprint, and the matching declared evidence file. Everything stays
 * internally consistent so wrapper-level checks are what actually fire.
 */
function addSecondProfileEvidence(parts: CaseParts): void {
  const first = parts.evidence.get(EV_PROFILE_ID)!
  const secondRef = { ...first, id: EV_PROFILE_SECOND_ID }
  parts.evidence.set(EV_PROFILE_SECOND_ID, secondRef)
  // The rebuilt profile depends on the new evidence, so the Guanlan core input
  // closure must carry it as well (mirroring how the golden case carries the
  // first profile evidence ref).
  const data = researchData(parts)
  data.evidenceRefs.push(structuredClone(secondRef))
  const firstMetadata = data.marketEvidence.find((entry) => entry.id === EV_PROFILE_ID)
  if (firstMetadata) data.marketEvidence.push({ ...firstMetadata, id: EV_PROFILE_SECOND_ID })
  mutateStoredArtifact(parts, (artifact) => {
    const payload = artifact.canonicalJson as {
      evidence: Array<Record<string, unknown>>
      evidenceRefs: AgentEvidenceRef[]
      profileFingerprint: string
      profile: { evidenceRefs: string[]; profileFingerprint: string } & Record<string, unknown>
    }
    payload.evidence.push({ ...payload.evidence[0]!, id: EV_PROFILE_SECOND_ID })
    payload.evidenceRefs.push(structuredClone(secondRef))
    payload.profile.evidenceRefs = [...payload.profile.evidenceRefs, EV_PROFILE_SECOND_ID]
    const draft = { ...payload.profile, profileFingerprint: undefined }
    delete draft.profileFingerprint
    const rebuilt = createProductQualificationProfile(draft as unknown as ProductQualificationProfileDraft)
    payload.profile.profileFingerprint = rebuilt.profileFingerprint
    payload.profileFingerprint = rebuilt.profileFingerprint
    artifact.fingerprint = rebuilt.profileFingerprint
    artifact.evidenceIds = [EV_PROFILE_ID, EV_PROFILE_SECOND_ID]
  })
  const artifact = parts.artifacts.get(parts.profileArtifactId)!
  researchData(parts).profileArtifact.fingerprint = artifact.fingerprint
  ;(parts.input.context as unknown as { productProfileFingerprint: string }).productProfileFingerprint =
    artifact.fingerprint
  refreshContentFingerprint(parts)
}

function expectFailedWithoutOutputs(execution: PreparedAgentExecution, code: string): void {
  expect(execution.result.status).toBe('failed')
  expect(execution.artifacts).toEqual([])
  expect(execution.domainMutations).toEqual([])
  expect(execution.evidenceProjections).toEqual([])
  expect(execution.result.error?.code).toBe(code)
  expect(execution.result.error?.retryable).toBe(false)
}

describe('guanlan portable artifact identity binding', () => {
  it('reads the artifact through the exact full portable identity', async () => {
    const parts = await loadCaseParts('research-completed')
    const seen: unknown[] = []
    const execution = await createGuanlanPortableModule()
      .prepare(parts.input.context, parts.input, stubPorts(parts, seen))

    expect(execution.result.status).toBe('completed')
    expect(seen).toEqual([researchData(parts).profileArtifact])
  })

  it('rejects a wrong artifact type or schema version', async () => {
    const typed = await loadCaseParts('research-completed')
    researchData(typed).profileArtifact.artifactType = 'product_evidence_bundle'
    expectFailedWithoutOutputs(await prepareCase(typed), 'GUANLAN_PORTABLE_ARTIFACT_TYPE_MISMATCH')

    const versioned = await loadCaseParts('research-completed')
    researchData(versioned).profileArtifact.schemaVersion = 'xiwei-product-evidence-bundle/1'
    expectFailedWithoutOutputs(await prepareCase(versioned), 'GUANLAN_PORTABLE_ARTIFACT_TYPE_MISMATCH')
  })

  it('rejects cross-tenant and cross-product artifact identities', async () => {
    const otherTenant = await loadCaseParts('research-completed')
    researchData(otherTenant).profileArtifact.tenantId = OTHER_TENANT_ID
    expectFailedWithoutOutputs(await prepareCase(otherTenant), 'GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH')

    const otherProduct = await loadCaseParts('research-completed')
    researchData(otherProduct).profileArtifact.entityId = OTHER_PRODUCT_ID
    expectFailedWithoutOutputs(await prepareCase(otherProduct), 'GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH')
  })

  it('rejects version and native-fingerprint lineage drift against the run context', async () => {
    const versionDrift = await loadCaseParts('research-completed')
    researchData(versionDrift).profileArtifact.version = 'profile/999'
    expectFailedWithoutOutputs(await prepareCase(versionDrift), 'GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH')

    const fingerprintDrift = await loadCaseParts('research-completed')
    researchData(fingerprintDrift).profileArtifact.fingerprint = '0'.repeat(64)
    expectFailedWithoutOutputs(await prepareCase(fingerprintDrift), 'GUANLAN_PORTABLE_ARTIFACT_BINDING_MISMATCH')
  })

  it('rejects a stale outer content fingerprint', async () => {
    const parts = await loadCaseParts('research-completed')
    researchData(parts).profileArtifact.contentFingerprint = '1'.repeat(64)
    expectFailedWithoutOutputs(await prepareCase(parts), 'GUANLAN_PORTABLE_CONTENT_FINGERPRINT_MISMATCH')
  })
})

describe('guanlan portable design and monitor composition', () => {
  it('treats an explicit invocation Skill as authority over a conflicting valid operation', async () => {
    const monitor = await composeMonitorInput()
    const execution = await createGuanlanPortableModule().prepare(
      monitor.input.context,
      monitor.input,
      stubPorts(monitor.parts),
      { agentId: 'guanlan', skillId: 'guanlan/design-buyer-search' },
    )
    expect(execution.result.skillId).toBe('guanlan/design-buyer-search')
    expect(execution.result.status).toBe('failed')
    expect(execution.result.error?.code).toBe('GUANLAN_PORTABLE_INPUT_INVALID')
    expect(execution.artifacts).toEqual([])
    expect(execution.domainMutations).toEqual([])
    expect(execution.evidenceProjections).toEqual([])
  })

  it('composes research output into design with one strategy artifact, mutation, projection, and handoff', async () => {
    const composed = await composeDesignInput()
    const execution = await createGuanlanPortableModule().prepare(
      composed.input.context,
      composed.input,
      stubPorts(composed.parts),
    )
    expect(execution.result.status).toBe('completed')
    expect(execution.result.skillId).toBe('guanlan/design-buyer-search')
    expect(execution.artifacts).toHaveLength(1)
    expect(execution.domainMutations).toHaveLength(1)
    expect(execution.evidenceProjections).toHaveLength(3)
    expect(execution.result.nextHandoffs).toEqual(['lieying/discover-buyers'])
    const strategy = (execution.result.data as { kind: 'strategy'; strategy: Record<string, unknown> }).strategy
    expect(strategy.version).toBe('buyer-search-strategy/rev-A')
    expect(execution.artifacts[0]!.version).toBe(strategy.version)
    expect(execution.domainMutations[0]!.fingerprint).toBe(strategy.fingerprint)
  })

  it('routes design review/stopped/failed to exact zero-output terminal cells', async () => {
    const review = await composeDesignInput()
    const reviewBrief = review.parts.artifacts.get(review.marketBriefArtifactId)!
    const reviewPayload = reviewBrief.canonicalJson as Record<string, unknown>
    reviewPayload.exclusionRules = []
    reviewPayload.excludedGeographies = []
    delete reviewPayload.fingerprint
    reviewBrief.fingerprint = computeAgentCanonicalFingerprint(reviewPayload)
    reviewPayload.fingerprint = reviewBrief.fingerprint
    reviewBrief.contentFingerprint = computeAgentCanonicalFingerprint(reviewPayload)
    ;(review.input.data as Record<string, unknown>).marketBriefArtifact = {
      ...(review.input.data as Record<string, Record<string, unknown>>).marketBriefArtifact,
      fingerprint: reviewBrief.fingerprint,
      contentFingerprint: reviewBrief.contentFingerprint,
    }
    const reviewExecution = await createGuanlanPortableModule().prepare(review.input.context, review.input, stubPorts(review.parts))
    expect(reviewExecution.result.status).toBe('needs_review')
    expect(reviewExecution.artifacts).toEqual([])
    expect(reviewExecution.domainMutations).toEqual([])
    expect(reviewExecution.result.nextHandoffs).toEqual([])

    const stopped = await composeDesignInput()
    ;((stopped.input.data as Record<string, unknown>).policy as Record<string, unknown>).maxResults = 100_001
    const stoppedExecution = await createGuanlanPortableModule().prepare(stopped.input.context, stopped.input, stubPorts(stopped.parts))
    expect(stoppedExecution.result.status).toBe('stopped')
    expect(stoppedExecution.artifacts).toEqual([])
    expect(stoppedExecution.domainMutations).toEqual([])
    expect(stoppedExecution.evidenceProjections).toEqual([])

    const failed = await composeDesignInput()
    ;(failed.input.data as Record<string, unknown>).targetBuyerSearchStrategyVersion = ' buyer-search-strategy/rev-A'
    const failedExecution = await createGuanlanPortableModule().prepare(failed.input.context, failed.input, stubPorts(failed.parts))
    expect(failedExecution.result.status).toBe('failed')
    expect(failedExecution.artifacts).toEqual([])
    expect(failedExecution.domainMutations).toEqual([])
    expect(failedExecution.evidenceProjections).toEqual([])
  })

  it('composes design output into monitor receipt and material-change proposal cells', async () => {
    const noChange = await composeMonitorInput()
    const noChangeExecution = await createGuanlanPortableModule().prepare(
      noChange.input.context,
      noChange.input,
      stubPorts(noChange.parts),
    )
    expect(noChangeExecution.result.status).toBe('completed')
    expect(noChangeExecution.result.data).toEqual({ kind: 'no_material_change', proposal: null })
    expect(noChangeExecution.artifacts).toEqual([])
    expect(noChangeExecution.domainMutations).toEqual([])
    expect(noChangeExecution.result.nextHandoffs).toEqual([])

    const changed = await composeMonitorInput()
    ;(changed.input.data as Record<string, unknown>).signals = [{
      id: 'signal-material',
      signalType: 'demand',
      state: 'CONFIRMED',
      score: 0.95,
      baselineScore: 0.1,
      statement: 'Demand shifted materially in the target segment.',
      evidenceRefs: [EV_MARKET_DE_ID],
      observedAt: changed.input.context.asOf,
    }]
    const changedExecution = await createGuanlanPortableModule().prepare(changed.input.context, changed.input, stubPorts(changed.parts))
    expect(changedExecution.result.status).toBe('needs_review')
    expect(changedExecution.artifacts).toHaveLength(1)
    expect(changedExecution.domainMutations).toEqual([])
    expect(changedExecution.result.nextHandoffs).toEqual(['guanlan/design-buyer-search', 'fupan/propose-recalibration'])
    const proposal = (changedExecution.result.data as { kind: 'market_signal_change_proposal'; proposal: Record<string, unknown> }).proposal
    expect(changedExecution.artifacts[0]!.artifactType).toBe('market_signal_change_proposal')
    expect(changedExecution.artifacts[0]!.canonicalJson).toEqual(proposal)
    expect(changedExecution.artifacts[0]!.evidenceIds).toEqual([EV_MARKET_DE_ID])
  })

  it('routes monitor stale and malformed signal cells to stopped and failed with no outputs', async () => {
    const stopped = await composeMonitorInput()
    ;(stopped.input.data as Record<string, unknown>).signals = [{
      id: 'signal-stale',
      signalType: 'demand',
      state: 'STALE',
      score: 0.9,
      baselineScore: 0.1,
      statement: 'Expired signal.',
      evidenceRefs: [EV_MARKET_DE_ID],
      observedAt: stopped.input.context.asOf,
    }]
    const stoppedExecution = await createGuanlanPortableModule().prepare(stopped.input.context, stopped.input, stubPorts(stopped.parts))
    expect(stoppedExecution.result.status).toBe('stopped')
    expect(stoppedExecution.artifacts).toEqual([])
    expect(stoppedExecution.domainMutations).toEqual([])
    expect(stoppedExecution.evidenceProjections).toEqual([])

    const failed = await composeMonitorInput()
    ;(failed.input.data as Record<string, unknown>).signals = [{
      id: 'signal-duplicate',
      signalType: 'demand',
      state: 'CONFIRMED',
      score: 0.9,
      baselineScore: 0.1,
      statement: 'Duplicate evidence closure must fail.',
      evidenceRefs: [EV_MARKET_DE_ID, EV_MARKET_DE_ID],
      observedAt: failed.input.context.asOf,
    }]
    const failedExecution = await createGuanlanPortableModule().prepare(failed.input.context, failed.input, stubPorts(failed.parts))
    expect(failedExecution.result.status).toBe('failed')
    expect(failedExecution.artifacts).toEqual([])
    expect(failedExecution.domainMutations).toEqual([])
    expect(failedExecution.evidenceProjections).toEqual([])
  })
})

describe('guanlan portable design and monitor File cases', () => {
  it.each([
    ['design-completed', 'guanlan/design-buyer-search', 'completed', 1, 1, 3],
    ['design-needs-review', 'guanlan/design-buyer-search', 'needs_review', 0, 0, 3],
    ['design-stopped', 'guanlan/design-buyer-search', 'stopped', 0, 0, 0],
    ['design-failed', 'guanlan/design-buyer-search', 'failed', 0, 0, 0],
    ['monitor-completed', 'guanlan/monitor-market-signals', 'completed', 0, 0, 3],
    ['monitor-needs-review', 'guanlan/monitor-market-signals', 'needs_review', 1, 0, 3],
    ['monitor-stopped', 'guanlan/monitor-market-signals', 'stopped', 0, 0, 0],
    ['monitor-failed', 'guanlan/monitor-market-signals', 'failed', 0, 0, 0],
  ] as const)('runs the real File case %s through the shared runner with exact terminal counts', async (caseName, skillId, status, artifactCount, domainCount, evidenceCount) => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase(fixtureCase(caseName), outputRoot)
    expect(run.skillId).toBe(skillId)
    expect(run.status).toBe(status)
    expect(run.outputPaths.artifacts).toHaveLength(artifactCount)
    expect(run.outputPaths.domain).toHaveLength(domainCount)
    expect(run.outputPaths.evidence).toHaveLength(evidenceCount)
    const result = await readResult(outputRoot, run)
    expect(result.status).toBe(status)
    if (status === 'stopped' || status === 'failed') {
      expect(result.nextHandoffs).toEqual([])
      expect(result.evidenceRefs).toEqual([])
    }
  })

  it.each([
    ['design-completed', 'guanlan/design-buyer-search'],
    ['monitor-completed', 'guanlan/monitor-market-signals'],
  ] as const)('safe-fails a File case with missing marketEvidence under the requested Skill %s', async (caseName, skillId) => {
    const changed = await copyCaseWithInputChange(caseName, (input) => {
      delete input.data.marketEvidence
    })
    const outputRoot = await freshOutputRoot()
    const run = await runCase(changed, outputRoot)
    expect(run.skillId).toBe(skillId)
    expect(run.status).toBe('failed')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)
    const result = await readResult(outputRoot, run)
    expect(result.skillId).toBe(skillId)
    expect(result.error?.code).toBe('GUANLAN_PORTABLE_INPUT_INVALID')
  })

  it.each([
    ['design-completed', 'guanlan/design-buyer-search', 'unknown-operation'],
    ['design-completed', 'guanlan/design-buyer-search', undefined],
    ['monitor-completed', 'guanlan/monitor-market-signals', 'unknown-operation'],
    ['monitor-completed', 'guanlan/monitor-market-signals', undefined],
  ] as const)('uses the File case requested Skill for malformed operation %s', async (caseName, skillId, operation) => {
    const changed = await copyCaseWithInputChange(caseName, (input) => {
      if (operation === undefined) delete input.data.operation
      else input.data.operation = operation
    })
    const outputRoot = await freshOutputRoot()
    const run = await runCase(changed, outputRoot)
    expect(run.skillId).toBe(skillId)
    expect(run.status).toBe('failed')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)
    const result = await readResult(outputRoot, run)
    expect(result.skillId).toBe(skillId)
    expect(result.error?.code).toBe('GUANLAN_PORTABLE_INPUT_INVALID')
  })

  it('replays a design completed File case byte-identically', async () => {
    const outputRoot = await freshOutputRoot()
    const first = await runCase(fixtureCase('design-completed'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))
    const second = await runCase(fixtureCase('design-completed'), outputRoot)
    expect(second).toEqual({ ...first, replayed: true })
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('replays a monitor material-change File case byte-identically', async () => {
    const outputRoot = await freshOutputRoot()
    const first = await runCase(fixtureCase('monitor-needs-review'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))
    const second = await runCase(fixtureCase('monitor-needs-review'), outputRoot)
    expect(second).toEqual({ ...first, replayed: true })
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('conflicts when a design File case changes its explicit strategy version under the same output identity', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase(fixtureCase('design-completed'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))
    const changed = await copyCaseWithInputChange('design-completed', (input) => {
      ;(input.data as { targetBuyerSearchStrategyVersion: string }).targetBuyerSearchStrategyVersion = 'buyer-search-strategy/rev-B'
    })
    await expect(runCase(changed, outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('conflicts when a monitor File case changes the upstream strategy canonical payload', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase(fixtureCase('monitor-completed'), outputRoot)
    const committed = await readFile(join(outputRoot, 'run.json'))
    const changed = await copyCaseWithUpstreamArtifactChange('monitor-completed', 2, 'strategyArtifact', (payload) => {
      const rules = payload.inclusionRules as string[]
      payload.inclusionRules = [...rules, 'preserve-the-upstream-lineage']
    })
    await expect(runCase(changed, outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(join(outputRoot, 'run.json'))).toEqual(committed)
  })

  it('composes research and design Prepared artifacts through real File cases before running monitor', async () => {
    const researchOutput = await freshOutputRoot()
    const researchRun = await runCase(fixtureCase('research-completed'), researchOutput)
    const researchArtifact = await readOutputJson(researchOutput, researchRun.outputPaths.artifacts[0]!) as unknown as StoredArtifactFile
    const designCase = await copyCaseWithPreparedArtifact('design-completed', 1, 'marketBriefArtifact', researchArtifact)
    const designOutput = await freshOutputRoot()
    const designRun = await runCase(designCase, designOutput)
    expect(designRun.status).toBe('completed')
    const designArtifact = await readOutputJson(designOutput, designRun.outputPaths.artifacts[0]!) as unknown as StoredArtifactFile
    const monitorCase = await copyCaseWithPreparedArtifact('monitor-completed', 2, 'strategyArtifact', designArtifact)
    const monitorOutput = await freshOutputRoot()
    const monitorRun = await runCase(monitorCase, monitorOutput)
    expect(monitorRun.status).toBe('completed')
    expect(monitorRun.outputPaths.artifacts).toHaveLength(0)
    expect(monitorRun.outputPaths.domain).toHaveLength(0)
  })
})

describe('guanlan portable payload verification', () => {
  it('rejects payload scope drift hidden behind a recomputed content fingerprint', async () => {
    const parts = await loadCaseParts('research-completed')
    mutateStoredArtifact(parts, (artifact) => {
      artifact.canonicalJson['tenantId'] = OTHER_TENANT_ID
    })
    refreshContentFingerprint(parts)
    expectFailedWithoutOutputs(await prepareCase(parts), 'GUANLAN_PORTABLE_ARTIFACT_PAYLOAD_INVALID')
  })

  it('rejects a malformed nested profile instead of trusting the wrapper', async () => {
    const parts = await loadCaseParts('research-completed')
    mutateStoredArtifact(parts, (artifact) => {
      artifact.canonicalJson['profile'] = {}
    })
    refreshContentFingerprint(parts)
    expectFailedWithoutOutputs(await prepareCase(parts), 'GUANLAN_PORTABLE_ARTIFACT_PAYLOAD_INVALID')
  })

  it('rejects payload lineage drift against the declared identity', async () => {
    const parts = await loadCaseParts('research-completed')
    mutateStoredArtifact(parts, (artifact) => {
      const payload = artifact.canonicalJson as { profileVersion: string }
      payload.profileVersion = 'profile/999'
      ;(payload as unknown as { profile: { profileVersion: string } }).profile.profileVersion = 'profile/999'
    })
    refreshContentFingerprint(parts)
    expectFailedWithoutOutputs(await prepareCase(parts), 'GUANLAN_PORTABLE_PAYLOAD_BINDING_MISMATCH')
  })

  it('catches native-binding tamper through the canonical profile fingerprint recompute', async () => {
    const parts = await loadCaseParts('research-completed')
    mutateStoredArtifact(parts, (artifact) => {
      const payload = artifact.canonicalJson as {
        profile: { identity: { canonicalName: { value: string } } }
      }
      payload.profile.identity.canonicalName.value = 'Aurora 9000 Tampered'
    })
    refreshContentFingerprint(parts)
    expectFailedWithoutOutputs(await prepareCase(parts), 'GUANLAN_PORTABLE_PROFILE_FINGERPRINT_MISMATCH')
  })

  it('fails closed when declared evidence drifts from an input-carried ref', async () => {
    const parts = await loadCaseParts('research-completed')
    const declared = parts.evidence.get(EV_MARKET_DE_ID)!
    parts.evidence.set(EV_MARKET_DE_ID, { ...declared, claim: 'A drifted synthetic claim.' })
    expectFailedWithoutOutputs(await prepareCase(parts), 'GUANLAN_PORTABLE_EVIDENCE_CONTENT_MISMATCH')
  })

  it('rethrows undeclared evidence as a case-integrity error instead of a business failure', async () => {
    const parts = await loadCaseParts('research-completed')
    parts.evidence.delete(EV_MARKET_DE_ID)
    await expect(prepareCase(parts)).rejects.toThrow(/undeclared evidence/)
  })
})

// --- Resolved artifact boundary ------------------------------------------------
//
// The shared read port returns a three-layer resolved artifact: identity,
// canonicalJson, and wrapper evidenceIds. The adapter validates all three
// layers itself instead of trusting the reader implementation.

function tamperedReadPorts(
  parts: CaseParts,
  tamper: (resolved: PortableResolvedArtifact) => PortableResolvedArtifact,
): PortableReadPorts {
  const base = stubPorts(parts)
  return { ...base, readArtifact: async (identity) => tamper(await base.readArtifact(identity)) }
}

async function prepareWithPorts(
  parts: CaseParts,
  ports: PortableReadPorts,
  input: AgentSkillInput = parts.input,
): Promise<PreparedAgentExecution> {
  return createGuanlanPortableModule().prepare(input.context, input, ports)
}

describe('guanlan portable resolved artifact boundary', () => {
  it('requires the returned identity to equal the requested full identity', async () => {
    const drift: Record<string, string> = {
      artifactId: 'xiwei-profile-ref-forged',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'profile/999',
      fingerprint: '0'.repeat(64),
      contentFingerprint: '1'.repeat(64),
      tenantId: OTHER_TENANT_ID,
      entityId: OTHER_PRODUCT_ID,
    }
    for (const field of Object.keys(drift)) {
      const parts = await loadCaseParts('research-completed')
      const execution = await prepareWithPorts(parts, tamperedReadPorts(parts, (resolved) => ({
        ...resolved,
        identity: { ...resolved.identity, [field]: drift[field] },
      })))
      expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_ARTIFACT_IDENTITY_MISMATCH')
    }
  })

  it('rejects empty, extra, or duplicate wrapper evidenceIds against the payload closure', async () => {
    const empty = await loadCaseParts('research-completed')
    expectFailedWithoutOutputs(
      await prepareWithPorts(empty, tamperedReadPorts(empty, (resolved) => ({ ...resolved, evidenceIds: [] }))),
      'GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH',
    )

    const extra = await loadCaseParts('research-completed')
    expectFailedWithoutOutputs(
      await prepareWithPorts(extra, tamperedReadPorts(extra, (resolved) => ({
        ...resolved,
        evidenceIds: [...resolved.evidenceIds, EV_PROFILE_SECOND_ID],
      }))),
      'GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH',
    )

    const duplicate = await loadCaseParts('research-completed')
    expectFailedWithoutOutputs(
      await prepareWithPorts(duplicate, tamperedReadPorts(duplicate, (resolved) => ({
        ...resolved,
        evidenceIds: [...resolved.evidenceIds, EV_PROFILE_ID],
      }))),
      'GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH',
    )
  })

  it('rejects reordered wrapper evidenceIds against a two-evidence payload closure', async () => {
    const control = await loadCaseParts('research-completed')
    addSecondProfileEvidence(control)
    const controlExecution = await prepareCase(control)
    expect(controlExecution.result.status).toBe('completed')
    expect(controlExecution.artifacts).toHaveLength(1)

    const reordered = await loadCaseParts('research-completed')
    addSecondProfileEvidence(reordered)
    const execution = await prepareWithPorts(reordered, tamperedReadPorts(reordered, (resolved) => ({
      ...resolved,
      evidenceIds: [...resolved.evidenceIds].reverse(),
    })))
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH')
  })

  it.each([
    'artifactId',
    'artifactType',
    'schemaVersion',
    'version',
    'fingerprint',
    'tenantId',
    'entityId',
    'contentFingerprint',
  ] as const)('rejects a returned market brief identity drift in field %s', async (field) => {
    const composed = await composeDesignInput()
    const execution = await prepareWithPorts(composed.parts, tamperedReadPorts(composed.parts, (resolved) => {
      if (resolved.identity.artifactType !== 'market_brief') return resolved
      return { ...resolved, identity: { ...resolved.identity, [field]: field === 'contentFingerprint' ? '1'.repeat(64) : 'tampered-brief' } }
    }), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_MARKET_BRIEF_ARTIFACT_IDENTITY_MISMATCH')
  })

  it.each([
    'artifactId',
    'artifactType',
    'schemaVersion',
    'version',
    'fingerprint',
    'tenantId',
    'entityId',
    'contentFingerprint',
  ] as const)('rejects a returned buyer strategy identity drift in field %s', async (field) => {
    const composed = await composeMonitorInput()
    const execution = await prepareWithPorts(composed.parts, tamperedReadPorts(composed.parts, (resolved) => {
      if (resolved.identity.artifactType !== 'buyer_search_strategy') return resolved
      return { ...resolved, identity: { ...resolved.identity, [field]: field === 'contentFingerprint' ? '1'.repeat(64) : 'tampered-strategy' } }
    }), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_STRATEGY_ARTIFACT_IDENTITY_MISMATCH')
  })

  it('rejects a stale requested market brief content fingerprint before trusting the read port', async () => {
    const composed = await composeDesignInput()
    ;(composed.input.data as { marketBriefArtifact: { contentFingerprint: string } }).marketBriefArtifact.contentFingerprint = '1'.repeat(64)
    const execution = await prepareWithPorts(composed.parts, stubPorts(composed.parts), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_MARKET_BRIEF_CONTENT_FINGERPRINT_MISMATCH')
  })

  it('rejects a stale requested buyer strategy content fingerprint before trusting the read port', async () => {
    const composed = await composeMonitorInput()
    ;(composed.input.data as { strategyArtifact: { contentFingerprint: string } }).strategyArtifact.contentFingerprint = '1'.repeat(64)
    const execution = await prepareWithPorts(composed.parts, stubPorts(composed.parts), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_STRATEGY_CONTENT_FINGERPRINT_MISMATCH')
  })

  it.each([
    ['empty', () => []],
    ['extra', (ids: readonly string[]) => [...ids, EV_PROFILE_SECOND_ID]],
    ['duplicate', (ids: readonly string[]) => [...ids, ids[0]!]],
    ['unsorted', (ids: readonly string[]) => [...ids].reverse()],
  ] as const)('rejects %s wrapper evidenceIds for a returned market brief', async (_name, mutate) => {
    const composed = await composeDesignInput()
    const execution = await prepareWithPorts(composed.parts, tamperedReadPorts(composed.parts, (resolved) => {
      if (resolved.identity.artifactType !== 'market_brief') return resolved
      return { ...resolved, evidenceIds: mutate(resolved.evidenceIds) }
    }), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH')
  })

  it.each([
    ['empty', () => []],
    ['extra', (ids: readonly string[]) => [...ids, EV_PROFILE_SECOND_ID]],
    ['duplicate', (ids: readonly string[]) => [...ids, ids[0]!]],
    ['unsorted', (ids: readonly string[]) => [...ids].reverse()],
  ] as const)('rejects %s wrapper evidenceIds for a returned buyer strategy', async (_name, mutate) => {
    const composed = await composeMonitorInput()
    const execution = await prepareWithPorts(composed.parts, tamperedReadPorts(composed.parts, (resolved) => {
      if (resolved.identity.artifactType !== 'buyer_search_strategy') return resolved
      return { ...resolved, evidenceIds: mutate(resolved.evidenceIds) }
    }), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_ARTIFACT_EVIDENCE_IDS_MISMATCH')
  })

  it('rejects native fingerprint tamper for a returned market brief', async () => {
    const composed = await composeDesignInput()
    const original = composed.parts.artifacts.get(composed.marketBriefArtifactId)!
    const canonicalJson = { ...original.canonicalJson, fingerprint: '0'.repeat(64) }
    const contentFingerprint = computeAgentCanonicalFingerprint(canonicalJson)
    ;(composed.input.data as { marketBriefArtifact: { contentFingerprint: string } }).marketBriefArtifact.contentFingerprint = contentFingerprint
    const execution = await prepareWithPorts(composed.parts, tamperedReadPorts(composed.parts, (resolved) => {
      if (resolved.identity.artifactType !== 'market_brief') return resolved
      return {
        ...resolved,
        identity: { ...resolved.identity, contentFingerprint },
        canonicalJson,
      }
    }), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_MARKET_BRIEF_FINGERPRINT_MISMATCH')
  })

  it('rejects native fingerprint tamper for a returned buyer strategy', async () => {
    const composed = await composeMonitorInput()
    const original = composed.parts.artifacts.get(composed.strategyArtifactId)!
    const canonicalJson = { ...original.canonicalJson, fingerprint: '0'.repeat(64) }
    const contentFingerprint = computeAgentCanonicalFingerprint(canonicalJson)
    ;(composed.input.data as { strategyArtifact: { contentFingerprint: string } }).strategyArtifact.contentFingerprint = contentFingerprint
    const execution = await prepareWithPorts(composed.parts, tamperedReadPorts(composed.parts, (resolved) => {
      if (resolved.identity.artifactType !== 'buyer_search_strategy') return resolved
      return {
        ...resolved,
        identity: { ...resolved.identity, contentFingerprint },
        canonicalJson,
      }
    }), composed.input)
    expectFailedWithoutOutputs(execution, 'GUANLAN_PORTABLE_STRATEGY_FINGERPRINT_MISMATCH')
  })
})

// --- Deterministic ordering ---------------------------------------------------

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function renameMarketEvidence(parts: CaseParts, renames: Record<string, string>): void {
  const data = researchData(parts)
  for (const [oldId, newId] of Object.entries(renames)) {
    const declared = parts.evidence.get(oldId)!
    parts.evidence.delete(oldId)
    parts.evidence.set(newId, { ...declared, id: newId })
    for (const ref of data.evidenceRefs) {
      if (ref.id === oldId) (ref as { id: string }).id = newId
    }
    for (const observation of data.observations) {
      const refs = observation['evidenceRefs'] as string[] | undefined
      if (refs) observation['evidenceRefs'] = refs.map((id) => (id === oldId ? newId : id))
    }
    for (const entry of data.marketEvidence) {
      if (entry.id === oldId) entry.id = newId
    }
  }
}

describe('guanlan portable deterministic ordering', () => {
  it('produces a byte-identical prepared execution for reordered observations and evidence', async () => {
    const original = await prepareCase(await loadCaseParts('research-completed'))

    const reordered = await loadCaseParts('research-completed')
    const data = researchData(reordered)
    data.observations = [...data.observations].reverse()
    data.evidenceRefs = [...data.evidenceRefs].reverse()
    data.marketEvidence = [...data.marketEvidence].reverse()
    const reorderedExecution = await prepareCase(reordered)

    expect(reorderedExecution).toEqual(original)
  })

  it('orders evidence projections by UTF-16 code units for mixed-case ids', async () => {
    // Artifact/mutation evidenceIds are constrained to portable ASCII
    // identifiers by the shared runtime, so the ordering oracle uses
    // mixed-case ASCII ids (non-ASCII ordering is covered by the core).
    const run = async (reverse: boolean) => {
      const parts = await loadCaseParts('research-completed')
      renameMarketEvidence(parts, {
        [EV_MARKET_DE_ID]: 'ev-B',
        [EV_MARKET_NL_ID]: 'ev-a',
      })
      if (reverse) {
        const data = researchData(parts)
        data.evidenceRefs = [...data.evidenceRefs].reverse()
        data.observations = [...data.observations].reverse()
      }
      return prepareCase(parts)
    }
    const forward = await run(false)
    const backward = await run(true)

    expect(forward.result.status).toBe('completed')
    expect(backward).toEqual(forward)
    const projectionIds = forward.evidenceProjections.map((ref) => ref.id)
    expect(projectionIds).toEqual([...projectionIds].sort(compareUtf16))
    expect(projectionIds).toEqual([EV_PROFILE_ID, 'ev-B', 'ev-a'])
  })
})
