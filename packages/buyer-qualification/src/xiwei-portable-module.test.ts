import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { afterEach, describe, expect, it } from 'vitest'

import {
  canonicalizeXiweiProductEvidenceBundle,
  computeAgentCanonicalFingerprint,
  type AgentEvidenceRef,
  type AgentSkillInput,
} from '@aivoya/contracts'
import {
  PortableAgentModuleRegistry,
  PortableAgentRunner,
  runPortableAgentCli,
  type AgentPortableRun,
  type PortableReadPorts,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  XIWEI_PORTABLE_MODULE_VERSION,
  createXiweiPortableModule,
  mergeXiweiEvidenceRefs,
} from './xiwei-portable-module.js'

const FIXTURES_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '../test/fixtures/xiwei-portable',
)
const PREDECESSOR_PROFILE_VERSION_ID = '99999999-9999-4999-8999-999999999991'
// Fixed synthetic UUIDs bound to the logical evidence identities in the fixtures.
const EV_NAME_ID = 'e1000000-0000-4000-8000-000000000001'
const EV_CAPACITY_A_ID = 'e1000000-0000-4000-8000-000000000004'
const EV_CAPACITY_B_ID = 'e1000000-0000-4000-8000-000000000005'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function conformanceRegistry(): PortableAgentModuleRegistry {
  return new PortableAgentModuleRegistry([createXiweiPortableModule()])
}

async function freshOutputRoot(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'xiwei-portable-out-'))
  roots.push(parent)
  return join(parent, 'output')
}

async function runCase(caseName: string, outputRoot: string): Promise<AgentPortableRun> {
  return PortableAgentRunner.run({
    caseRoot: join(FIXTURES_ROOT, caseName),
    outputRoot,
    moduleRegistry: conformanceRegistry(),
  })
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
    telemetry: { modelVersion: string; promptVersion: string }
    error?: { code: string; message: string; retryable: boolean }
  }
}

describe('createXiweiPortableModule', () => {
  it('declares exactly the three Xiwei skills with a frozen module version', () => {
    const module = createXiweiPortableModule()
    expect(module.agentId).toBe('xiwei')
    expect(module.moduleVersion).toBe(XIWEI_PORTABLE_MODULE_VERSION)
    expect(module.moduleVersion).toBe('xiwei-portable-module/1')
    expect(module.skillIds).toEqual([
      'xiwei/extract-product-evidence',
      'xiwei/build-product-profile',
      'xiwei/refresh-product-profile',
    ])
  })
})

