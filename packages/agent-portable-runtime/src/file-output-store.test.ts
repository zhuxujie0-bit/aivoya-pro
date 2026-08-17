import { access, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { computeAgentCanonicalFingerprint } from '@aivoya/contracts'

import {
  agentPortableCaseSchema,
  computePortableCaseInputFingerprint,
  preparedAgentExecutionSchema,
} from './contracts.js'
import { FileOutputStore } from './file-output-store.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
const NOW = '2026-08-13T09:00:00.000Z'
const FINGERPRINT = 'a'.repeat(64)
const INPUT_FINGERPRINT = '4731fb9fd1d4ed3295d92fcee9c4e7019c07f53c213acb0c8a352730148ef1ee'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

function portableCase() {
  return agentPortableCaseSchema.parse({
    schemaVersion: 'agent-portable-case/1',
    caseId: 'xiwei-build-completed',
    agentId: 'xiwei',
    skillId: 'xiwei/build-product-profile',
    moduleVersion: 'xiwei-runtime/1',
    contractVersion: 'agent-runtime/1',
    context: {
      tenantId: TENANT_ID,
      actorId: ACTOR_ID,
      agentId: 'xiwei',
      agentRunId: RUN_ID,
      skillRunId: SKILL_RUN_ID,
      productProfileVersion: 'profile/1',
      productProfileFingerprint: FINGERPRINT,
      idempotencyKey: 'portable-case-1',
      asOf: NOW,
    },
    input: { path: 'input.json', fingerprint: INPUT_FINGERPRINT },
    artifacts: [{
      id: 'source-bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: 'b'.repeat(64),
      contentFingerprint: '1'.repeat(64),
      tenantId: TENANT_ID,
      entityId: 'product-1',
      path: 'artifacts/source-bundle-1.json',
    }],
    evidence: [],
    sources: [],
    providerFixtures: [],
    output: { identity: 'xiwei-build-output-1', idempotencyFingerprint: 'c'.repeat(64) },
  })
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

function prepared() {
  return preparedAgentExecutionSchema.parse({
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
      nextHandoffs: ['guanlan/research-target-market'],
    },
    artifacts: [{
      artifactId: 'profile-artifact-1',
      entityId: 'product-1',
      artifactType: 'product_qualification_profile_ref',
      schemaVersion: 'product-qualification-profile-v2-2/1',
      version: 'profile/1',
      fingerprint: 'd'.repeat(64),
      canonicalJson: { productId: 'product-1', profileVersion: 'profile/1' },
      evidenceIds: ['evidence-1'],
    }],
    domainMutations: [{
      domainType: 'product_qualification_profile',
      identity: 'product-1:profile/1',
      schemaVersion: 'product-qualification-profile-v2-2/1',
      version: 'profile/1',
      fingerprint: 'e'.repeat(64),
      canonicalJson: { productId: 'product-1', profileVersion: 'profile/1' },
      evidenceIds: ['evidence-1'],
    }],
    evidenceProjections: [evidence()],
  })
}

async function outputRoot(): Promise<string> {
  const parent = await mkdtemp(join(tmpdir(), 'aivoya-portable-output-parent-'))
  roots.push(parent)
  return join(parent, 'output')
}

async function commit(overrides: Partial<Parameters<typeof FileOutputStore.commit>[0]> = {}) {
  const target = overrides.outputRoot ?? await outputRoot()
  return {
    target,
    run: await FileOutputStore.commit({
      outputRoot: target,
      portableCase: portableCase(),
      prepared: prepared(),
      ...overrides,
    }),
  }
}

describe('FileOutputStore', () => {
  it('atomically writes one complete deterministic portable output', async () => {
    const { target, run } = await commit()

    expect(run.status).toBe('completed')
    expect(run.replayed).toBe(false)
    expect(run.outputIdentity).toBe('xiwei-build-output-1')
    expect(run.idempotencyFingerprint).toBe('c'.repeat(64))
    expect(run.inputFingerprint).toBe(computePortableCaseInputFingerprint(portableCase()))
    expect(run.semanticOutputFingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(run.sourceLineage).toEqual([{
      artifactId: 'source-bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: 'b'.repeat(64),
      contentFingerprint: '1'.repeat(64),
    }])
    expect(Object.values(run.outputPaths).flat().every((path) => !isAbsolute(path))).toBe(true)

    expect(JSON.parse(await readFile(join(target, run.outputPaths.result), 'utf8'))).toEqual(prepared().result)
    expect(JSON.parse(await readFile(join(target, run.outputPaths.artifacts[0]!), 'utf8'))).toEqual(
      {
        tenantId: TENANT_ID,
        contentFingerprint: 'a5d10d8b6e786cb92c857acb9477b055879a574d5bedfc9f8993fc7d6ff65d5b',
        ...prepared().artifacts[0],
      },
    )
    expect(JSON.parse(await readFile(join(target, run.outputPaths.domain[0]!), 'utf8'))).toEqual(
      prepared().domainMutations[0],
    )
    expect(JSON.parse(await readFile(join(target, run.outputPaths.evidence[0]!), 'utf8'))).toEqual(evidence())
    expect(JSON.parse(await readFile(join(target, 'run.json'), 'utf8'))).toEqual(run)
    expect(await readFile(join(target, 'run.json'), 'utf8')).not.toContain(target)
  })

  it('returns an exact replay without rewriting existing output bytes', async () => {
    const target = await outputRoot()
    const first = await commit({ outputRoot: target })
    const runPath = join(target, 'run.json')
    const before = await readFile(runPath)
    const beforeMtime = (await stat(runPath)).mtimeMs

    const second = await commit({ outputRoot: target })

    expect(second.run).toEqual({ ...first.run, replayed: true })
    expect(await readFile(runPath)).toEqual(before)
    expect((await stat(runPath)).mtimeMs).toBe(beforeMtime)
  })

  it('rejects replay when an existing output file no longer matches its run record', async () => {
    const target = await outputRoot()
    const first = await commit({ outputRoot: target })
    await writeFile(join(target, first.run.outputPaths.result), '{"status":"tampered"}\n', 'utf8')

    await expect(commit({ outputRoot: target })).rejects.toThrow(/conflict|tamper|existing/i)
  })

  it('rejects duplicate object keys in replayed output instead of accepting last-wins JSON', async () => {
    const target = await outputRoot()
    await commit({ outputRoot: target })
    const resultPath = join(target, 'result.json')
    const rawResult = await readFile(resultPath, 'utf8')
    await writeFile(
      resultPath,
      rawResult.replace('"status":"completed"', '"status":"failed","status":"completed"'),
      'utf8',
    )

    await expect(commit({ outputRoot: target })).rejects.toThrow(/conflict|duplicate|JSON|key/i)
  })

  it('enforces one bounded aggregate budget while reading an existing output graph', async () => {
    const target = await outputRoot()
    const first = await commit({ outputRoot: target })
    const blob = 'x'.repeat(750_000)
    const resultPath = join(target, first.run.outputPaths.result)
    const artifactPath = join(target, first.run.outputPaths.artifacts[0]!)
    const domainPath = join(target, first.run.outputPaths.domain[0]!)
    const storedArtifact = JSON.parse(await readFile(artifactPath, 'utf8')) as Record<string, unknown>
    const storedDomain = JSON.parse(await readFile(domainPath, 'utf8')) as Record<string, unknown>

    await writeFile(resultPath, `${JSON.stringify({
      ...prepared().result,
      data: { blob },
    })}\n`, 'utf8')
    await writeFile(artifactPath, `${JSON.stringify({
      ...storedArtifact,
      contentFingerprint: computeAgentCanonicalFingerprint({ blob }),
      canonicalJson: { blob },
    })}\n`, 'utf8')
    await writeFile(domainPath, `${JSON.stringify({
      ...storedDomain,
      canonicalJson: { blob },
    })}\n`, 'utf8')

    await expect(commit({ outputRoot: target })).rejects.toThrow(/aggregate|budget/i)
  })

  it('rejects an existing output file replaced by a symlink outside the output root', async () => {
    const target = await outputRoot()
    const first = await commit({ outputRoot: target })
    const outside = await mkdtemp(join(tmpdir(), 'aivoya-portable-output-outside-'))
    roots.push(outside)
    const outsideResult = join(outside, 'result.json')
    await writeFile(outsideResult, JSON.stringify(prepared().result), 'utf8')
    const resultPath = join(target, first.run.outputPaths.result)
    await rm(resultPath)
    await symlink(outsideResult, resultPath)

    await expect(commit({ outputRoot: target })).rejects.toThrow(/conflict|symlink|escape|outside|invalid/i)
  })

  it('rejects replay when a stored artifact is rebound to another tenant', async () => {
    const target = await outputRoot()
    const first = await commit({ outputRoot: target })
    const artifactPath = join(target, first.run.outputPaths.artifacts[0]!)
    const stored = JSON.parse(await readFile(artifactPath, 'utf8')) as Record<string, unknown>
    await writeFile(artifactPath, `${JSON.stringify({
      ...stored,
      tenantId: '99999999-9999-4999-8999-999999999999',
    })}\n`, 'utf8')

    await expect(commit({ outputRoot: target })).rejects.toThrow(/conflict|tenant|existing/i)
  })

  it('rejects changed input or semantic output under an existing output identity', async () => {
    const target = await outputRoot()
    await commit({ outputRoot: target })

    const changedInput = portableCase()
    changedInput.input.fingerprint = 'f'.repeat(64)
    await expect(commit({ outputRoot: target, portableCase: changedInput }))
      .rejects.toThrow(/conflict|input|existing/i)
    const changed = prepared()
    changed.result.data = { artifactId: 'changed' }
    await expect(commit({ outputRoot: target, prepared: changed }))
      .rejects.toThrow(/conflict|semantic/i)
  })

  it('binds source and provider lineage into the replay input fingerprint', async () => {
    const target = await outputRoot()
    await commit({ outputRoot: target })
    const changedLineage = portableCase()
    changedLineage.sources = [{
      id: 'source-1',
      path: 'sources/source.txt',
      mediaType: 'text/plain',
      sha256: '9'.repeat(64),
      sizeBytes: 10,
    }]

    await expect(commit({ outputRoot: target, portableCase: changedLineage }))
      .rejects.toThrow(/conflict|input|existing/i)
  })

  it('rejects tenant or skill identity mismatch before writing output', async () => {
    const tenantTarget = await outputRoot()
    await expect(commit({
      outputRoot: tenantTarget,
      prepared: { ...prepared(), tenantId: '99999999-9999-4999-8999-999999999999' },
    })).rejects.toThrow(/tenant|scope/i)
    await expect(access(tenantTarget)).rejects.toThrow()

    const skillTarget = await outputRoot()
    await expect(commit({
      outputRoot: skillTarget,
      prepared: {
        ...prepared(),
        result: { ...prepared().result, skillId: 'xiwei/extract-product-evidence' },
      },
    })).rejects.toThrow(/skill|scope/i)
    await expect(access(skillTarget)).rejects.toThrow()
  })

  it('leaves an unrelated existing directory and its files untouched', async () => {
    const target = await outputRoot()
    await mkdir(target)
    await writeFile(join(target, 'keep.txt'), 'user data', 'utf8')

    await expect(commit({ outputRoot: target })).rejects.toThrow(/existing|unrelated|run.json/i)
    await expect(readFile(join(target, 'keep.txt'), 'utf8')).resolves.toBe('user data')
  })

  it('sanitizes filesystem failures instead of exposing absolute local paths', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'aivoya-portable-blocked-parent-'))
    roots.push(parent)
    const blocker = join(parent, 'not-a-directory')
    await writeFile(blocker, 'blocked', 'utf8')
    const target = join(blocker, 'output')

    const failure = await commit({ outputRoot: target }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toMatch(/output|parent|commit/i)
    expect((failure as Error).message).not.toContain(parent)
  })

  it('does not delete stale sibling temporary output that it does not own', async () => {
    const target = await outputRoot()
    const stale = join(dirname(target), `${basename(target)}.tmp-stale`)
    await mkdir(stale)
    await writeFile(join(stale, 'keep.txt'), 'stale diagnostic', 'utf8')

    await expect(commit({ outputRoot: target })).resolves.toMatchObject({ run: { status: 'completed' } })
    await expect(readFile(join(stale, 'keep.txt'), 'utf8')).resolves.toBe('stale diagnostic')
  })

  it('normalizes collection ordering while keeping runtime telemetry out of semantic identity', async () => {
    const firstTarget = await outputRoot()
    const first = await commit({ outputRoot: firstTarget })
    const reordered = prepared()
    reordered.result.telemetry = { ...reordered.result.telemetry, durationMs: 999, toolCalls: 12 }
    reordered.artifacts = [...reordered.artifacts].reverse()
    reordered.domainMutations = [...reordered.domainMutations].reverse()
    reordered.evidenceProjections = [...reordered.evidenceProjections].reverse()
    const second = await commit({ outputRoot: await outputRoot(), prepared: reordered })

    expect(second.run.semanticOutputFingerprint).toBe(first.run.semanticOutputFingerprint)
    expect(second.run.outputPaths).toEqual(first.run.outputPaths)
  })
})
