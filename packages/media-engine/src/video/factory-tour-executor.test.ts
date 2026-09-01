import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  MediaProviderError,
  type GeneratedMediaObject,
  type MediaProvider,
  type MediaProviderRequest,
  type MediaReferenceInput,
} from '../media-provider.js'
import { computeProductAssetContextFingerprint } from '../prompt-spec.js'
import type { Storyboard } from './shared.js'
import {
  createFactoryTourExecutor,
  FACTORY_TOUR_EXECUTION_INPUT_VERSION,
  type FactoryTourExecutionInput,
  type FactoryTourExecutionPorts,
  type FactoryTourResolvedEvidence,
} from './factory-tour-executor.js'
import { FACTORY_TOUR_DISCLOSURE, type FactoryTourFamily, type ProductAssetContext } from './factory-tour-contract.js'
import type { CanonicalFactoryTourProcessStep } from './factory-tour-workflow.js'

const TENANT_ID = '10000000-0000-4000-8000-000000000001'
const PRODUCT_A_ID = '10000000-0000-4000-8000-00000000000a'
const PRODUCT_B_ID = '10000000-0000-4000-8000-00000000000b'
const ENTRY_A_ID = '20000000-0000-4000-8000-00000000000a'
const ENTRY_B_ID = '20000000-0000-4000-8000-00000000000b'
const VERSION_A_ID = '30000000-0000-4000-8000-00000000000a'
const VERSION_B_ID = '30000000-0000-4000-8000-00000000000b'
const EVIDENCE_A_ID = '40000000-0000-4000-8000-00000000000a'
const EVIDENCE_B_ID = '40000000-0000-4000-8000-00000000000b'
const FILE_A_ID = '50000000-0000-4000-8000-00000000000a'
const FILE_B_ID = '50000000-0000-4000-8000-00000000000b'

const REFERENCE_BYTES = {
  ASSEMBLY: pngBytes('offline-water-cooler-reference'),
  MACHINING_FORMING: pngBytes('offline-machined-part-reference'),
} as const

type Fixture = Readonly<{
  family: FactoryTourFamily
  context: ProductAssetContext
  resolved: FactoryTourResolvedEvidence
  input: FactoryTourExecutionInput
  reference: MediaReferenceInput
  storyboard: Storyboard
}>

type MediaCallLog = {
  storyboards: string[]
  frames: MediaProviderRequest[]
  clips: MediaProviderRequest[]
  assemblies: Array<Parameters<FactoryTourExecutionPorts['assembler']['assemble']>[0]>
  inspections: Array<Parameters<FactoryTourExecutionPorts['artifactInspector']['verify']>[0]>
}

