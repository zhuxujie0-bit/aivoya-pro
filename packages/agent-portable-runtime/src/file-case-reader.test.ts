import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { computeAgentCanonicalFingerprint } from '@aivoya/contracts'

import { FileCaseReader } from './file-case-reader.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const RUN_ID = '33333333-3333-4333-8333-333333333333'
const SKILL_RUN_ID = '44444444-4444-4444-8444-444444444444'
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
    agentId: 'xiwei',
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
    referenceKind: 'knowledge_evidence',
    sourceType: 'tenant_document',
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

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

async function createCaseRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'aivoya-portable-case-'))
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

describe('FileCaseReader', () => {
  it('opens one exact case and exposes deterministic provider-neutral read ports', async () => {
    const root = await createCaseRoot()
    const snapshot = await FileCaseReader.open(root)

    expect(snapshot.manifest.caseId).toBe('xiwei-build-completed')
    expect(snapshot.input).toEqual(input())
    expect(snapshot.inputContentFingerprint).toBe(INPUT_FINGERPRINT)
    expect(snapshot.inputFingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(snapshot.inputFingerprint).not.toBe(snapshot.inputContentFingerprint)
    expect(snapshot.artifacts.map(({ identity }) => identity.artifactId)).toEqual(['bundle-1'])
    expect(snapshot.evidence.map(({ id }) => id)).toEqual(['evidence-1'])
    expect(snapshot.sources.map(({ id }) => id)).toEqual(['source-1'])
    expect(snapshot.sources[0]).toEqual({
      id: 'source-1',
      mediaType: 'text/plain',
      sha256: sha256(await readFile(join(root, 'sources/product.txt'))),
      sizeBytes: 26,
    })
    expect(JSON.stringify(snapshot.sources)).not.toContain(root)
    expect(snapshot.providerFixtures.map(({ id }) => id)).toEqual(['fixture-1'])

    const artifactIdentity = {
      artifactId: 'bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: ARTIFACT_NATIVE_FINGERPRINT,
      contentFingerprint: ARTIFACT_FINGERPRINT,
      tenantId: TENANT_ID,
      entityId: 'product-1',
    }
    await expect(snapshot.ports.readArtifact(artifactIdentity)).resolves.toEqual({
      identity: artifactIdentity,
      canonicalJson: artifact().canonicalJson,
      evidenceIds: ['evidence-1'],
    })
    await expect(snapshot.ports.readEvidence('evidence-1')).resolves.toEqual(evidence())
    await expect(snapshot.ports.readSource('source-1')).resolves.toEqual(
      new Uint8Array(await readFile(join(root, 'sources/product.txt'))),
    )
    await expect(snapshot.ports.readProviderFixture('fixture-1')).resolves.toEqual(providerFixture().canonicalJson)
  })

  it('rejects a missing declared file before exposing any ports', async () => {
    const root = await createCaseRoot()
    await rm(join(root, 'evidence/evidence-1.json'))
    const failure = await FileCaseReader.open(root).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toMatch(/evidence-1|missing/i)
    expect((failure as Error).message).not.toContain(root)
  })

  it('rejects manifest and content identity mismatches', async () => {
    const root = await createCaseRoot()
    await writeJson(join(root, 'artifacts/bundle-1.json'), { ...artifact(), tenantId: ACTOR_ID })
    await expect(FileCaseReader.open(root)).rejects.toThrow(/artifact|identity|tenant/i)
  })

  it('rejects artifact content changed without updating its content fingerprint', async () => {
    const root = await createCaseRoot()
    await writeJson(join(root, 'artifacts/bundle-1.json'), {
      ...artifact(),
      canonicalJson: { productId: 'product-1', facts: { canonicalName: 'Tampered' } },
    })
    await expect(FileCaseReader.open(root)).rejects.toThrow(/artifact|content|fingerprint/i)
  })

  it('rejects evidence content changed without updating its content fingerprint', async () => {
    const root = await createCaseRoot()
    await writeJson(join(root, 'evidence/evidence-1.json'), {
      ...evidence(),
      claim: 'Tampered evidence claim.',
    })
    await expect(FileCaseReader.open(root)).rejects.toThrow(/evidence|content|fingerprint/i)
  })

  it('rejects artifact evidence lineage that is not closed by the case manifest', async () => {
    const root = await createCaseRoot()
    await writeJson(join(root, 'artifacts/bundle-1.json'), {
      ...artifact(),
      evidenceIds: ['missing-evidence'],
    })
    await expect(FileCaseReader.open(root)).rejects.toThrow(/artifact|evidence|closure/i)
  })

  it('rejects input context and input fingerprint mismatches', async () => {
    const root = await createCaseRoot()
    await writeJson(join(root, 'input.json'), {
      ...input(),
      context: { ...context(), actorId: '99999999-9999-4999-8999-999999999999' },
    })
    await expect(FileCaseReader.open(root)).rejects.toThrow(/input|context|fingerprint/i)
  })

  it('rejects invalid UTF-8 and oversized JSON before parsing', async () => {
    const invalidRoot = await createCaseRoot()
    await writeFile(join(invalidRoot, 'input.json'), Buffer.from([0xc3, 0x28]))
    await expect(FileCaseReader.open(invalidRoot)).rejects.toThrow(/UTF-8|decode/i)

    const oversizedRoot = await createCaseRoot()
    await writeFile(
      join(oversizedRoot, 'input.json'),
      JSON.stringify({ ...input(), data: { blob: '界'.repeat(400_000) } }),
      'utf8',
    )
    await expect(FileCaseReader.open(oversizedRoot)).rejects.toThrow(/1 MiB|size|large/i)
  })

  it('rejects duplicate object keys instead of silently accepting last-wins JSON', async () => {
    const root = await createCaseRoot()
    const rawInput = JSON.stringify(input()).replace(
      '"productId":"product-1"',
      '"productId":"shadow","productId":"product-1"',
    )
    await writeFile(join(root, 'input.json'), rawInput, 'utf8')

    await expect(FileCaseReader.open(root)).rejects.toThrow(/duplicate|JSON|key/i)
  })

  it('enforces one aggregate 1 MiB budget across all portable JSON files', async () => {
    const root = await createCaseRoot()
    const manifest = JSON.parse(await readFile(join(root, 'case.json'), 'utf8')) as Record<string, unknown>
    const largeContent = { blob: 'x'.repeat(550_000) }
    const largeArtifacts = [2, 3].map((suffix) => ({
      id: `bundle-${suffix}`,
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: `bundle/${suffix}`,
      fingerprint: String(suffix).repeat(64),
      contentFingerprint: computeAgentCanonicalFingerprint(largeContent),
      tenantId: TENANT_ID,
      entityId: 'product-1',
      path: `artifacts/bundle-${suffix}.json`,
    }))
    manifest.artifacts = [...(manifest.artifacts as unknown[]), ...largeArtifacts]
    await writeJson(join(root, 'case.json'), manifest)
    await Promise.all(largeArtifacts.map((entry) => writeJson(join(root, entry.path), {
      artifactId: entry.id,
      entityId: entry.entityId,
      artifactType: entry.artifactType,
      schemaVersion: entry.schemaVersion,
      version: entry.version,
      fingerprint: entry.fingerprint,
      contentFingerprint: entry.contentFingerprint,
      tenantId: entry.tenantId,
      canonicalJson: largeContent,
      evidenceIds: ['evidence-1'],
    })))

    await expect(FileCaseReader.open(root)).rejects.toThrow(/aggregate|1 MiB|budget|size/i)
  })

  it('rejects source size or digest mismatches', async () => {
    const root = await createCaseRoot()
    await writeFile(join(root, 'sources/product.txt'), 'tampered source', 'utf8')
    await expect(FileCaseReader.open(root)).rejects.toThrow(/source|sha256|size|digest/i)
  })

  it('rejects provider fixture fingerprint mismatches', async () => {
    const root = await createCaseRoot()
    await writeJson(join(root, 'providers/observations.json'), {
      ...providerFixture(),
      canonicalJson: { observations: [] },
    })
    await expect(FileCaseReader.open(root)).rejects.toThrow(/provider|fingerprint/i)
  })

  it('rejects symlink escape even when the manifest path is otherwise valid', async () => {
    const root = await createCaseRoot()
    const outside = await mkdtemp(join(tmpdir(), 'aivoya-portable-outside-'))
    roots.push(outside)
    const outsideFile = join(outside, 'evidence.json')
    await writeJson(outsideFile, evidence())
    await rm(join(root, 'evidence/evidence-1.json'))
    await symlink(outsideFile, join(root, 'evidence/evidence-1.json'))

    await expect(FileCaseReader.open(root)).rejects.toThrow(/symlink|escape|outside|contain/i)
  })

  it('requires full artifact identity and declared logical ids at read time', async () => {
    const snapshot = await FileCaseReader.open(await createCaseRoot())
    await expect(snapshot.ports.readArtifact({
      artifactId: 'bundle-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/2',
      fingerprint: ARTIFACT_NATIVE_FINGERPRINT,
      contentFingerprint: ARTIFACT_FINGERPRINT,
      tenantId: TENANT_ID,
      entityId: 'product-1',
    })).rejects.toThrow(/identity|artifact/i)
    await expect(snapshot.ports.readEvidence('undeclared')).rejects.toThrow(/evidence/i)
    await expect(snapshot.ports.readSource('undeclared')).rejects.toThrow(/source/i)
    await expect(snapshot.ports.readProviderFixture('undeclared')).rejects.toThrow(/fixture/i)
  })
})