describe('xiwei portable golden cases', () => {
  it('completes extraction with a cited evidence bundle and intent-only handoff', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('extract-completed', outputRoot)

    expect(run.status).toBe('completed')
    expect(run.skillId).toBe('xiwei/extract-product-evidence')
    expect(run.outputPaths.artifacts).toHaveLength(1)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(2)

    const result = await readResult(outputRoot, run)
    expect(result.skillId).toBe('xiwei/extract-product-evidence')
    expect(result.nextHandoffs).toEqual(['xiwei/build-product-profile'])
    const artifactRef = result.data.artifact as Record<string, unknown>
    expect(artifactRef.artifactType).toBe('product_evidence_bundle')
    expect(artifactRef.schemaVersion).toBe('xiwei-product-evidence-bundle/1')
    expect(artifactRef.version).toBe('bundle/1')

    const artifact = await readOutputJson(outputRoot, run.outputPaths.artifacts[0]!)
    const canonicalJson = artifact.canonicalJson as Record<string, unknown>
    expect(artifact.artifactType).toBe('product_evidence_bundle')
    expect(canonicalJson.fingerprint).toBe(artifactRef.fingerprint)
    const facts = canonicalJson.facts as Record<string, { state: string; value?: unknown }>
    expect(facts['identity.canonicalName']).toMatchObject({ state: 'OBSERVED', value: 'Aurora 5000' })
    expect(facts['capabilities.oem']).toMatchObject({ state: 'OBSERVED', value: true })
    expect(facts['commercial.annualCapacity']!.state).toBe('UNKNOWN')

    const replayRoot = await freshOutputRoot()
    const replay = await runCase('extract-completed', replayRoot)
    expect(replay.semanticOutputFingerprint).toBe(run.semanticOutputFingerprint)
    expect(replay.inputFingerprint).toBe(run.inputFingerprint)
  })

  it('completes a build with a profile reference artifact and a domain mutation', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('build-completed', outputRoot)

    expect(run.status).toBe('completed')
    expect(run.outputPaths.artifacts).toHaveLength(1)
    expect(run.outputPaths.domain).toHaveLength(1)

    const result = await readResult(outputRoot, run)
    expect(result.nextHandoffs).toEqual(['guanlan/research-target-market'])
    const artifactRef = result.data.artifact as Record<string, unknown>
    expect(artifactRef.artifactType).toBe('product_qualification_profile_ref')
    expect(artifactRef.schemaVersion).toBe('product-qualification-profile-v2-2/1')
    expect(artifactRef.version).toBe('profile/2')

    const domain = await readOutputJson(outputRoot, run.outputPaths.domain[0]!)
    expect(domain.domainType).toBe('product-qualification-profile')
    expect(domain.version).toBe('profile/2')
    const domainJson = domain.canonicalJson as Record<string, unknown>
    expect(domainJson.profileVersion).toBe('profile/2')
    expect(domainJson.profileFingerprint).toBe(artifactRef.fingerprint)
    const profile = domainJson.profile as Record<string, unknown>
    const identity = profile.identity as Record<string, { state: string; value?: unknown }>
    expect(identity.canonicalName).toMatchObject({ state: 'OBSERVED', value: 'Aurora 5000' })
    const sourceBundles = domainJson.sourceBundles as Array<Record<string, unknown>>
    expect(sourceBundles.map((ref) => ref.artifactId)).toEqual(['xiwei-evidence-bundle-build-1'])

    const replayRoot = await freshOutputRoot()
    const replay = await runCase('build-completed', replayRoot)
    expect(replay.semanticOutputFingerprint).toBe(run.semanticOutputFingerprint)
  })

  it('completes a refresh with profile and diff artifacts plus predecessor lineage', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('refresh-completed', outputRoot)

    expect(run.status).toBe('completed')
    expect(run.outputPaths.artifacts).toHaveLength(2)
    expect(run.outputPaths.domain).toHaveLength(1)

    const result = await readResult(outputRoot, run)
    const artifactRef = result.data.artifact as Record<string, unknown>
    const diffRef = result.data.diff as Record<string, unknown>
    expect(artifactRef.artifactType).toBe('product_qualification_profile_ref')
    expect(diffRef.artifactType).toBe('product_profile_diff')

    const domain = await readOutputJson(outputRoot, run.outputPaths.domain[0]!)
    const domainJson = domain.canonicalJson as Record<string, unknown>
    const predecessor = domainJson.predecessor as Record<string, unknown>
    expect(predecessor.profileVersionId).toBe(PREDECESSOR_PROFILE_VERSION_ID)
    expect(predecessor.profileVersion).toBe('profile/1')
    expect(domainJson.profileVersion).toBe('profile/2')

    const diffArtifactPath = run.outputPaths.artifacts.find((path) => path !== run.outputPaths.artifacts[0])
    const artifacts = await Promise.all(
      run.outputPaths.artifacts.map((path) => readOutputJson(outputRoot, path)),
    )
    const diffArtifact = artifacts.find((artifact) => artifact.artifactType === 'product_profile_diff')
    expect(diffArtifact).toBeDefined()
    expect(diffArtifactPath).toBeDefined()
    const diffJson = diffArtifact!.canonicalJson as {
      predecessor: { profileVersionId: string }
      entries: Array<{ criterion: string; change: string }>
    }
    expect(diffJson.predecessor.profileVersionId).toBe(PREDECESSOR_PROFILE_VERSION_ID)
    const changes = new Map(diffJson.entries.map((entry) => [entry.criterion, entry.change]))
    expect(changes.get('markets.targetCountries')).toBe('ADDED')
    expect(changes.get('identity.canonicalName')).toBe('UNCHANGED')
  })

  it('routes a multi-bundle contradiction to needs_review with proposal and diff only', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('refresh-contradiction-review', outputRoot)

    expect(run.status).toBe('needs_review')
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.artifacts).toHaveLength(2)

    const result = await readResult(outputRoot, run)
    expect(result.nextHandoffs).toEqual([])
    expect(result.data.reviewReasons).toContain('CONTRADICTION_PRESENT:commercial.annualCapacity')
    const proposalRef = result.data.proposal as Record<string, unknown>
    expect(proposalRef.artifactType).toBe('product_profile_proposal')

    const artifacts = await Promise.all(
      run.outputPaths.artifacts.map((path) => readOutputJson(outputRoot, path)),
    )
    const proposal = artifacts.find((artifact) => artifact.artifactType === 'product_profile_proposal')
    const proposalJson = proposal!.canonicalJson as Record<string, unknown>
    expect(proposalJson.operation).toBe('refresh-product-profile')
    expect(proposalJson.sourceBundles).toHaveLength(2)
    const draft = proposalJson.draft as Record<string, unknown>
    const commercial = draft.commercial as Record<string, { state: string }>
    expect(commercial.annualCapacity!.state).toBe('CONTRADICTED')
  })

  it('routes a propose-only build to needs_review without a domain mutation', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('build-propose-only-review', outputRoot)

    expect(run.status).toBe('needs_review')
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.artifacts).toHaveLength(1)

    const result = await readResult(outputRoot, run)
    expect(result.data.reviewReasons).toContain('REVIEW_POLICY_PROPOSE_ONLY')
    expect(result.nextHandoffs).toEqual([])
    const artifact = await readOutputJson(outputRoot, run.outputPaths.artifacts[0]!)
    expect(artifact.artifactType).toBe('product_profile_proposal')
    expect((artifact.canonicalJson as Record<string, unknown>).operation).toBe('build-product-profile')
  })

  it('stops a build with insufficient evidence and writes no artifacts or mutations', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('build-insufficient-evidence-stopped', outputRoot)

    expect(run.status).toBe('stopped')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)

    const result = await readResult(outputRoot, run)
    expect(result.data.reasonCode).toBe('INSUFFICIENT_EVIDENCE')
    expect(result.nextHandoffs).toEqual([])
  })

  it('fails extraction safely with a sanitized non-retryable error and no artifacts', async () => {
    const outputRoot = await freshOutputRoot()
    const run = await runCase('extract-ungrounded-segment-failed', outputRoot)

    expect(run.status).toBe('failed')
    expect(run.outputPaths.artifacts).toHaveLength(0)
    expect(run.outputPaths.domain).toHaveLength(0)
    expect(run.outputPaths.evidence).toHaveLength(0)

    const result = await readResult(outputRoot, run)
    expect(result.data).toEqual({})
    expect(result.error).toBeDefined()
    expect(result.error!.code).toBe('XIWEI_UNGROUNDED_SEGMENT')
    expect(result.error!.retryable).toBe(false)
    expect(result.error!.message).not.toContain('prompt')
    expect(result.error!.message).not.toContain('authorization')
  })

  it('replays an exact run without rewriting committed output', async () => {
    const outputRoot = await freshOutputRoot()
    const first = await runCase('build-completed', outputRoot)
    const runPath = join(outputRoot, 'run.json')
    const committed = await readFile(runPath)

    const second = await runCase('build-completed', outputRoot)

    expect(second).toEqual({ ...first, replayed: true })
    expect(await readFile(runPath)).toEqual(committed)
  })

  it('conflicts when the same idempotency identity carries changed semantic input', async () => {
    const outputRoot = await freshOutputRoot()
    await runCase('build-completed', outputRoot)
    const runPath = join(outputRoot, 'run.json')
    const committed = await readFile(runPath)

    await expect(runCase('build-conflict-changed-input', outputRoot)).rejects.toThrow(/conflict/i)
    expect(await readFile(runPath)).toEqual(committed)
  })

  it('rejects a module selection mismatch through the shared CLI', async () => {
    const outputRoot = await freshOutputRoot()
    const stdout: string[] = []
    const stderr: string[] = []
    const exitCode = await runPortableAgentCli(
      ['--case', join(FIXTURES_ROOT, 'build-completed'), '--out', outputRoot, '--module', 'guanlan'],
      { stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) },
      { moduleRegistry: conformanceRegistry() },
    )

    expect(exitCode).toBe(3)
    const report = JSON.parse(stdout[0]!) as { status: string; code: string }
    expect(report.status).toBe('error')
    expect(report.code).toBe('module_selection_mismatch')
    expect(stderr[0]).toMatch(/module_selection_mismatch/)
  })

  it('keeps the default uninjected registry fail-closed with module_missing', async () => {
    const outputRoot = await freshOutputRoot()
    const stdout: string[] = []
    const exitCode = await runPortableAgentCli(
      ['--case', join(FIXTURES_ROOT, 'build-completed'), '--out', outputRoot, '--module', 'xiwei'],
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
      ['--case', join(FIXTURES_ROOT, 'build-completed'), '--out', outputRoot, '--module', 'xiwei'],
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
      agentId: 'xiwei',
      skillId: 'xiwei/build-product-profile',
      runStatus: 'completed',
      replayed: false,
    })
    const runJson = await readFile(join(outputRoot, 'run.json'), 'utf8')
    expect(runJson).not.toContain(outputRoot)
  })
})

// --- Acceptance corrections: in-memory prepare harness ---------------------
//
// These tests drive module.prepare directly with ports stubbed from the real
// golden case files, so tampered scope/identity variants can be exercised
// without weakening the file-mode fingerprint binding of the golden cases.

const OTHER_TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_PRODUCT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHER_PROFILE_VERSION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

interface CaseManifestFile {
  providerFixtures: Array<{ id: string; path: string }>
  evidence: Array<{ id: string; path: string }>
  sources?: Array<{ id: string; path: string }>
}

interface CaseParts {
  input: AgentSkillInput
  fixtures: Map<string, Record<string, unknown>>
  evidence: Map<string, AgentEvidenceRef>
  sources: Map<string, Buffer>
}

interface MutableBundleFixture {
  bundle: {
    tenantId: string
    productId: string
    evidenceRefs: Array<{ tenantId: string }>
  }
}