function fixture(family: FactoryTourFamily): Fixture {
  const assembly = family === 'ASSEMBLY'
  const productId = assembly ? PRODUCT_A_ID : PRODUCT_B_ID
  const entryId = assembly ? ENTRY_A_ID : ENTRY_B_ID
  const versionId = assembly ? VERSION_A_ID : VERSION_B_ID
  const evidenceId = assembly ? EVIDENCE_A_ID : EVIDENCE_B_ID
  const productFileId = assembly ? FILE_A_ID : FILE_B_ID
  const referenceBytes = REFERENCE_BYTES[family]
  const unsigned = {
    schemaVersion: 'product-asset-context/1' as const,
    productId,
    productVersion: assembly ? 7 : 3,
    knowledge: [{ entryId, versionId, versionNumber: 2, evidenceIds: [evidenceId] }],
    evidenceBindings: [{ evidenceId, productFileId, knowledgeVersionIds: [versionId] }],
    sourceFiles: [{
      productFileId,
      sha256: sha256(referenceBytes),
      mimeType: 'image/png',
      size: String(referenceBytes.byteLength),
      kind: 'IMAGE' as const,
    }],
    referenceAssets: [],
  }
  const context: ProductAssetContext = {
    ...unsigned,
    fingerprint: computeProductAssetContextFingerprint(unsigned),
    issuedAt: '2026-08-28T08:00:00.000Z',
  }
  const operations = assembly
    ? [
        ['ultrasonic welding', 'Pump assembly'],
        ['braided hose connection', 'Waterway assembly'],
        ['connector installation', 'Final assembly'],
        ['leak testing', 'Quality control'],
      ] as const
    : [
        ['metal blank cutting', 'Material preparation'],
        ['CNC milling', 'Machining'],
        ['surface finishing', 'Finishing'],
        ['dimensional inspection', 'Quality control'],
      ] as const
  const processSteps: CanonicalFactoryTourProcessStep[] = operations.map(([station, segment], index) => ({
    seq: index + 1,
    station,
    segment,
    knowledgeVersionId: versionId,
    evidenceIds: [evidenceId],
  }))
  const body = operations.map(([station, segment]) => `${segment} includes ${station}.`).join(' ')
  const resolved: FactoryTourResolvedEvidence = {
    tenantId: TENANT_ID,
    productStatus: 'ACTIVE',
    context,
    productName: assembly ? '360 mm all-in-one liquid cooler' : 'Precision formed metal enclosure',
    knowledge: [{
      entryId,
      versionId,
      versionNumber: 2,
      dimension: 'FACTS',
      title: assembly ? 'Evidence-bound assembly flow' : 'Evidence-bound machining and forming flow',
      body,
      confidence: 96,
      evidenceIds: [evidenceId],
    }],
    evidenceBindings: context.evidenceBindings,
    processSteps,
  }
  const storyboard: Storyboard = {
    genre: 'Factory tour',
    hook: 'Evidence-bound production',
    tone: 'industrial',
    totalDurationS: 24,
    shots: Array.from({ length: 6 }, (_, index) => ({
      index,
      durationS: 4,
      scene: `Untrusted draft scene ${index}`,
      camera: index === 1 ? 'macro close-up' : 'tracking',
      firstFramePrompt: `Untrusted draft prompt ${index}`,
    })),
  }
  return {
    family,
    context,
    resolved,
    storyboard,
    reference: { sha256: sha256(referenceBytes), mimeType: 'image/png', bytes: referenceBytes },
    input: {
      schemaVersion: FACTORY_TOUR_EXECUTION_INPUT_VERSION,
      executionVersion: 'offline-fixture-v1',
      tenantId: TENANT_ID,
      product: { productId, productVersion: context.productVersion },
      context,
      family,
      language: 'en',
      aspectRatio: '16:9',
      templateVersion: '1.0.0',
      idempotencyKey: `fixture/${family.toLocaleLowerCase('en-US')}/stable-001`,
    },
  }
}

function deterministicPorts(
  selected: Fixture,
  overrides: Partial<FactoryTourExecutionPorts> = {},
): { ports: FactoryTourExecutionPorts; calls: MediaCallLog } {
  const calls: MediaCallLog = {
    storyboards: [], frames: [], clips: [], assemblies: [], inspections: [],
  }
  const frameProvider: MediaProvider = {
    providerKey: 'offline-frame-fixture',
    model: 'deterministic-v1',
    maxReferenceImages: 8,
    async generate(input) {
      calls.frames.push(input)
      return [generatedFrame(input)]
    },
  }
  const clipProvider: MediaProvider = {
    providerKey: 'offline-clip-fixture',
    model: 'deterministic-v1',
    maxReferenceImages: 1,
    async generate(input) {
      calls.clips.push(input)
      const durationMs = input.request.kind === 'VIDEO' ? input.request.durationSeconds * 1_000 : 4_000
      return [{
        bytes: mp4Bytes(`clip:${input.idempotencyKey}:${input.references[0]?.sha256}`),
        mimeType: 'video/mp4',
        width: 854,
        height: 480,
        durationMs,
      }]
    },
  }
  const ports: FactoryTourExecutionPorts = {
    evidence: {
      async resolve() {
        return selected.resolved
      },
    },
    storyboard: {
      async create(input) {
        calls.storyboards.push(input.idempotencyKey)
        return selected.storyboard
      },
    },
    references: {
      async load() {
        return [selected.reference]
      },
    },
    frameProvider,
    clipProvider,
    assembler: {
      async assemble(input) {
        calls.assemblies.push(input)
        return {
          kind: 'INLINE_BYTES',
          bytes: mp4Bytes(`final:${input.disclosure}:${input.clips.map(({ sha256: digest }) => digest).join(':')}`),
        }
      },
    },
    artifactInspector: {
      async verify(input) {
        calls.inspections.push(input)
        if (input.artifact.kind !== 'INLINE_BYTES') throw new Error('fixture expects inline bytes')
        return {
          mimeType: 'video/mp4',
          byteLength: input.artifact.bytes.byteLength,
          width: 854,
          height: 480,
          durationMs: input.expectedClips.reduce((sum, clip) => sum + (clip.media.durationMs ?? 0), 0),
          sha256: sha256(input.artifact.bytes),
          disclosure: input.disclosure,
          consumedClipSha256: input.expectedClips.map(({ sha256: digest }) => digest),
        }
      },
    },
    ...overrides,
  }
  return { ports, calls }
}

