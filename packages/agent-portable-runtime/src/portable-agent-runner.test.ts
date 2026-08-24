import { createHash } from 'node:crypto'
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  AGENT_SKILL_IDS,
  agentSkillInputSchema,
  computeAgentInputFingerprint,
  toSafeAgentInputSnapshot,
} from '@aivoya/contracts'

import {
  agentPortableCaseSchema,
  computePortableCaseInputFingerprint,
  type PreparedAgentExecution,
  type PortableAgentModule,
  type PortableReadPorts,
} from './contracts.js'
import { PortableAgentModuleRegistry } from './module-registry.js'
import { PortableAgentRunner } from './portable-agent-runner.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const OTHER_TENANT_ID = '99999999-9999-4999-8999-999999999999'
const NOW = '2026-08-13T09:00:00.000Z'
const PROFILE_FINGERPRINT = 'a'.repeat(64)
const INPUT_FINGERPRINT = '4731fb9fd1d4ed3295d92fcee9c4e7019c07f53c213acb0c8a352730148ef1ee'
const PROVIDER_FINGERPRINT = 'd88c40b40c32740573ce10117a9394702f3e235c29dff6b48603df363c01a442'
const ARTIFACT_FINGERPRINT = 'bad405e02483745abc2d9c99b557b9d6329183ceba0b5b5a53a2d5909d2fbdb3'
const ARTIFACT_NATIVE_FINGERPRINT = 'c'.repeat(64)
const EVIDENCE_FINGERPRINT = '8899a8aa3365280b05c7593a9ef3e6d9f646526a76717d61716a712e3777ad28'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function context() {
  return {
    tenantId: TENANT_ID,
    actorId: ACTOR_ID,
    agentId: 'xiwei' as const,
    agentRunId: RUN_ID,
    skillRunId: SKILL_RUN_ID,
    productProfileVersion: 'profile/1',
    productProfileFingerprint: PROFILE_FINGERPRINT,
    idempotencyKey: 'portable-case-1',
    asOf: NOW,
  }
}

function evidence() {
  return {
    id: 'evidence-1',
    tenantId: TENANT_ID,
    referenceKind: 'knowledge_evidence' as const,
    sourceType: 'tenant_document' as const,
    sourceId: 'source-1',
    claim: 'OEM service is supported.',
    capturedAt: NOW,
    confidence: 0.9,
  }
}

function input() {
  return {
    context: context(),
    data: { productId: 'product-1' },
    evidenceRefs: [evidence()],
  }
}

function artifact() {
  return {
    artifactId: 'bundle-1',
    artifactType: 'product_evidence_bundle',
    schemaVersion: 'xiwei-product-evidence-bundle/1',
    version: 'bundle/1',
    fingerprint: ARTIFACT_NATIVE_FINGERPRINT,
    contentFingerprint: ARTIFACT_FINGERPRINT,
    tenantId: TENANT_ID,
    entityId: 'product-1',
    canonicalJson: { productId: 'product-1', facts: { canonicalName: 'Pump X' } },
    evidenceIds: ['evidence-1'],
  }
}

function providerFixture() {
  return {
    adapterId: 'xiwei.normalized-observations/1',
    fingerprint: PROVIDER_FINGERPRINT,
    canonicalJson: { observations: [{ field: 'canonicalName', value: 'Pump X' }] },
  }
}