interface MutablePredecessorFixture {
  tenantId: string
  productId: string
  profileVersionId: string
  profileVersion: string
  profileFingerprint: string
  semanticFingerprint: string
}

async function loadCaseParts(caseName: string): Promise<CaseParts> {
  const root = join(FIXTURES_ROOT, caseName)
  const input = JSON.parse(await readFile(join(root, 'input.json'), 'utf8')) as AgentSkillInput
  const manifest = JSON.parse(await readFile(join(root, 'case.json'), 'utf8')) as CaseManifestFile
  const fixtures = new Map<string, Record<string, unknown>>()
  for (const entry of manifest.providerFixtures) {
    const stored = JSON.parse(await readFile(join(root, entry.path), 'utf8')) as {
      canonicalJson: Record<string, unknown>
    }
    fixtures.set(entry.id, stored.canonicalJson)
  }
  const evidence = new Map<string, AgentEvidenceRef>()
  for (const entry of manifest.evidence) {
    evidence.set(entry.id, JSON.parse(await readFile(join(root, entry.path), 'utf8')) as AgentEvidenceRef)
  }
  const sources = new Map<string, Buffer>()
  for (const entry of manifest.sources ?? []) {
    sources.set(entry.id, await readFile(join(root, entry.path)))
  }
  return { input, fixtures, evidence, sources }
}

function stubPorts(parts: CaseParts): PortableReadPorts {
  return {
    readArtifact: () => Promise.reject(new Error('unexpected readArtifact')),
    readEvidence: (evidenceId) => {
      const found = parts.evidence.get(evidenceId)
      if (!found) return Promise.reject(new Error(`undeclared evidence:${evidenceId}`))
      return Promise.resolve(structuredClone(found))
    },
    readSource: (sourceId) => {
      const found = parts.sources.get(sourceId)
      if (!found) return Promise.reject(new Error(`undeclared source:${sourceId}`))
      return Promise.resolve(Buffer.from(found))
    },
    readProviderFixture: (fixtureId) => {
      const found = parts.fixtures.get(fixtureId)
      if (!found) return Promise.reject(new Error(`undeclared fixture:${fixtureId}`))
      return Promise.resolve(structuredClone(found))
    },
  }
}

async function prepareCase(parts: CaseParts): Promise<PreparedAgentExecution> {
  return createXiweiPortableModule().prepare(parts.input.context, parts.input, stubPorts(parts))
}

function mutateBundleScope(
  parts: CaseParts,
  artifactId: string,
  scope: { tenantId?: string; productId?: string },
): void {
  const fixture = structuredClone(parts.fixtures.get(artifactId)!) as unknown as MutableBundleFixture
  if (scope.tenantId) {
    // Keep the mutated bundle internally consistent (the contract binds
    // embedded evidence to the bundle tenant) so it reaches the scope
    // boundary as a well-formed foreign-tenant bundle.
    fixture.bundle.tenantId = scope.tenantId
    for (const ref of fixture.bundle.evidenceRefs) ref.tenantId = scope.tenantId
  }
  if (scope.productId) fixture.bundle.productId = scope.productId
  parts.fixtures.set(artifactId, fixture as unknown as Record<string, unknown>)
}

function mutatePredecessorFixture(
  parts: CaseParts,
  mutate: (fixture: MutablePredecessorFixture) => void,
): void {
  const data = parts.input.data as { predecessor: { profileVersionId: string } }
  const fixture = structuredClone(
    parts.fixtures.get(data.predecessor.profileVersionId)!,
  ) as unknown as MutablePredecessorFixture
  mutate(fixture)
  parts.fixtures.set(data.predecessor.profileVersionId, fixture as unknown as Record<string, unknown>)
}

const RECALIBRATION_ARTIFACT_ID = 'xiwei-approved-recalibration-1'
const DEFAULT_RECALIBRATION_CONTENT = {
  proposal: 'Raise the minimum fleet-size threshold after held-out evaluation.',
  approvedBy: 'reviewer-1',
  approvedAt: '2026-08-12T10:00:00.000Z',
}

interface MutableRecalibrationFixture {
  tenantId: string
  productId: string
  artifactId: string
  version: string
  fingerprint: string
  recalibration: unknown
}

/**
 * Declares a recalibration store fixture plus the matching persisted input
 * reference, mirroring how the bundle and predecessor paths declare theirs.
 */
function declareRecalibration(
  parts: CaseParts,
  scope: { tenantId?: string; productId?: string } = {},
): void {
  const data = parts.input.data as Record<string, unknown> & { productId: string }
  const fingerprint = computeAgentCanonicalFingerprint(DEFAULT_RECALIBRATION_CONTENT)
  parts.fixtures.set(RECALIBRATION_ARTIFACT_ID, {
    adapterId: 'xiwei.recalibration-store/1',
    tenantId: scope.tenantId ?? parts.input.context.tenantId,
    productId: scope.productId ?? data.productId,
    artifactId: RECALIBRATION_ARTIFACT_ID,
    version: 'recalibration/1',
    fingerprint,
    recalibration: DEFAULT_RECALIBRATION_CONTENT,
  })
  data.approvedRecalibration = {
    artifactId: RECALIBRATION_ARTIFACT_ID,
    artifactType: 'approved_recalibration',
    schemaVersion: 'xiwei-approved-recalibration/1',
    version: 'recalibration/1',
    fingerprint,
    producer: {
      artifactRowId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      agentRunId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      agentSkillRunId: 'f0000000-0000-4000-8000-0000000000ff',
      contentFingerprint: fingerprint,
    },
  }
}

function expectFailedWithoutOutputs(execution: PreparedAgentExecution, code: string): void {
  expect(execution.result.status).toBe('failed')
  expect(execution.artifacts).toEqual([])
  expect(execution.domainMutations).toEqual([])
  expect(execution.evidenceProjections).toEqual([])
  expect(execution.result.error?.code).toBe(code)
  expect(execution.result.error?.retryable).toBe(false)
}