function generatedFrame(input: MediaProviderRequest): GeneratedMediaObject {
  return {
    bytes: pngBytes(`frame:${input.idempotencyKey}:${input.promptSpec.fingerprint}`),
    mimeType: 'image/png',
    width: 854,
    height: 480,
  }
}

describe.each([
  ['Family A assembly', 'ASSEMBLY' as const],
  ['Family B machining/forming', 'MACHINING_FORMING' as const],
])('factory-tour executor offline fixture: %s', (_name, family) => {
  it('returns one evidence-bound synthetic MP4 result with a bounded receipt', async () => {
    const selected = fixture(family)
    const { ports, calls } = deterministicPorts(selected)
    const executor = createFactoryTourExecutor(ports)

    const first = await executor.execute(selected.input)
    const second = await executor.execute(selected.input)

    expect(first).toEqual(second)
    expect(first.status).toBe('SUCCEEDED')
    if (first.status !== 'SUCCEEDED') return
    expect(first.identity).toEqual({
      tenantId: TENANT_ID,
      productId: selected.context.productId,
      productVersion: selected.context.productVersion,
      contextFingerprint: selected.context.fingerprint,
      family,
    })
    expect(first.disclosure).toBe(FACTORY_TOUR_DISCLOSURE)
    expect(first.artifact.mimeType).toBe('video/mp4')
    expect(first.artifact.disclosure).toBe(FACTORY_TOUR_DISCLOSURE)
    expect(first.artifact.sha256).toMatch(/^[a-f0-9]{64}$/u)
    expect(first.receipt.shots).toHaveLength(6)
    expect(first.receipt.shots.map(({ role }) => role))
      .toEqual(['ESTABLISHING', 'PROCESS', 'PROCESS', 'PROCESS', 'QUALITY', 'DISPATCH'])
    expect(first.receipt.shots[0]).not.toHaveProperty('process')
    expect(first.usedReferences.evidenceIds).toEqual([selected.context.knowledge[0]!.evidenceIds[0]])
    expect(first.usedReferences.evidenceBindings).toEqual(selected.resolved.evidenceBindings)
    expect(calls.storyboards).toHaveLength(2)
    expect(new Set(calls.storyboards).size).toBe(1)
    expect(calls.frames).toHaveLength(12)
    expect(calls.clips).toHaveLength(12)
    expect(new Set(calls.frames.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(6)
    expect(new Set(calls.clips.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(6)
    expect(calls.assemblies).toHaveLength(2)
    expect(calls.inspections).toHaveLength(2)
    expect(new Set(calls.assemblies.map(({ idempotencyKey }) => idempotencyKey)).size).toBe(1)
    expect(calls.assemblies.every(({ tenantId }) => tenantId === TENANT_ID)).toBe(true)
    expect(first.receipt.artifact?.sha256).toBe(first.artifact.sha256)
    expect(calls.clips.every(({ references }) => references.length === 1
      && sha256(references[0]!.bytes) === references[0]!.sha256)).toBe(true)

    const serialized = JSON.stringify(first)
    expect(serialized).not.toContain('offline-frame-fixture')
    expect(serialized).not.toContain('deterministic-v1')
    expect(serialized).not.toContain('promptSpec')
    expect(serialized).not.toMatch(/api[_-]?key/iu)

    const prompts = calls.frames.slice(0, 6).map(({ promptSpec }) => promptSpec.prompt).join('\n')
    expect(prompts).toContain('Establishing shot: show a generic exterior or wide factory-building')
    if (family === 'ASSEMBLY') {
      expect(prompts).toContain('Family A / PRODUCT ASSEMBLY')
      expect(prompts).not.toContain('Evidence-bound station data: {"station":"CNC')
    } else {
      expect(prompts).toContain('Family B / MACHINING AND FORMING')
      expect(prompts).toContain('metal blank cutting')
      expect(prompts).toContain('surface finishing')
    }
  })
})

describe('factory-tour executor fail-closed boundaries', () => {
  it('scopes plans and paid-operation keys to the tenant', async () => {
    const selected = fixture('ASSEMBLY')
    const otherTenantId = '10000000-0000-4000-8000-000000000002'
    const other: Fixture = {
      ...selected,
      input: { ...selected.input, tenantId: otherTenantId },
      resolved: { ...selected.resolved, tenantId: otherTenantId },
    }
    const first = deterministicPorts(selected)
    const second = deterministicPorts(other)
    const firstResult = await createFactoryTourExecutor(first.ports).execute(selected.input)
    const secondResult = await createFactoryTourExecutor(second.ports).execute(other.input)

    expect(firstResult.status).toBe('SUCCEEDED')
    expect(secondResult.status).toBe('SUCCEEDED')
    if (firstResult.status !== 'SUCCEEDED' || secondResult.status !== 'SUCCEEDED') return
    expect(firstResult.receipt.planFingerprint).not.toBe(secondResult.receipt.planFingerprint)
    expect(first.calls.frames[0]!.idempotencyKey).not.toBe(second.calls.frames[0]!.idempotencyKey)
    expect(first.calls.assemblies[0]!.idempotencyKey).not.toBe(second.calls.assemblies[0]!.idempotencyKey)
  })

  it('rejects forbidden request fields before resolving any product data', async () => {
    const selected = fixture('ASSEMBLY')
    let resolutions = 0
    const { ports } = deterministicPorts(selected, {
      evidence: { async resolve() { resolutions += 1; return selected.resolved } },
    })
    const result = await createFactoryTourExecutor(ports).execute({
      ...selected.input,
      prompt: 'show anything',
      provider: 'external',
      model: 'unsafe-model',
      apiKey: 'secret-value',
    } as FactoryTourExecutionInput)

    expect(result.status).toBe('FAILED')
    if (result.status !== 'FAILED') return
    expect(result.failure).toMatchObject({ code: 'INPUT_INVALID', stage: 'VALIDATE_INPUT', retryable: false })
    expect(resolutions).toBe(0)
    expect(JSON.stringify(result)).not.toContain('secret-value')
  })

  it('rejects cross-product identity and a stale context fingerprint', async () => {
    const selected = fixture('ASSEMBLY')
    const { ports } = deterministicPorts(selected)
    const executor = createFactoryTourExecutor(ports)
    const crossProduct = await executor.execute({
      ...selected.input,
      product: { ...selected.input.product, productId: PRODUCT_B_ID },
    })
    const stale = await executor.execute({
      ...selected.input,
      context: { ...selected.context, fingerprint: 'f'.repeat(64) },
    })

    expect(crossProduct.status === 'FAILED' && crossProduct.failure.code).toBe('INPUT_INVALID')
    expect(stale.status === 'FAILED' && stale.failure.code).toBe('CONTEXT_STALE')
  })

  it('rejects missing Evidence closure, bad reference bytes, and Family drift', async () => {
    const assembly = fixture('ASSEMBLY')
    const badEvidence = deterministicPorts(assembly, {
      evidence: {
        async resolve() {
          return {
            ...assembly.resolved,
            evidenceBindings: [],
          }
        },
      },
    })
    const badReference = deterministicPorts(assembly, {
      references: {
        async load() {
          return [{ ...assembly.reference, bytes: bytes('wrong-reference-bytes') }]
        },
      },
    })
    const machining = fixture('MACHINING_FORMING')
    const familyDrift = deterministicPorts(machining)

    const evidenceResult = await createFactoryTourExecutor(badEvidence.ports).execute(assembly.input)
    const referenceResult = await createFactoryTourExecutor(badReference.ports).execute(assembly.input)
    const driftResult = await createFactoryTourExecutor(familyDrift.ports).execute({
      ...machining.input,
      family: 'ASSEMBLY',
    })
    const reverseDriftResult = await createFactoryTourExecutor(deterministicPorts(assembly).ports).execute({
      ...assembly.input,
      family: 'MACHINING_FORMING',
    })

    expect(evidenceResult.status === 'FAILED' && evidenceResult.failure.code).toBe('CONTEXT_STALE')
    expect(referenceResult.status === 'FAILED' && referenceResult.failure.code).toBe('REFERENCE_INVALID')
    expect(driftResult.status === 'FAILED' && driftResult.failure.code).toBe('PLAN_INVALID')
    expect(reverseDriftResult.status === 'FAILED' && reverseDriftResult.failure.code).toBe('PLAN_INVALID')
    expect(badReference.calls.frames).toHaveLength(0)
    expect(familyDrift.calls.frames).toHaveLength(0)
  })

  it('rejects malformed provider output with a stable generation failure', async () => {
    const selected = fixture('ASSEMBLY')
    const { ports } = deterministicPorts(selected, {
      frameProvider: {
        providerKey: 'malformed-provider',
        model: 'malformed-model',
        maxReferenceImages: 8,
        async generate() {
          return [null] as never
        },
      },
    })
    const result = await createFactoryTourExecutor(ports).execute(selected.input)

    expect(result.status === 'FAILED' && result.failure).toMatchObject({
      code: 'FRAME_GENERATION_FAILED',
      stage: 'GENERATE_FRAMES',
    })
  })

  it('classifies unknown assembler errors by stage, not by message text', async () => {
    const selected = fixture('ASSEMBLY')
    const { ports } = deterministicPorts(selected, {
      assembler: {
        async assemble() {
          throw new Error('REFERENCE timeout with CONTEXT details')
        },
      },
    })
    const result = await createFactoryTourExecutor(ports).execute(selected.input)

    expect(result.status === 'FAILED' && result.failure).toMatchObject({
      code: 'STITCH_FAILED',
      stage: 'STITCH',
    })
  })

  it('sanitizes provider failures and never returns the provider cause', async () => {
    const selected = fixture('ASSEMBLY')
    const cause = new Error('provider raw body contains credential=do-not-return')
    const { ports } = deterministicPorts(selected, {
      frameProvider: {
        providerKey: 'paid-provider',
        model: 'private-model',
        maxReferenceImages: 8,
        async generate() {
          throw new MediaProviderError('MEDIA_PROVIDER_TIMEOUT', true, { cause })
        },
      },
    })
    const result = await createFactoryTourExecutor(ports).execute(selected.input)

    expect(result.status).toBe('FAILED')
    if (result.status !== 'FAILED') return
    expect(result.failure).toMatchObject({
      code: 'FRAME_GENERATION_FAILED',
      stage: 'GENERATE_FRAMES',
      retryable: true,
    })
    expect(JSON.stringify(result)).not.toContain('do-not-return')
    expect(JSON.stringify(result)).not.toContain('paid-provider')
    expect(JSON.stringify(result)).not.toContain('private-model')
  })

  it('rejects non-MP4 bytes even when an inspector reports plausible metadata', async () => {
    const selected = fixture('ASSEMBLY')
    const { ports } = deterministicPorts(selected, {
      assembler: {
        async assemble() {
          return { kind: 'INLINE_BYTES', bytes: bytes('not-an-mp4') }
        },
      },
    })
    const result = await createFactoryTourExecutor(ports).execute(selected.input)

    expect(result.status === 'FAILED' && result.failure).toMatchObject({
      code: 'OUTPUT_INVALID',
      stage: 'VALIDATE_OUTPUT',
    })
  })

  it('honors an already-aborted signal without calling external ports', async () => {
    const selected = fixture('ASSEMBLY')
    let resolutions = 0
    const { ports } = deterministicPorts(selected, {
      evidence: { async resolve() { resolutions += 1; return selected.resolved } },
    })
    const controller = new AbortController()
    controller.abort()
    const result = await createFactoryTourExecutor(ports).execute(selected.input, controller.signal)

    expect(result.status === 'FAILED' && result.failure).toMatchObject({
      code: 'ABORTED',
      stage: 'VALIDATE_INPUT',
    })
    expect(resolutions).toBe(0)
  })
})

function pngBytes(value: string): Uint8Array {
  return joinBytes(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), bytes(value))
}

function mp4Bytes(value: string): Uint8Array {
  return joinBytes(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]), bytes(value))
}

function joinBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const joined = new Uint8Array(left.byteLength + right.byteLength)
  joined.set(left)
  joined.set(right, left.byteLength)
  return joined
}

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

function sha256(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}