function prepared(): PreparedAgentExecution {
  return {
    tenantId: TENANT_ID,
    result: {
      status: 'completed',
      skillId: 'xiwei/build-product-profile',
      data: { artifactId: 'profile-artifact-1' },
      evidenceRefs: [evidence()],
      telemetry: {
        durationMs: 10,
        toolCalls: 0,
        modelVersion: 'deterministic',
        promptVersion: 'none',
      },
      nextHandoffs: [],
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [evidence()],
  }
}

function xiweiModule(prepare: PortableAgentModule['prepare'] = async () => prepared()): PortableAgentModule {
  return {
    agentId: 'xiwei',
    moduleVersion: 'xiwei-runtime/1',
    skillIds: ['xiwei/build-product-profile'],
    prepare,
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function createCaseRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'aivoya-portable-runner-case-'))
  roots.push(root)
  await Promise.all(['artifacts', 'evidence', 'sources', 'providers'].map((name) =>
    mkdir(join(root, name), { recursive: true })))

  const source = Buffer.from('Synthetic product source.\n', 'utf8')
  const manifest = {
    schemaVersion: 'agent-portable-case/1',
    caseId: 'xiwei-build-completed',
    agentId: 'xiwei',
    skillId: 'xiwei/build-product-profile',
    moduleVersion: 'xiwei-runtime/1',
    contractVersion: 'agent-runtime/1',
    context: context(),
    input: { path: 'input.json', fingerprint: INPUT_FINGERPRINT },
    artifacts: [{
      id: 'bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: ARTIFACT_NATIVE_FINGERPRINT,
      contentFingerprint: ARTIFACT_FINGERPRINT,
      tenantId: TENANT_ID,
      entityId: 'product-1',
      path: 'artifacts/bundle-1.json',
    }],
    evidence: [{
      id: 'evidence-1',
      tenantId: TENANT_ID,
      fingerprint: EVIDENCE_FINGERPRINT,
      path: 'evidence/evidence-1.json',
    }],
    sources: [{
      id: 'source-1',
      path: 'sources/product.txt',
      mediaType: 'text/plain',
      sha256: sha256(source),
      sizeBytes: source.byteLength,
    }],
    providerFixtures: [{
      id: 'fixture-1',
      adapterId: 'xiwei.normalized-observations/1',
      path: 'providers/observations.json',
      fingerprint: PROVIDER_FINGERPRINT,
    }],
    output: { identity: 'xiwei-build-output-1', idempotencyFingerprint: 'b'.repeat(64) },
  }

  await Promise.all([
    writeJson(join(root, 'case.json'), manifest),
    writeJson(join(root, 'input.json'), input()),
    writeJson(join(root, 'artifacts/bundle-1.json'), artifact()),
    writeJson(join(root, 'evidence/evidence-1.json'), evidence()),
    writeFile(join(root, 'sources/product.txt'), source),
    writeJson(join(root, 'providers/observations.json'), providerFixture()),
  ])
  return root
}

async function createOutputRoot(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'aivoya-portable-runner-output-'))
  roots.push(parent)
  return join(parent, 'output')
}

async function readManifest(caseRoot: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(caseRoot, 'case.json'), 'utf8')) as Record<string, unknown>
}

function inputFingerprint(value: unknown): string {
  return computeAgentInputFingerprint(toSafeAgentInputSnapshot(agentSkillInputSchema.parse(value)))
}