describe('xiwei portable scope binding', () => {
  it('rejects a build bundle bound to another tenant', async () => {
    const parts = await loadCaseParts('build-completed')
    const data = parts.input.data as { evidenceBundle: { artifactId: string } }
    mutateBundleScope(parts, data.evidenceBundle.artifactId, { tenantId: OTHER_TENANT_ID })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
  })

  it('rejects a build bundle bound to another product', async () => {
    const parts = await loadCaseParts('build-completed')
    const data = parts.input.data as { evidenceBundle: { artifactId: string } }
    mutateBundleScope(parts, data.evidenceBundle.artifactId, { productId: OTHER_PRODUCT_ID })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
  })

  it('rejects a refresh bundle bound to another tenant', async () => {
    const parts = await loadCaseParts('refresh-completed')
    const data = parts.input.data as { evidenceBundles: Array<{ artifactId: string }> }
    mutateBundleScope(parts, data.evidenceBundles[0]!.artifactId, { tenantId: OTHER_TENANT_ID })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
  })

  it('rejects a refresh bundle bound to another product', async () => {
    const parts = await loadCaseParts('refresh-completed')
    const data = parts.input.data as { evidenceBundles: Array<{ artifactId: string }> }
    mutateBundleScope(parts, data.evidenceBundles[0]!.artifactId, { productId: OTHER_PRODUCT_ID })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
  })

  it('rejects an extraction fixture whose sourceId is not the input ProductFile', async () => {
    const parts = await loadCaseParts('extract-completed')
    const data = parts.input.data as { parseJobId: string; productFileId: string }
    // The fixture points at another declared, readable source while the input
    // productFileId stays fixed on the oracle ProductFile identity.
    const otherSourceId = 'f0000000-0000-4000-8000-000000000077'
    const fixture = structuredClone(parts.fixtures.get(data.parseJobId)!)
    fixture['sourceId'] = otherSourceId
    parts.fixtures.set(data.parseJobId, fixture)
    parts.sources.set(otherSourceId, Buffer.from('Different synthetic source bytes.'))

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
  })

  const predecessorMutations: Array<[string, (fixture: MutablePredecessorFixture) => void]> = [
    ['tenantId', (fixture) => { fixture.tenantId = OTHER_TENANT_ID }],
    ['productId', (fixture) => { fixture.productId = OTHER_PRODUCT_ID }],
    ['profileVersionId', (fixture) => { fixture.profileVersionId = OTHER_PROFILE_VERSION_ID }],
    ['profileVersion', (fixture) => { fixture.profileVersion = 'profile/999' }],
    ['profileFingerprint', (fixture) => { fixture.profileFingerprint = '0'.repeat(64) }],
    ['semanticFingerprint', (fixture) => { fixture.semanticFingerprint = '1'.repeat(64) }],
  ]
  for (const [field, mutate] of predecessorMutations) {
    it(`rejects a predecessor fixture whose ${field} does not match the declared predecessor`, async () => {
      const parts = await loadCaseParts('refresh-completed')
      mutatePredecessorFixture(parts, mutate)

      expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
    })
  }

  it('rejects an approved recalibration bound to another tenant', async () => {
    const parts = await loadCaseParts('refresh-completed')
    declareRecalibration(parts, { tenantId: OTHER_TENANT_ID })

    const execution = await prepareCase(parts)
    expectFailedWithoutOutputs(execution, 'XIWEI_SCOPE_BINDING_MISMATCH')
    // The foreign artifact identity must not appear in any produced output.
    expect(JSON.stringify(execution)).not.toContain(RECALIBRATION_ARTIFACT_ID)
  })

  it('rejects an approved recalibration bound to another product', async () => {
    const parts = await loadCaseParts('refresh-completed')
    declareRecalibration(parts, { productId: OTHER_PRODUCT_ID })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
  })

  const recalibrationIdentityMutations: Array<[string, (fixture: MutableRecalibrationFixture) => void]> = [
    ['artifactId', (fixture) => { fixture.artifactId = 'xiwei-approved-recalibration-other' }],
    ['version', (fixture) => { fixture.version = 'recalibration/999' }],
    ['fingerprint', (fixture) => { fixture.fingerprint = '0'.repeat(64) }],
    ['recalibration', (fixture) => { fixture.recalibration = { proposal: 'drifted content' } }],
  ]
  for (const [field, mutate] of recalibrationIdentityMutations) {
    it(`rejects an approved recalibration whose ${field} does not match the declared reference`, async () => {
      const parts = await loadCaseParts('refresh-completed')
      declareRecalibration(parts)
      const fixture = parts.fixtures.get(RECALIBRATION_ARTIFACT_ID)! as unknown as MutableRecalibrationFixture
      mutate(fixture)

      expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_SCOPE_BINDING_MISMATCH')
    })
  }

  it('binds a same-tenant approved recalibration and carries only the producer-neutral reference', async () => {
    const parts = await loadCaseParts('refresh-completed')
    declareRecalibration(parts)

    const execution = await prepareCase(parts)
    expect(execution.result.status).toBe('needs_review')
    const proposal = execution.artifacts.find((artifact) => artifact.artifactType === 'product_profile_proposal')
    expect(proposal).toBeDefined()
    const lineage = proposal!.canonicalJson as { approvedRecalibration?: Record<string, unknown>; reviewReasons?: string[] }
    expect(lineage.reviewReasons).toContain('RECALIBRATION_CONTENT_UNAVAILABLE')
    expect(lineage.approvedRecalibration).toEqual({
      artifactId: RECALIBRATION_ARTIFACT_ID,
      artifactType: 'approved_recalibration',
      schemaVersion: 'xiwei-approved-recalibration/1',
      version: 'recalibration/1',
      fingerprint: computeAgentCanonicalFingerprint(DEFAULT_RECALIBRATION_CONTENT),
    })
  })
})

describe('xiwei portable evidence ordering', () => {
  it('fails closed without outputs when declared evidence drifts from an embedded ref', async () => {
    const parts = await loadCaseParts('refresh-completed')
    const declared = parts.evidence.get(EV_NAME_ID)!
    parts.evidence.set(EV_NAME_ID, { ...declared, claim: 'A drifted synthetic claim.' })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_EVIDENCE_CONTENT_MISMATCH')
  })

  it('produces an identical prepared execution when bundle inputs are reordered', async () => {
    const original = await prepareCase(await loadCaseParts('refresh-contradiction-review'))

    const reorderedParts = await loadCaseParts('refresh-contradiction-review')
    const data = reorderedParts.input.data as { evidenceBundles: unknown[] }
    data.evidenceBundles = [...data.evidenceBundles].reverse()
    const reordered = await prepareCase(reorderedParts)

    expect(reordered).toEqual(original)
  })
})

function testEvidenceRef(overrides: Partial<AgentEvidenceRef> = {}): AgentEvidenceRef {
  return {
    id: 'ev-x',
    tenantId: '11111111-1111-4111-8111-111111111111',
    referenceKind: 'knowledge_evidence',
    sourceType: 'tenant_document',
    sourceId: 'product-file-1',
    claim: 'A synthetic claim.',
    capturedAt: '2026-08-01T00:00:00.000Z',
    confidence: 0.9,
    ...overrides,
  }
}

describe('mergeXiweiEvidenceRefs', () => {
  it('deduplicates identical refs deterministically regardless of input order', () => {
    const other = testEvidenceRef({ id: 'ev-y', claim: 'Another synthetic claim.' })
    const forward = mergeXiweiEvidenceRefs([testEvidenceRef(), other, testEvidenceRef()])
    const backward = mergeXiweiEvidenceRefs([other, testEvidenceRef(), testEvidenceRef()])

    expect(forward.map((ref) => ref.id)).toEqual(['ev-x', 'ev-y'])
    expect(forward).toEqual(backward)
  })

  const conflictingContent: Array<[string, Partial<AgentEvidenceRef>]> = [
    ['referenceKind', { referenceKind: 'canonical_external' }],
    ['sourceType', { sourceType: 'public_web' }],
    ['sourceId', { sourceId: 'product-file-2' }],
    ['claim', { claim: 'A conflicting synthetic claim.' }],
    ['capturedAt', { capturedAt: '2026-08-02T00:00:00.000Z' }],
    ['observedAt', { observedAt: '2026-08-01T12:00:00.000Z' }],
    ['expiresAt', { expiresAt: '2027-08-01T00:00:00.000Z' }],
    ['confidence', { confidence: 0.5 }],
    ['critical', { critical: true }],
  ]
  for (const [field, overrides] of conflictingContent) {
    it(`fails closed when one evidence id carries a different ${field}`, () => {
      expect(() => mergeXiweiEvidenceRefs([testEvidenceRef(), testEvidenceRef(overrides)]))
        .toThrow(`XIWEI_EVIDENCE_IDENTITY_CONFLICT:ev-x`)
    })
  }

  it('rejects refs that fail AgentEvidenceRef validation', () => {
    expect(() => mergeXiweiEvidenceRefs([
      testEvidenceRef({ confidence: 1.5 }),
    ])).toThrow()
  })

  it('orders evidence ids by UTF-16 code units regardless of case or script', () => {
    const refs = [
      testEvidenceRef({ id: 'ev-a' }),
      testEvidenceRef({ id: 'ev-Z' }),
      testEvidenceRef({ id: 'ev-é' }),
      testEvidenceRef({ id: 'ev-z' }),
    ]
    const expected = ['ev-Z', 'ev-a', 'ev-z', 'ev-é']

    expect(mergeXiweiEvidenceRefs(refs).map((ref) => ref.id)).toEqual(expected)
    expect(mergeXiweiEvidenceRefs([refs[3]!, refs[1]!, refs[2]!, refs[0]!]).map((ref) => ref.id))
      .toEqual(expected)
  })
})

// --- Predecessor evidence closure ------------------------------------------

interface MutablePredecessorEvidenceFixture {
  evidence: Array<{ id: string; tenantId: string; referenceKind: string }>
  evidenceRefs: AgentEvidenceRef[]
  profile: {
    identity: Record<string, {
      state: string
      value?: unknown
      evidenceRefs: string[]
      reason: string
      derivation?: { ruleId: string; inputEvidenceRefs: string[] }
      contradiction?: { evidenceRefs: string[]; reason: string }
    }>
  }
}

function mutatePredecessorEvidence(
  parts: CaseParts,
  mutate: (fixture: MutablePredecessorEvidenceFixture) => void,
): void {
  const data = parts.input.data as { predecessor: { profileVersionId: string } }
  const fixture = structuredClone(
    parts.fixtures.get(data.predecessor.profileVersionId)!,
  ) as unknown as MutablePredecessorEvidenceFixture
  mutate(fixture)
  parts.fixtures.set(data.predecessor.profileVersionId, fixture as unknown as Record<string, unknown>)
}

describe('xiwei portable predecessor evidence closure', () => {
  it('fails closed when the predecessor full ref for a profile dependency is deleted', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => { fixture.evidenceRefs = [] })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when the predecessor carries an extra full ref', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => {
      fixture.evidenceRefs.push({ ...fixture.evidenceRefs[0]!, id: 'ev-extra' })
    })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when a descriptor for a profile dependency is missing', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => { fixture.evidence[0]!.id = 'ev-other' })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when the predecessor carries an extra descriptor', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => {
      fixture.evidence.push({ ...fixture.evidence[0]!, id: 'ev-extra' })
    })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when a derivation-only dependency lacks a descriptor and full ref', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => {
      // A contract-valid INFERRED fact whose derivation cites evidence the
      // predecessor fixture does not close over.
      fixture.profile.identity['aliases'] = {
        state: 'INFERRED',
        value: ['Aurora 5000 Industrial'],
        evidenceRefs: [],
        reason: 'A synthetic inferred alias.',
        derivation: {
          ruleId: 'rule/synthetic-1',
          inputEvidenceRefs: ['ev-derived'],
        },
      }
    })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when a contradiction-only dependency lacks a descriptor and full ref', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => {
      // A contract-valid CONTRADICTED fact whose contradiction cites evidence
      // the predecessor fixture does not close over.
      fixture.profile.identity['aliases'] = {
        state: 'CONTRADICTED',
        evidenceRefs: [],
        reason: 'A synthetic contradiction.',
        contradiction: {
          evidenceRefs: ['ev-contradiction'],
          reason: 'A synthetic contradiction dependency.',
        },
      }
    })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when a descriptor tenant differs from the run context', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => { fixture.evidence[0]!.tenantId = OTHER_TENANT_ID })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when a descriptor referenceKind does not map to its full ref kind', async () => {
    const parts = await loadCaseParts('refresh-completed')
    mutatePredecessorEvidence(parts, (fixture) => {
      fixture.evidence[0]!.referenceKind = 'CANONICAL_EXTERNAL'
    })

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('fails closed when a new bundle drifts from the predecessor on a shared evidence id', async () => {
    const parts = await loadCaseParts('refresh-completed')
    const data = parts.input.data as { evidenceBundles: Array<{ artifactId: string }> }
    const fixture = structuredClone(
      parts.fixtures.get(data.evidenceBundles[0]!.artifactId)!,
    ) as unknown as { bundle: { evidenceRefs: AgentEvidenceRef[] } }
    fixture.bundle.evidenceRefs.push({
      ...parts.evidence.get(EV_NAME_ID)!,
      claim: 'A drifted synthetic claim under a shared evidence id.',
    })
    parts.fixtures.set(
      data.evidenceBundles[0]!.artifactId,
      fixture as unknown as Record<string, unknown>,
    )

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_EVIDENCE_CONTENT_MISMATCH')
  })
})

// --- Deterministic UTF-16 ordering -----------------------------------------

function renameBundle(parts: CaseParts, oldId: string, newId: string): void {
  const data = parts.input.data as { evidenceBundles: Array<{ artifactId: string }> }
  for (const reference of data.evidenceBundles) {
    if (reference.artifactId === oldId) reference.artifactId = newId
  }
  const fixture = parts.fixtures.get(oldId)!
  parts.fixtures.delete(oldId)
  parts.fixtures.set(newId, fixture)
}

async function prepareTwoBundleRefresh(ids: [string, string], reverse: boolean) {
  const parts = await loadCaseParts('refresh-completed')
  const data = parts.input.data as {
    evidenceBundles: Array<{ artifactId: string } & Record<string, unknown>>
  }
  const originalId = data.evidenceBundles[0]!.artifactId
  parts.fixtures.set('xiwei-second-bundle', structuredClone(parts.fixtures.get(originalId)!))
  data.evidenceBundles.push({
    ...data.evidenceBundles[0]!,
    artifactId: 'xiwei-second-bundle',
    producer: structuredClone(data.evidenceBundles[0]!.producer),
  })
  renameBundle(parts, originalId, ids[0])
  renameBundle(parts, 'xiwei-second-bundle', ids[1])
  if (reverse) data.evidenceBundles = [...data.evidenceBundles].reverse()
  return prepareCase(parts)
}

function domainSourceBundleIds(execution: PreparedAgentExecution): string[] {
  const mutation = execution.domainMutations[0]!
  const sourceBundles = (mutation.canonicalJson as { sourceBundles: Array<{ artifactId: string }> })
    .sourceBundles
  return sourceBundles.map((reference) => reference.artifactId)
}