describe('PortableAgentRunner', () => {
  it('runs parse, registry resolve, explicit port injection, validation, and atomic commit', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const prepare = vi.fn(async (
      executionContext: unknown,
      parsedInput: unknown,
      ports: PortableReadPorts,
      invocation: unknown,
    ) => {
      expect(executionContext).toEqual(context())
      expect(parsedInput).toEqual(input())
      expect(invocation).toEqual({
        agentId: 'xiwei',
        skillId: 'xiwei/build-product-profile',
      })
      expect(Object.isFrozen(invocation)).toBe(true)
      expect(Object.getOwnPropertyNames(ports).sort()).toEqual([
        'readArtifact',
        'readEvidence',
        'readProviderFixture',
        'readSource',
      ])
      expect(JSON.stringify({ executionContext, parsedInput })).not.toContain(caseRoot)
      expect(JSON.stringify({ executionContext, parsedInput })).not.toContain(outputRoot)
      expect(invocation).toEqual({ agentId: 'xiwei', skillId: 'xiwei/build-product-profile' })
      await expect(ports.readSource('source-1')).resolves.toEqual(
        new Uint8Array(await readFile(join(caseRoot, 'sources/product.txt'))),
      )
      await expect(ports.readProviderFixture('fixture-1')).resolves.toEqual(providerFixture().canonicalJson)
      return prepared()
    })
    const registry = new PortableAgentModuleRegistry([xiweiModule(prepare)])

    const run = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })

    expect(prepare).toHaveBeenCalledTimes(1)
    expect(run.status).toBe('completed')
    expect(run.replayed).toBe(false)
    expect(run.sourceLineage).toEqual([{
      artifactId: 'bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: ARTIFACT_NATIVE_FINGERPRINT,
      contentFingerprint: ARTIFACT_FINGERPRINT,
    }])
    expect(JSON.parse(await readFile(join(outputRoot, 'run.json'), 'utf8'))).toEqual(run)
    expect(await readFile(join(outputRoot, 'run.json'), 'utf8')).not.toContain(outputRoot)
  })

  it('rejects invalid input before module execution and leaves zero output writes', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    await writeJson(join(caseRoot, 'input.json'), {
      ...input(),
      data: { providerPayload: { raw: true } },
    })
    const prepare = vi.fn(async () => prepared())

    await expect(PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([xiweiModule(prepare)]),
    })).rejects.toThrow(/input|case|credential|provider/i)
    expect(prepare).not.toHaveBeenCalled()
    await expect(access(outputRoot)).rejects.toThrow()
  })

  it('rejects a missing module without opening an output write path', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()

    await expect(PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: PortableAgentModuleRegistry.empty(),
    })).rejects.toThrow(/module missing/i)
    await expect(access(outputRoot)).rejects.toThrow()
  })

  it('rejects a case whose declared module version is not the registered module version', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const prepare = vi.fn(async () => prepared())
    const incompatibleModule = {
      ...xiweiModule(prepare),
      moduleVersion: 'xiwei-runtime/2',
    }

    await expect(PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([incompatibleModule]),
    })).rejects.toThrow(/module version|version mismatch/i)
    expect(prepare).not.toHaveBeenCalled()
    await expect(access(outputRoot)).rejects.toThrow()
  })

  it('validates prepared tenant, Skill, status, and evidence closure before any write', async () => {
    const cases: Array<{ pattern: RegExp; prepared: PreparedAgentExecution }> = [
      { pattern: /tenant|scope/i, prepared: { ...prepared(), tenantId: OTHER_TENANT_ID } },
      {
        pattern: /skill|scope/i,
        prepared: {
          ...prepared(),
          result: { ...prepared().result, skillId: 'xiwei/extract-product-evidence' },
        },
      },
      {
        pattern: /evidence|closure|projection/i,
        prepared: { ...prepared(), evidenceProjections: [] },
      },
      {
        pattern: /credential|provider|safe|JSON/i,
        prepared: {
          ...prepared(),
          result: { ...prepared().result, data: { providerPayload: { raw: true } } },
        },
      },
    ]

    for (const testCase of cases) {
      const caseRoot = await createCaseRoot()
      const outputRoot = await createOutputRoot()
      await expect(PortableAgentRunner.run({
        caseRoot,
        outputRoot,
        moduleRegistry: new PortableAgentModuleRegistry([xiweiModule(async () => testCase.prepared)]),
      })).rejects.toThrow(testCase.pattern)
      await expect(access(outputRoot)).rejects.toThrow()
    }
  })

  it('sanitizes module execution failures and does not persist raw secrets or paths', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const failure = await PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([
        xiweiModule(async () => {
          throw new Error(`authorization: Bearer raw-secret ${caseRoot}`)
        }),
      ]),
    }).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toMatch(/module|execution|failed/i)
    expect((failure as Error).message).not.toContain('raw-secret')
    expect((failure as Error).message).not.toContain(caseRoot)
    expect(inspect(failure)).not.toContain('raw-secret')
    expect(inspect(failure)).not.toContain(caseRoot)
    await expect(access(outputRoot)).rejects.toThrow()
  })

  it('gives modules isolated context and input copies so case identity cannot be rebound', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const expectedInputFingerprint = computePortableCaseInputFingerprint(
      agentPortableCaseSchema.parse(await readManifest(caseRoot)),
    )
    const prepare = vi.fn(async (executionContext: unknown, parsedInput: unknown) => {
      ;(executionContext as { agentId: string }).agentId = 'fupan'
      ;(parsedInput as { context: { tenantId: string }; data: { productId: string } }).context.tenantId = OTHER_TENANT_ID
      ;(parsedInput as { data: { productId: string } }).data.productId = 'mutated-product'
      return prepared()
    })

    const run = await PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([xiweiModule(prepare)]),
    })

    expect(run.agentId).toBe('xiwei')
    expect(run.tenantId).toBe(TENANT_ID)
    expect(run.inputFingerprint).toBe(expectedInputFingerprint)
  })

  it('returns an exact replay without rewriting output history', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const prepare = vi.fn(async () => prepared())
    const registry = new PortableAgentModuleRegistry([xiweiModule(prepare)])
    const first = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })
    const runPath = join(outputRoot, 'run.json')
    const before = await readFile(runPath)

    const second = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })

    expect(second).toEqual({ ...first, replayed: true })
    expect(prepare).toHaveBeenCalledTimes(2)
    expect(await readFile(runPath)).toEqual(before)
  })

  it('produces a stable conflict for changed input and never rewrites history', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const registry = new PortableAgentModuleRegistry([xiweiModule()])
    await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })
    const runPath = join(outputRoot, 'run.json')
    const before = await readFile(runPath)

    const changedInput = { ...input(), data: { productId: 'product-2' } }
    const manifest = await readManifest(caseRoot)
    manifest.input = {
      ...(manifest.input as Record<string, unknown>),
      fingerprint: inputFingerprint(changedInput),
    }
    await writeJson(join(caseRoot, 'case.json'), manifest)
    await writeJson(join(caseRoot, 'input.json'), changedInput)

    await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry }))
      .rejects.toThrow(/conflict|input|existing/i)
    expect(await readFile(runPath)).toEqual(before)
  })

  it('produces a stable conflict for changed source lineage and never rewrites history', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const registry = new PortableAgentModuleRegistry([xiweiModule()])
    await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })
    const runPath = join(outputRoot, 'run.json')
    const before = await readFile(runPath)

    const changedSource = Buffer.from('Changed synthetic product source.\n', 'utf8')
    const manifest = await readManifest(caseRoot)
    manifest.sources = [{
      id: 'source-1',
      path: 'sources/product.txt',
      mediaType: 'text/plain',
      sha256: sha256(changedSource),
      sizeBytes: changedSource.byteLength,
    }]
    await writeJson(join(caseRoot, 'case.json'), manifest)
    await writeFile(join(caseRoot, 'sources/product.txt'), changedSource)

    await expect(PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry }))
      .rejects.toThrow(/conflict|input|lineage|existing/i)
    expect(await readFile(runPath)).toEqual(before)
  })

  it('validates nextHandoffs as intent without dispatching another Agent module', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const handoffPrepared = prepared()
    handoffPrepared.result = {
      ...handoffPrepared.result,
      nextHandoffs: ['guanlan/research-target-market'],
    }
    const guanlanPrepare = vi.fn(async () => prepared())
    const registry = new PortableAgentModuleRegistry([
      xiweiModule(async () => handoffPrepared),
      {
        agentId: 'guanlan',
        moduleVersion: 'guanlan-runtime/1',
        skillIds: AGENT_SKILL_IDS.filter((skillId) => skillId.startsWith('guanlan/')),
        prepare: guanlanPrepare,
      },
    ])

    const run = await PortableAgentRunner.run({ caseRoot, outputRoot, moduleRegistry: registry })

    expect(run.status).toBe('completed')
    expect(guanlanPrepare).not.toHaveBeenCalled()
    expect(JSON.parse(await readFile(join(outputRoot, run.outputPaths.result), 'utf8')).nextHandoffs)
      .toEqual(['guanlan/research-target-market'])
  })

  it('serves every port from the case when no decorator is supplied', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const prepare = vi.fn(async (_c: unknown, _i: unknown, ports: PortableReadPorts) => {
      await expect(ports.readEvidence('evidence-1')).resolves.toEqual(evidence())
      return prepared()
    })

    await PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([xiweiModule(prepare)]),
    })

    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('lets a harness serve chosen ports from elsewhere, and tells it whose data to serve', async () => {
    const caseRoot = await createCaseRoot()
    const outputRoot = await createOutputRoot()
    const fromElsewhere = { ...evidence(), claim: 'Served by something other than the case.' }
    const decoratePorts = vi.fn((ports: PortableReadPorts, scope: { tenantId: string; agentId: string }) => {
      expect(scope).toEqual({ tenantId: TENANT_ID, agentId: 'xiwei' })
      return {
        ...ports,
        readEvidence: async () => fromElsewhere,
      }
    })
    const prepare = vi.fn(async (_c: unknown, _i: unknown, ports: PortableReadPorts) => {
      await expect(ports.readEvidence('evidence-1')).resolves.toEqual(fromElsewhere)
      // The ports the decorator did not replace still come from the case, which is what makes
      // "this capability is real, that one is still a fixture" a statement about one port rather
      // than about the whole run.
      await expect(ports.readProviderFixture('fixture-1')).resolves.toEqual(providerFixture().canonicalJson)
      return prepared()
    })

    const run = await PortableAgentRunner.run({
      caseRoot,
      outputRoot,
      moduleRegistry: new PortableAgentModuleRegistry([xiweiModule(prepare)]),
      decoratePorts,
    })

    expect(run.status).toBe('completed')
    // A real store cannot scope anything without the tenant, and the manifest is the only place
    // the run states which tenant it belongs to.
    expect(decoratePorts).toHaveBeenCalledWith(expect.anything(), { tenantId: TENANT_ID, agentId: 'xiwei' })
  })
})