describe('xiwei portable deterministic ordering', () => {
  it('produces byte-identical output and UTF-16 order for mixed-case bundle ids', async () => {
    const ids: [string, string] = ['xiwei-evidence-bundle-B', 'xiwei-evidence-bundle-a']
    const forward = await prepareTwoBundleRefresh(ids, false)
    const backward = await prepareTwoBundleRefresh(ids, true)

    expect(forward.result.status).toBe('completed')
    expect(backward).toEqual(forward)
    expect(domainSourceBundleIds(forward)).toEqual([
      'xiwei-evidence-bundle-B',
      'xiwei-evidence-bundle-a',
    ])
  })

  it('produces byte-identical output and UTF-16 order for non-ASCII bundle ids', async () => {
    const ids: [string, string] = ['xiwei-evidence-bundle-é', 'xiwei-evidence-bundle-z']
    const forward = await prepareTwoBundleRefresh(ids, false)
    const backward = await prepareTwoBundleRefresh(ids, true)

    expect(forward.result.status).toBe('completed')
    expect(backward).toEqual(forward)
    expect(domainSourceBundleIds(forward)).toEqual([
      'xiwei-evidence-bundle-z',
      'xiwei-evidence-bundle-é',
    ])
  })
})

// --- Final boundary corrections ---------------------------------------------

interface MutableBundleEvidenceContent {
  fingerprint: string
  evidenceRefs: AgentEvidenceRef[]
  unstructuredEvidenceRefs: string[]
  facts: Record<string, {
    evidenceRefs: string[]
    derivation?: { inputEvidenceRefs: string[] }
    contradiction?: { evidenceRefs: string[] }
  }>
}

function recomputeBundleFingerprint(bundle: unknown): string {
  // The exact computation used by normalizeXiweiObservations and re-verified by
  // the pure assemblers.
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeXiweiProductEvidenceBundle(bundle)))
    .digest('hex')
}

function renameEvidenceIdEverywhere(parts: CaseParts, oldId: string, newId: string): void {
  const declared = parts.evidence.get(oldId)!
  parts.evidence.delete(oldId)
  parts.evidence.set(newId, { ...declared, id: newId })

  const data = parts.input.data as {
    evidenceBundles: Array<{ artifactId: string; fingerprint: string }>
  }
  for (const reference of data.evidenceBundles) {
    const fixture = structuredClone(parts.fixtures.get(reference.artifactId)!) as unknown as {
      bundle: MutableBundleEvidenceContent
    }
    for (const ref of fixture.bundle.evidenceRefs) {
      if (ref.id === oldId) ref.id = newId
    }
    fixture.bundle.unstructuredEvidenceRefs = fixture.bundle.unstructuredEvidenceRefs
      .map((id) => (id === oldId ? newId : id))
    for (const fact of Object.values(fixture.bundle.facts)) {
      fact.evidenceRefs = fact.evidenceRefs.map((id) => (id === oldId ? newId : id))
      if (fact.derivation) {
        fact.derivation.inputEvidenceRefs = fact.derivation.inputEvidenceRefs
          .map((id) => (id === oldId ? newId : id))
      }
      if (fact.contradiction) {
        fact.contradiction.evidenceRefs = fact.contradiction.evidenceRefs
          .map((id) => (id === oldId ? newId : id))
      }
    }
    const fingerprint = recomputeBundleFingerprint(fixture.bundle)
    fixture.bundle.fingerprint = fingerprint
    reference.fingerprint = fingerprint
    parts.fixtures.set(reference.artifactId, fixture as unknown as Record<string, unknown>)
  }
}

function compareUtf16(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

describe('xiwei portable final boundary corrections', () => {
  it('fails closed on a foreign-tenant predecessor full ref even when the pure decision stops', async () => {
    const parts = await loadCaseParts('refresh-completed')
    const declared = parts.evidence.get(EV_NAME_ID)!
    parts.evidence.set(EV_NAME_ID, { ...declared, tenantId: OTHER_TENANT_ID })
    mutatePredecessorEvidence(parts, (fixture) => {
      fixture.evidenceRefs = fixture.evidenceRefs.map((ref) => ({ ...ref, tenantId: OTHER_TENANT_ID }))
    })
    // Force a STOPPED pure decision while keeping the Agent envelope valid:
    // an effective time before the bundle capture stops the pure assembler.
    const data = parts.input.data as { effectiveAt: string }
    data.effectiveAt = '2020-01-01T00:00:00.000Z'

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PREDECESSOR_EVIDENCE_UNCLOSED')
  })

  it('safe-fails a malformed predecessor profile payload with zero outputs', async () => {
    const parts = await loadCaseParts('refresh-completed')
    const data = parts.input.data as { predecessor: { profileVersionId: string } }
    const fixture = structuredClone(
      parts.fixtures.get(data.predecessor.profileVersionId)!,
    )
    fixture['profile'] = {}
    parts.fixtures.set(data.predecessor.profileVersionId, fixture)

    expectFailedWithoutOutputs(await prepareCase(parts), 'XIWEI_PORTABLE_FIXTURE_INVALID')
  })

  it('orders review diff evidence ids by UTF-16 code units and stays byte-identical under reordering', async () => {
    const run = async (reverse: boolean) => {
      const parts = await loadCaseParts('refresh-contradiction-review')
      renameEvidenceIdEverywhere(parts, EV_CAPACITY_A_ID, 'ev-B')
      renameEvidenceIdEverywhere(parts, EV_CAPACITY_B_ID, 'ev-a')
      if (reverse) {
        const data = parts.input.data as { evidenceBundles: unknown[] }
        data.evidenceBundles = [...data.evidenceBundles].reverse()
      }
      return prepareCase(parts)
    }
    const forward = await run(false)
    const backward = await run(true)

    expect(forward.result.status).toBe('needs_review')
    expect(backward).toEqual(forward)
    const diff = forward.artifacts.find((artifact) => artifact.artifactType === 'product_profile_diff')!
    expect(diff.evidenceIds).toContain('ev-B')
    expect(diff.evidenceIds).toContain('ev-a')
    expect(diff.evidenceIds).toEqual([...diff.evidenceIds].sort(compareUtf16))
  })
})

// --- Canonical PostgreSQL evidence identity ---------------------------------

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Frozen test oracle: the task-card fixed ProductFile identity shared by all
// eight cases. The traversal proof must pin every source identity to this
// constant, never to a value read from the content under inspection.
const ORACLE_PRODUCT_FILE_ID = '44444444-4444-4444-8444-444444444444'

interface TraversalCaseManifest {
  evidence: Array<{ id: string; path: string; fingerprint: string }>
  sources: Array<{ id: string; path: string; sha256: string }>
  providerFixtures: Array<{ id: string; adapterId: string; path: string; fingerprint: string }>
}

interface TraversalFullRef {
  id: string
  referenceKind: string
  sourceId: string
}

/**
 * Recursively collects every value that references evidence: full
 * AgentEvidenceRef objects (recognized by referenceKind, pushed whole so
 * callers can deep-compare them against declared records) and plain
 * evidence-id strings under evidence-reference keys.
 */
function collectEvidenceReferences(value: unknown, refs: TraversalFullRef[], ids: string[]): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectEvidenceReferences(entry, refs, ids)
    return
  }
  if (typeof value !== 'object' || value === null) return
  const record = value as Record<string, unknown>
  if (typeof record['referenceKind'] === 'string'
    && typeof record['id'] === 'string'
    && typeof record['sourceId'] === 'string') {
    refs.push(record as unknown as TraversalFullRef)
  }
  for (const [key, entry] of Object.entries(record)) {
    if (key === 'evidenceId' && typeof entry === 'string') ids.push(entry)
    if ((key === 'evidenceRefs' || key === 'unstructuredEvidenceRefs' || key === 'inputEvidenceRefs'
      || key === 'evidenceIds')
      && Array.isArray(entry)
      && entry.every((item) => typeof item === 'string')) {
      ids.push(...entry as string[])
    }
    collectEvidenceReferences(entry, refs, ids)
  }
}

interface ProviderFixtureWrapper {
  adapterId: string
  fingerprint: string
  canonicalJson: unknown
}

interface IdentityCaseBundle {
  caseName: string
  manifest: TraversalCaseManifest
  input: { data: Record<string, unknown> }
  providerFixtures: Map<string, unknown>
  providerFixtureWrappers: Map<string, ProviderFixtureWrapper>
  evidenceDocs: Map<string, Record<string, unknown>>
  sourceFiles: Map<string, Buffer>
}

async function loadIdentityCaseBundle(caseName: string): Promise<IdentityCaseBundle> {
  const root = join(FIXTURES_ROOT, caseName)
  const manifest = JSON.parse(await readFile(join(root, 'case.json'), 'utf8')) as IdentityCaseBundle['manifest']
  const input = JSON.parse(await readFile(join(root, 'input.json'), 'utf8')) as IdentityCaseBundle['input']
  const providerFixtures = new Map<string, unknown>()
  const providerFixtureWrappers = new Map<string, ProviderFixtureWrapper>()
  for (const entry of manifest.providerFixtures) {
    const stored = JSON.parse(await readFile(join(root, entry.path), 'utf8')) as ProviderFixtureWrapper
    providerFixtureWrappers.set(entry.path, stored)
    providerFixtures.set(entry.path, stored.canonicalJson)
  }
  const evidenceDocs = new Map<string, Record<string, unknown>>()
  for (const entry of manifest.evidence) {
    evidenceDocs.set(entry.path, JSON.parse(await readFile(join(root, entry.path), 'utf8')) as Record<string, unknown>)
  }
  const sourceFiles = new Map<string, Buffer>()
  for (const entry of manifest.sources) {
    sourceFiles.set(entry.path, await readFile(join(root, entry.path)))
  }
  return { caseName, manifest, input, providerFixtures, providerFixtureWrappers, evidenceDocs, sourceFiles }
}

function identityViolations(bundle: IdentityCaseBundle): string[] {
  const violations: string[] = []
  const declaredIds = bundle.manifest.evidence.map((entry) => entry.id)
  if (new Set(declaredIds).size !== declaredIds.length) {
    violations.push('duplicate declared evidence id')
  }
  // The manifest path basename is the evidence identity itself.
  for (const entry of bundle.manifest.evidence) {
    if (entry.path !== `evidence/${entry.id}.json`) {
      violations.push(`evidence path ${entry.path} does not match evidence id ${entry.id}`)
    }
  }

  const refs: TraversalFullRef[] = []
  const referencedIds: string[] = []
  // The expected ProductFile identity is the frozen oracle constant, never a
  // value read from the content under inspection. Input, embedded bundles,
  // extraction fixtures, declared sources, and every knowledge_evidence
  // sourceId must each close to it independently.
  if ('productFileId' in bundle.input.data && bundle.input.data['productFileId'] !== ORACLE_PRODUCT_FILE_ID) {
    violations.push('input productFileId does not equal the oracle ProductFile identity')
  }
  const extractionSourceIds: string[] = []
  for (const canonicalJson of bundle.providerFixtures.values()) {
    collectEvidenceReferences(canonicalJson, refs, referencedIds)
    const record = canonicalJson as Record<string, unknown>
    const innerBundle = record['bundle'] as Record<string, unknown> | undefined
    if (innerBundle && innerBundle['productFileId'] !== ORACLE_PRODUCT_FILE_ID) {
      violations.push('embedded bundle productFileId does not equal the oracle ProductFile identity')
    }
    if (record['adapterId'] === 'xiwei.extraction/1' && typeof record['sourceId'] === 'string') {
      extractionSourceIds.push(record['sourceId'])
    }
  }
  for (const doc of bundle.evidenceDocs.values()) {
    refs.push({
      id: doc['id'] as string,
      referenceKind: doc['referenceKind'] as string,
      sourceId: doc['sourceId'] as string,
    })
  }

  // Stored content must recompute to the manifest fingerprints.
  for (const entry of bundle.manifest.evidence) {
    const doc = bundle.evidenceDocs.get(entry.path)
    if (doc && computeAgentCanonicalFingerprint(doc) !== entry.fingerprint) {
      violations.push(`evidence ${entry.id} content does not recompute to its manifest fingerprint`)
    }
  }
  for (const entry of bundle.manifest.providerFixtures) {
    const wrapper = bundle.providerFixtureWrappers.get(entry.path)
    if (!wrapper) continue
    if (wrapper.adapterId !== entry.adapterId || wrapper.fingerprint !== entry.fingerprint) {
      violations.push(`provider fixture ${entry.id} wrapper does not match its manifest identity`)
    }
    if (computeAgentCanonicalFingerprint(wrapper.canonicalJson) !== entry.fingerprint) {
      violations.push(`provider fixture ${entry.id} content does not recompute to its manifest fingerprint`)
    }
  }

  const knowledgeRefs = refs.filter((ref) => ref.referenceKind === 'knowledge_evidence')
  if (declaredIds.length === 0) {
    // The insufficient-evidence case legitimately carries no evidence.
    if (knowledgeRefs.length > 0) violations.push('undeclared knowledge evidence present')
    if (referencedIds.length > 0) violations.push('undeclared evidence references present')
    return violations
  }
  if (knowledgeRefs.length === 0) violations.push('no knowledge evidence found')

  for (const ref of knowledgeRefs) {
    if (!UUID_PATTERN.test(ref.id)) violations.push(`knowledge evidence id ${ref.id} is not a UUID`)
    if (declaredIds.filter((id) => id === ref.id).length !== 1) {
      violations.push(`knowledge evidence id ${ref.id} is not declared exactly once`)
    }
    if (!UUID_PATTERN.test(ref.sourceId)) {
      violations.push(`sourceId ${ref.sourceId} is not a UUID`)
    } else if (ref.sourceId !== ORACLE_PRODUCT_FILE_ID) {
      violations.push(`sourceId ${ref.sourceId} does not equal the oracle ProductFile identity`)
    }
  }
  for (const id of referencedIds) {
    if (!UUID_PATTERN.test(id)) violations.push(`referenced evidence id ${id} is not a UUID`)
    if (declaredIds.filter((declaredId) => declaredId === id).length !== 1) {
      violations.push(`referenced evidence id ${id} is not declared exactly once`)
    }
  }
  for (const sourceId of extractionSourceIds) {
    if (sourceId !== ORACLE_PRODUCT_FILE_ID) {
      violations.push(`extraction sourceId ${sourceId} does not equal the oracle ProductFile identity`)
    }
  }
  for (const source of bundle.manifest.sources) {
    if (source.id !== ORACLE_PRODUCT_FILE_ID) {
      violations.push(`source id ${source.id} does not equal the oracle ProductFile identity`)
    }
    // The manifest source path must resolve to the exact bytes bound to that identity.
    const bytes = bundle.sourceFiles.get(source.path)
    if (!bytes) {
      violations.push(`source path ${source.path} does not resolve to declared content`)
    } else if (createHash('sha256').update(bytes).digest('hex') !== source.sha256) {
      violations.push(`source path ${source.path} content does not match its manifest identity`)
    }
  }
  return violations
}

/**
 * Traverses the actual prepared outputs of a run — result, artifacts
 * (including evidenceIds), evidence projections, and domain mutations — and
 * requires every output knowledge_evidence identity to deep-equal one declared
 * record whose sourceId closes to the oracle ProductFile identity.
 */
function outputIdentityViolations(bundle: IdentityCaseBundle, outputs: unknown[]): string[] {
  const violations: string[] = []
  const declaredById = new Map<string, Record<string, unknown>>()
  for (const doc of bundle.evidenceDocs.values()) declaredById.set(doc['id'] as string, doc)
  const refs: TraversalFullRef[] = []
  const ids: string[] = []
  for (const output of outputs) collectEvidenceReferences(output, refs, ids)
  for (const ref of refs) {
    if (ref.referenceKind !== 'knowledge_evidence') continue
    const declared = declaredById.get(ref.id)
    if (!declared) {
      violations.push(`output knowledge evidence ${ref.id} is not a declared record`)
      continue
    }
    if (!isDeepStrictEqual(ref, declared)) {
      violations.push(`output knowledge evidence ${ref.id} does not equal its declared record`)
    }
    if (ref.sourceId !== ORACLE_PRODUCT_FILE_ID) {
      violations.push(`output knowledge evidence ${ref.id} sourceId does not equal the oracle ProductFile identity`)
    }
  }
  for (const id of ids) {
    if (!UUID_PATTERN.test(id)) violations.push(`output evidence id ${id} is not a UUID`)
    if (!declaredById.has(id)) violations.push(`output evidence id ${id} is not declared`)
  }
  return violations
}

describe('xiwei portable canonical evidence identity', () => {
  it('binds every knowledge_evidence id to a UUID and one declared record with productFile source identity', async () => {
    const caseNames = (await readdir(FIXTURES_ROOT)).sort(compareUtf16)
    expect(caseNames.length).toBeGreaterThan(0)

    for (const caseName of caseNames) {
      const bundle = await loadIdentityCaseBundle(caseName)
      expect(identityViolations(bundle), caseName).toEqual([])

      // Traverse the actual prepared outputs, not only the inputs: result,
      // artifacts (including evidenceIds), evidence projections, and domain
      // mutations must close to the same declared records and oracle identity.
      const outputRoot = await freshOutputRoot()
      const run = await runCase(caseName, outputRoot)
      const outputs: unknown[] = [await readOutputJson(outputRoot, run.outputPaths.result)]
      for (const path of [
        ...run.outputPaths.artifacts,
        ...run.outputPaths.domain,
        ...run.outputPaths.evidence,
      ]) {
        outputs.push(await readOutputJson(outputRoot, path))
      }
      expect(outputIdentityViolations(bundle, outputs), caseName).toEqual([])
    }
  })

  // Gap proofs: each mutation below must be caught by the traversal scanner.
  it('flags a consistent-but-wrong ProductFile source identity across fixture and declared evidence', async () => {
    const bundle = await loadIdentityCaseBundle('build-completed')
    const wrongSourceId = 'f0000000-0000-4000-8000-000000000099'
    const rewrite = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const entry of value) rewrite(entry)
        return
      }
      if (typeof value !== 'object' || value === null) return
      const record = value as Record<string, unknown>
      if (record['referenceKind'] === 'knowledge_evidence' && typeof record['sourceId'] === 'string') {
        record['sourceId'] = wrongSourceId
      }
      for (const entry of Object.values(record)) rewrite(entry)
    }
    for (const canonicalJson of bundle.providerFixtures.values()) rewrite(canonicalJson)
    for (const doc of bundle.evidenceDocs.values()) doc.sourceId = wrongSourceId

    expect(identityViolations(bundle).some((violation) => violation.includes('ProductFile'))).toBe(true)
  })

  it('flags an evidence manifest path whose basename differs from its evidence id', async () => {
    const bundle = await loadIdentityCaseBundle('build-completed')
    bundle.manifest.evidence[0]!.path = 'evidence/00000000-0000-4000-8000-000000000099.json'

    expect(identityViolations(bundle).some((violation) => violation.includes('evidence path'))).toBe(true)
  })

  it('flags a source manifest path that does not resolve to its declared content', async () => {
    const bundle = await loadIdentityCaseBundle('extract-completed')
    bundle.manifest.sources[0]!.path = 'sources/wrong-name.txt'

    expect(identityViolations(bundle).some((violation) => violation.includes('source path'))).toBe(true)
  })

  // Self-authentication gap proofs: the expected ProductFile identity and the
  // manifest fingerprints must come from the frozen oracle and recomputation,
  // never from the bundle content under inspection.
  it('flags a provider bundle ProductFile and every knowledge sourceId consistently rebound to another UUID', async () => {
    const bundle = await loadIdentityCaseBundle('build-completed')
    const wrongId = 'f0000000-0000-4000-8000-000000000088'
    const rewrite = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const entry of value) rewrite(entry)
        return
      }
      if (typeof value !== 'object' || value === null) return
      const record = value as Record<string, unknown>
      if (typeof record['productFileId'] === 'string') record['productFileId'] = wrongId
      if (record['referenceKind'] === 'knowledge_evidence' && typeof record['sourceId'] === 'string') {
        record['sourceId'] = wrongId
      }
      for (const entry of Object.values(record)) rewrite(entry)
    }
    for (const canonicalJson of bundle.providerFixtures.values()) rewrite(canonicalJson)
    for (const doc of bundle.evidenceDocs.values()) doc['sourceId'] = wrongId

    expect(identityViolations(bundle).some((violation) => violation.includes('oracle ProductFile'))).toBe(true)
  })

  it('flags an evidence manifest fingerprint that does not recompute from its content', async () => {
    const bundle = await loadIdentityCaseBundle('build-completed')
    bundle.manifest.evidence[0]!.fingerprint = '0'.repeat(64)

    expect(identityViolations(bundle).some((violation) => violation.includes('manifest fingerprint'))).toBe(true)
  })

  it('flags a provider fixture manifest fingerprint that does not recompute from its content', async () => {
    const bundle = await loadIdentityCaseBundle('build-completed')
    bundle.manifest.providerFixtures[0]!.fingerprint = '0'.repeat(64)

    expect(identityViolations(bundle).some((violation) => violation.includes('manifest fingerprint'))).toBe(true)
  })
})
