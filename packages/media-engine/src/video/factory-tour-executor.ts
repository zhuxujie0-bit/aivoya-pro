import { createHash } from 'node:crypto'

import {
  type GeneratedMediaObject,
  type MediaProvider,
  MediaProviderError,
  type MediaReferenceInput,
} from '../media-provider.js'
import {
  compilePromptSpec,
  computeProductAssetContextFingerprint,
  PromptSpecError,
  type ResolvedProductAssetContext,
} from '../prompt-spec.js'
import type { Storyboard } from './shared.js'
import {
  FACTORY_TOUR_DISCLOSURE,
  parseProductAssetContext,
  productAssetContextFingerprintPayload,
  type FactoryTourAspectRatio,
  type FactoryTourFamily,
  type ProductAssetContext,
  type ProductAssetEvidenceBindingRef,
} from './factory-tour-contract.js'
import {
  buildFactoryTourClipRequest,
  buildFactoryTourWorkflowPlan,
  type CanonicalFactoryTourProcessStep,
  type FactoryTourWorkflowPlan,
} from './factory-tour-workflow.js'

export const FACTORY_TOUR_EXECUTION_INPUT_VERSION = 'factory-tour-execution-input/1' as const
export const FACTORY_TOUR_EXECUTION_RESULT_VERSION = 'factory-tour-execution-result/1' as const
export const FACTORY_TOUR_RECEIPT_VERSION = 'factory-tour-receipt/1' as const

export type FactoryTourExecutionInput = Readonly<{
  schemaVersion: typeof FACTORY_TOUR_EXECUTION_INPUT_VERSION
  executionVersion: string
  tenantId: string
  product: Readonly<{ productId: string; productVersion: number }>
  context: ProductAssetContext
  family: FactoryTourFamily
  language: string
  aspectRatio: FactoryTourAspectRatio
  templateVersion: string
  idempotencyKey: string
}>

export type FactoryTourEvidenceBinding = ProductAssetEvidenceBindingRef

export type FactoryTourResolvedEvidence = ResolvedProductAssetContext & Readonly<{
  tenantId: string
  productStatus: 'ACTIVE'
  evidenceBindings: readonly FactoryTourEvidenceBinding[]
  processSteps: readonly CanonicalFactoryTourProcessStep[]
}>

export type FactoryTourEvidencePort = Readonly<{
  resolve(input: Readonly<{
    tenantId: string
    productId: string
    productVersion: number
    context: ProductAssetContext
    family: FactoryTourFamily
    signal: AbortSignal
  }>): Promise<FactoryTourResolvedEvidence>
}>

export type FactoryTourStoryboardPort = Readonly<{
  /** Must return the same persisted storyboard for a repeated key or fail without regenerating it. */
  create(input: Readonly<{
    family: FactoryTourFamily
    resolved: FactoryTourResolvedEvidence
    language: string
    aspectRatio: FactoryTourAspectRatio
    idempotencyKey: string
    signal: AbortSignal
  }>): Promise<Storyboard>
}>

export type FactoryTourReferencePort = Readonly<{
  load(input: Readonly<{
    tenantId: string
    productId: string
    context: ProductAssetContext
    signal: AbortSignal
  }>): Promise<readonly MediaReferenceInput[]>
}>

export type FactoryTourOutputMetadata = Readonly<{
  mimeType: 'video/mp4'
  byteLength: number
  width: number
  height: number
  durationMs: number
  sha256: string
  /**
   * What this artifact IS: a fact about provenance (a synthetic, AI-generated visualization), not
   * about whether anything is visibly burned into the frames. Compliance for this line is enforced
   * upstream in the storyboard — `COMPLIANCE_RULE` in the writer prompt and the "合规" judge dimension
   * in `genres.ts` — not by pixel-level inspection here.
   */
  disclosure: typeof FACTORY_TOUR_DISCLOSURE
}>

export type FactoryTourArtifactCandidate =
  | Readonly<{ kind: 'INLINE_BYTES'; bytes: Uint8Array }>
  | Readonly<{ kind: 'CONTROLLED_OBJECT'; objectKey: string }>

export type FactoryTourMp4Artifact = FactoryTourArtifactCandidate & FactoryTourOutputMetadata

export type FactoryTourAssemblyClip = Readonly<{
  ordinal: number
  sha256: string
  media: GeneratedMediaObject
}>

export type FactoryTourArtifactVerification = FactoryTourOutputMetadata & Readonly<{
  consumedClipSha256: readonly string[]
}>

export type FactoryTourAssemblerPort = Readonly<{
  /**
   * Must burn the disclosure into the MP4 and atomically persist/replay the same artifact for a
   * repeated tenant-scoped idempotency key; it must never duplicate assembly or storage side effects.
   */
  assemble(input: Readonly<{
    tenantId: string
    clips: readonly FactoryTourAssemblyClip[]
    aspectRatio: FactoryTourAspectRatio
    disclosure: typeof FACTORY_TOUR_DISCLOSURE
    idempotencyKey: string
    signal: AbortSignal
  }>): Promise<FactoryTourArtifactCandidate>
}>

export type FactoryTourArtifactInspectorPort = Readonly<{
  /**
   * Independently probes inline bytes or the controlled object: MP4 container/tracks, actual media
   * metadata, ordered clip consumption, and burn-in disclosure provenance. It must not trust assembler metadata.
   */
  verify(input: Readonly<{
    tenantId: string
    artifact: FactoryTourArtifactCandidate
    expectedClips: readonly FactoryTourAssemblyClip[]
    aspectRatio: FactoryTourAspectRatio
    disclosure: typeof FACTORY_TOUR_DISCLOSURE
    signal: AbortSignal
  }>): Promise<FactoryTourArtifactVerification>
}>

export type FactoryTourExecutionPorts = Readonly<{
  evidence: FactoryTourEvidencePort
  storyboard: FactoryTourStoryboardPort
  references: FactoryTourReferencePort
  frameProvider: MediaProvider
  clipProvider: MediaProvider
  assembler: FactoryTourAssemblerPort
  artifactInspector: FactoryTourArtifactInspectorPort
}>

export type FactoryTourPorts = FactoryTourExecutionPorts

export type FactoryTourExecutionIdentity = Readonly<{
  tenantId: string
  productId: string
  productVersion: number
  contextFingerprint: string
  family: FactoryTourFamily
}>

export type FactoryTourUsedReferences = Readonly<{
  productFiles: ProductAssetContext['sourceFiles']
  knowledgeVersions: ProductAssetContext['knowledge']
  evidenceIds: readonly string[]
  evidenceBindings: readonly FactoryTourEvidenceBinding[]
  referenceAssets: ProductAssetContext['referenceAssets']
}>

export type FactoryTourShotReceipt = Readonly<{
  ordinal: number
  role: 'ESTABLISHING' | 'PROCESS' | 'QUALITY' | 'DISPATCH'
  process?: Readonly<{
    knowledgeVersionId: string
    evidenceIds: readonly string[]
  }>
  framePromptFingerprint: string
  frameSha256: string
  clipPromptFingerprint: string
  clipSha256: string
  durationMs: number
}>

export type FactoryTourArtifactReceipt = Readonly<{
  kind: FactoryTourMp4Artifact['kind']
  sha256: string
  byteLength: number
  width: number
  height: number
  durationMs: number
  objectKeyDigest?: string
}>

export type FactoryTourExecutionReceipt = Readonly<{
  schemaVersion: typeof FACTORY_TOUR_RECEIPT_VERSION
  executionVersion: string
  idempotencyDigest: string
  planFingerprint?: string
  shots: readonly FactoryTourShotReceipt[]
  artifact?: FactoryTourArtifactReceipt
  fingerprint: string
}>

export type BoundedFactoryTourReceipt = FactoryTourExecutionReceipt

export type FactoryTourFailureCode =
  | 'INPUT_INVALID'
  | 'CONTEXT_STALE'
  | 'REFERENCE_INVALID'
  | 'PLAN_INVALID'
  | 'FRAME_GENERATION_FAILED'
  | 'CLIP_GENERATION_FAILED'
  | 'STITCH_FAILED'
  | 'OUTPUT_INVALID'
  | 'ABORTED'
  | 'UNEXPECTED'

export type FactoryTourFailureStage =
  | 'VALIDATE_INPUT'
  | 'RESOLVE_EVIDENCE'
  | 'LOAD_REFERENCES'
  | 'CREATE_STORYBOARD'
  | 'BUILD_PLAN'
  | 'GENERATE_FRAMES'
  | 'GENERATE_CLIPS'
  | 'STITCH'
  | 'VERIFY_ARTIFACT'
  | 'VALIDATE_OUTPUT'

export type SanitizedFactoryTourFailure = Readonly<{
  code: FactoryTourFailureCode
  stage: FactoryTourFailureStage
  retryable: boolean
  reason: string
}>

export type FactoryTourExecutionSuccess = Readonly<{
  schemaVersion: typeof FACTORY_TOUR_EXECUTION_RESULT_VERSION
  status: 'SUCCEEDED'
  identity: FactoryTourExecutionIdentity
  disclosure: typeof FACTORY_TOUR_DISCLOSURE
  usedReferences: FactoryTourUsedReferences
  artifact: FactoryTourMp4Artifact
  receipt: FactoryTourExecutionReceipt
}>

export type FactoryTourExecutionFailure = Readonly<{
  schemaVersion: typeof FACTORY_TOUR_EXECUTION_RESULT_VERSION
  status: 'FAILED'
  identity?: FactoryTourExecutionIdentity
  disclosure: typeof FACTORY_TOUR_DISCLOSURE
  failure: SanitizedFactoryTourFailure
  receipt: FactoryTourExecutionReceipt
}>

export type FactoryTourExecutionResult = FactoryTourExecutionSuccess | FactoryTourExecutionFailure

export interface FactoryTourExecutor {
  execute(input: FactoryTourExecutionInput, signal?: AbortSignal): Promise<FactoryTourExecutionResult>
}

export function createFactoryTourExecutor(ports: FactoryTourExecutionPorts): FactoryTourExecutor {
  return {
    async execute(rawInput, externalSignal = new AbortController().signal) {
      let stage: FactoryTourFailureStage = 'VALIDATE_INPUT'
      let input: FactoryTourExecutionInput | undefined
      let identity: FactoryTourExecutionIdentity | undefined
      let plan: FactoryTourWorkflowPlan | undefined
      const shotReceipts: FactoryTourShotReceipt[] = []
      try {
        input = parseExecutionInput(rawInput)
        assertNotAborted(externalSignal)
        identity = identityFor(input)

        stage = 'RESOLVE_EVIDENCE'
        const resolved = await ports.evidence.resolve({
          tenantId: input.tenantId,
          productId: input.product.productId,
          productVersion: input.product.productVersion,
          context: input.context,
          family: input.family,
          signal: externalSignal,
        })
        assertResolvedEvidence(input, resolved)
        assertNotAborted(externalSignal)

        stage = 'LOAD_REFERENCES'
        const references = await ports.references.load({
          tenantId: input.tenantId,
          productId: input.product.productId,
          context: input.context,
          signal: externalSignal,
        })
        assertReferences(input.context, references)
        const canonicalReferences = [...references]
          .sort((left, right) => left.sha256.localeCompare(right.sha256))
        if (canonicalReferences.length > ports.frameProvider.maxReferenceImages) {
          throw new ExecutionFault('REFERENCE_INVALID', false)
        }
        assertNotAborted(externalSignal)

        stage = 'CREATE_STORYBOARD'
        const storyboard = await ports.storyboard.create({
          family: input.family,
          resolved,
          language: input.language,
          aspectRatio: input.aspectRatio,
          idempotencyKey: storyboardIdempotencyKey(input),
          signal: externalSignal,
        })
        stage = 'BUILD_PLAN'
        try {
          plan = buildFactoryTourWorkflowPlan({
            tenantId: input.tenantId,
            resolved,
            family: input.family,
            storyboard,
            processSteps: resolved.processSteps,
            language: input.language,
            aspectRatio: input.aspectRatio,
            templateVersion: input.templateVersion,
          })
        } catch {
          throw new ExecutionFault('PLAN_INVALID', false)
        }
        assertPlan(input, plan)

        stage = 'GENERATE_FRAMES'
        const frames: Array<Readonly<{
          media: GeneratedMediaObject
          sha256: string
          promptFingerprint: string
        }>> = []
        for (const shot of plan.shots) {
          assertNotAborted(externalSignal)
          const promptSpec = compilePromptSpec(shot.frameRequest, resolved)
          const generated = await ports.frameProvider.generate({
            request: shot.frameRequest,
            promptSpec,
            references: canonicalReferences,
            idempotencyKey: childIdempotencyKey(input, plan, 'frame', shot.ordinal),
            signal: externalSignal,
          })
          const frame = exactlyOne(generated, 'FRAME_GENERATION_FAILED')
          assertFrame(frame, input.aspectRatio)
          frames.push({ media: frame, sha256: sha256(frame.bytes), promptFingerprint: promptSpec.fingerprint })
        }

        stage = 'GENERATE_CLIPS'
        const clips: FactoryTourAssemblyClip[] = []
        for (const shot of plan.shots) {
          assertNotAborted(externalSignal)
          let clipRequest: ReturnType<typeof buildFactoryTourClipRequest>
          try {
            clipRequest = buildFactoryTourClipRequest({
              plan,
              shotOrdinal: shot.ordinal,
              tenantId: input.tenantId,
              context: input.context,
            })
          } catch {
            throw new ExecutionFault('PLAN_INVALID', false)
          }
          const promptSpec = compilePromptSpec(clipRequest, resolved)
          const frame = frames[shot.ordinal]!
          if (ports.clipProvider.maxReferenceImages < 1) {
            throw new ExecutionFault('REFERENCE_INVALID', false)
          }
          const generated = await ports.clipProvider.generate({
            request: clipRequest,
            promptSpec,
            references: [{
              sha256: frame.sha256,
              mimeType: frame.media.mimeType as MediaReferenceInput['mimeType'],
              bytes: frame.media.bytes,
            }],
            idempotencyKey: childIdempotencyKey(input, plan, 'clip', shot.ordinal),
            signal: externalSignal,
          })
          const clip = exactlyOne(generated, 'CLIP_GENERATION_FAILED')
          assertClip(clip, shot.durationSeconds, input.aspectRatio)
          const clipSha256 = sha256(clip.bytes)
          clips.push({ ordinal: shot.ordinal, sha256: clipSha256, media: clip })
          shotReceipts.push({
            ordinal: shot.ordinal,
            role: shot.intent.role,
            ...(shot.intent.process ? {
              process: {
                knowledgeVersionId: shot.intent.process.knowledgeVersionId,
                evidenceIds: [...shot.intent.process.evidenceIds],
              },
            } : {}),
            framePromptFingerprint: frame.promptFingerprint,
            frameSha256: frame.sha256,
            clipPromptFingerprint: promptSpec.fingerprint,
            clipSha256,
            durationMs: clip.durationMs!,
          })
        }

        stage = 'STITCH'
        assertNotAborted(externalSignal)
        const candidate = await ports.assembler.assemble({
          tenantId: input.tenantId,
          clips,
          aspectRatio: input.aspectRatio,
          disclosure: FACTORY_TOUR_DISCLOSURE,
          idempotencyKey: childIdempotencyKey(input, plan, 'stitch', 0),
          signal: externalSignal,
        })

        stage = 'VERIFY_ARTIFACT'
        const verification = await ports.artifactInspector.verify({
          tenantId: input.tenantId,
          artifact: candidate,
          expectedClips: clips,
          aspectRatio: input.aspectRatio,
          disclosure: FACTORY_TOUR_DISCLOSURE,
          signal: externalSignal,
        })

        stage = 'VALIDATE_OUTPUT'
        const artifact = validateAndMaterializeArtifact(candidate, verification, clips, input.aspectRatio)
        const receipt = buildReceipt(input, plan, shotReceipts, artifact)
        return {
          schemaVersion: FACTORY_TOUR_EXECUTION_RESULT_VERSION,
          status: 'SUCCEEDED',
          identity,
          disclosure: FACTORY_TOUR_DISCLOSURE,
          usedReferences: usedReferences(input.context, resolved.evidenceBindings),
          artifact,
          receipt,
        }
      } catch (error) {
        return {
          schemaVersion: FACTORY_TOUR_EXECUTION_RESULT_VERSION,
          status: 'FAILED',
          ...(identity ? { identity } : {}),
          disclosure: FACTORY_TOUR_DISCLOSURE,
          failure: sanitizeFailure(error, stage, externalSignal),
          receipt: buildReceipt(input, plan, shotReceipts),
        }
      }
    },
  }
}

class ExecutionFault extends Error {
  constructor(readonly code: FactoryTourFailureCode, readonly retryable: boolean) {
    super(code)
    this.name = 'ExecutionFault'
  }
}

function parseExecutionInput(raw: unknown): FactoryTourExecutionInput {
  const value = asRecord(raw)
  exactKeys(value, [
    'schemaVersion', 'executionVersion', 'tenantId', 'product', 'context', 'family',
    'language', 'aspectRatio', 'templateVersion', 'idempotencyKey',
  ])
  if (value.schemaVersion !== FACTORY_TOUR_EXECUTION_INPUT_VERSION) invalid()
  const product = asRecord(value.product)
  exactKeys(product, ['productId', 'productVersion'])
  let context: ProductAssetContext
  try {
    context = parseProductAssetContext(value.context)
  } catch {
    invalid()
  }
  const tenantId = uuid(value.tenantId)
  const productId = uuid(product.productId)
  const productVersion = positiveInt(product.productVersion)
  if (productId !== context.productId || productVersion !== context.productVersion) invalid()
  const family = enumValue(value.family, ['ASSEMBLY', 'MACHINING_FORMING'] as const)
  const language = text(value.language, 2, 32)
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/u.test(language)) invalid()
  const aspectRatio = enumValue(value.aspectRatio, ['16:9', '9:16', '1:1', '4:3', '3:4'] as const)
  const executionVersion = version(value.executionVersion)
  const templateVersion = version(value.templateVersion)
  const idempotencyKey = text(value.idempotencyKey, 8, 200)
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/u.test(idempotencyKey)) invalid()
  const expected = computeProductAssetContextFingerprint(productAssetContextFingerprintPayload(context))
  if (context.fingerprint !== expected) throw new ExecutionFault('CONTEXT_STALE', false)
  return {
    schemaVersion: FACTORY_TOUR_EXECUTION_INPUT_VERSION,
    executionVersion,
    tenantId,
    product: { productId, productVersion },
    context,
    family,
    language,
    aspectRatio,
    templateVersion,
    idempotencyKey,
  }
}

function assertResolvedEvidence(
  input: FactoryTourExecutionInput,
  resolved: FactoryTourResolvedEvidence,
): void {
  if (resolved.tenantId !== input.tenantId
    || resolved.productStatus !== 'ACTIVE'
    || resolved.context.productId !== input.product.productId
    || resolved.context.productVersion !== input.product.productVersion
    || stableJson(resolved.context) !== stableJson(input.context)
    || !resolved.productName.trim()) {
    throw new ExecutionFault('CONTEXT_STALE', false)
  }
  assertEvidenceClosure(input.context, resolved.evidenceBindings)
  compilePromptSpec(buildProbeRequest(input), resolved)
}

function normalizeEvidenceBindings(
  bindings: readonly FactoryTourEvidenceBinding[],
): readonly FactoryTourEvidenceBinding[] {
  return bindings.map((binding) => ({
    evidenceId: binding.evidenceId,
    productFileId: binding.productFileId,
    knowledgeVersionIds: [...binding.knowledgeVersionIds].sort(),
  })).sort((left, right) => left.evidenceId.localeCompare(right.evidenceId))
}

function assertEvidenceClosure(
  context: ProductAssetContext,
  bindings: readonly FactoryTourEvidenceBinding[],
): void {
  if (stableJson(normalizeEvidenceBindings(bindings))
    !== stableJson(normalizeEvidenceBindings(context.evidenceBindings))) {
    throw new ExecutionFault('CONTEXT_STALE', false)
  }
  const expectedEvidenceIds = [...new Set(
    context.knowledge.flatMap(({ evidenceIds }) => evidenceIds),
  )].sort()
  const sourceFileIds = new Set(context.sourceFiles.map(({ productFileId }) => productFileId))
  if (!Array.isArray(bindings) || bindings.length !== expectedEvidenceIds.length) {
    throw new ExecutionFault('CONTEXT_STALE', false)
  }
  const seen = new Set<string>()
  for (const binding of bindings) {
    if (!binding || typeof binding !== 'object'
      || !expectedEvidenceIds.includes(binding.evidenceId)
      || seen.has(binding.evidenceId)
      || !sourceFileIds.has(binding.productFileId)
      || !Array.isArray(binding.knowledgeVersionIds)
      || binding.knowledgeVersionIds.length === 0
      || new Set(binding.knowledgeVersionIds).size !== binding.knowledgeVersionIds.length) {
      throw new ExecutionFault('CONTEXT_STALE', false)
    }
    seen.add(binding.evidenceId)
    const expectedKnowledgeVersions = context.knowledge
      .filter(({ evidenceIds }) => evidenceIds.includes(binding.evidenceId))
      .map(({ versionId }) => versionId)
      .sort()
    if (stableJson([...binding.knowledgeVersionIds].sort()) !== stableJson(expectedKnowledgeVersions)) {
      throw new ExecutionFault('CONTEXT_STALE', false)
    }
  }
}

function buildProbeRequest(input: FactoryTourExecutionInput) {
  return {
    context: input.context,
    purpose: 'factory_tour' as const,
    kind: 'IMAGE' as const,
    language: input.language,
    aspectRatio: input.aspectRatio,
    template: { templateId: 'factory-tour.workflow.frame' as const, version: input.templateVersion },
    factoryTourShot: {
      schemaVersion: 'factory-tour-shot/1' as const,
      family: input.family,
      role: 'ESTABLISHING' as const,
      ordinal: 0,
      totalShots: 3,
      camera: 'WIDE_STATIC' as const,
      disclosure: FACTORY_TOUR_DISCLOSURE,
    },
    count: 1 as const,
  }
}

function assertReferences(context: ProductAssetContext, references: unknown): asserts references is readonly MediaReferenceInput[] {
  if (!Array.isArray(references)) throw new ExecutionFault('REFERENCE_INVALID', false)
  const expectedSourceByDigest = new Map(
    context.sourceFiles
      .filter(({ kind }) => kind === 'IMAGE')
      .map(({ sha256: digest, mimeType, size }) => [digest, { mimeType, size: Number(size) }] as const),
  )
  const expected = [...new Set([
    ...context.referenceAssets.map(({ sha256: digest }) => digest),
    ...expectedSourceByDigest.keys(),
  ])].sort()
  const actual = references.map((reference) => {
    if (reference === null || typeof reference !== 'object' || Array.isArray(reference)) {
      throw new ExecutionFault('REFERENCE_INVALID', false)
    }
    const { sha256: digest, bytes, mimeType } = reference as Record<string, unknown>
    const expectedSource = expectedSourceByDigest.get(digest as string)
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest)
      || typeof mimeType !== 'string' || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
      || !(bytes instanceof Uint8Array) || !matchesImageMime(bytes, mimeType)
      || (expectedSource !== undefined && mimeType !== expectedSource.mimeType)
      || (expectedSource !== undefined && bytes.byteLength !== expectedSource.size)
      || sha256(bytes) !== digest) {
      throw new ExecutionFault('REFERENCE_INVALID', false)
    }
    return digest
  }).sort()
  if (new Set(actual).size !== actual.length
    || expected.length === 0 || stableJson(expected) !== stableJson(actual)) {
    throw new ExecutionFault('REFERENCE_INVALID', false)
  }
}

function assertPlan(input: FactoryTourExecutionInput, plan: FactoryTourWorkflowPlan): void {
  if (plan.tenantId !== input.tenantId
    || plan.productId !== input.product.productId
    || plan.contextFingerprint !== input.context.fingerprint
    || plan.family !== input.family
    || plan.language !== input.language
    || plan.aspectRatio !== input.aspectRatio
    || plan.templateVersion !== input.templateVersion
    || plan.disclosure !== FACTORY_TOUR_DISCLOSURE
    || plan.shots.length < 3 || plan.shots.length > 12
    || plan.shots.some((shot, index) => shot.ordinal !== index || shot.intent.totalShots !== plan.shots.length)
    || plan.shots[0]?.intent.role !== 'ESTABLISHING'
    || plan.shots.at(-1)?.intent.role !== 'DISPATCH') {
    throw new ExecutionFault('PLAN_INVALID', false)
  }
}

function assertFrame(frame: unknown, aspectRatio: FactoryTourAspectRatio): asserts frame is GeneratedMediaObject {
  const value = mediaRecord(frame, 'FRAME_GENERATION_FAILED')
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(value.mimeType as string)
    || !(value.bytes instanceof Uint8Array) || value.bytes.byteLength === 0
    || !matchesImageMime(value.bytes, value.mimeType as string)
    || !matchesAspectRatio(value.width as number, value.height as number, aspectRatio)
    || value.durationMs !== undefined) {
    throw new ExecutionFault('FRAME_GENERATION_FAILED', false)
  }
}

function assertClip(
  clip: unknown,
  durationSeconds: number,
  aspectRatio: FactoryTourAspectRatio,
): asserts clip is GeneratedMediaObject {
  const value = mediaRecord(clip, 'CLIP_GENERATION_FAILED')
  if (value.mimeType !== 'video/mp4'
    || !(value.bytes instanceof Uint8Array) || !looksLikeMp4(value.bytes)
    || !matchesAspectRatio(value.width as number, value.height as number, aspectRatio)
    || !Number.isFinite(value.durationMs) || (value.durationMs as number) <= 0
    || Math.abs((value.durationMs as number) - durationSeconds * 1_000) > 1_500) {
    throw new ExecutionFault('CLIP_GENERATION_FAILED', false)
  }
}

function validateAndMaterializeArtifact(
  candidate: unknown,
  verification: unknown,
  clips: readonly FactoryTourAssemblyClip[],
  aspectRatio: FactoryTourAspectRatio,
): FactoryTourMp4Artifact {
  if (candidate === null || typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new ExecutionFault('OUTPUT_INVALID', false)
  }
  const artifact = candidate as Record<string, unknown>
  let normalizedCandidate: FactoryTourArtifactCandidate
  if (artifact.kind === 'INLINE_BYTES') {
    const inlineBytes = artifact.bytes
    if (!(inlineBytes instanceof Uint8Array) || !looksLikeMp4(inlineBytes)) {
      throw new ExecutionFault('OUTPUT_INVALID', false)
    }
    normalizedCandidate = { kind: 'INLINE_BYTES', bytes: inlineBytes }
  } else if (artifact.kind === 'CONTROLLED_OBJECT') {
    const objectKey = artifact.objectKey
    if (typeof objectKey !== 'string' || !safeObjectKey(objectKey)) {
      throw new ExecutionFault('OUTPUT_INVALID', false)
    }
    normalizedCandidate = { kind: 'CONTROLLED_OBJECT', objectKey }
  } else {
    throw new ExecutionFault('OUTPUT_INVALID', false)
  }

  if (verification === null || typeof verification !== 'object' || Array.isArray(verification)) {
    throw new ExecutionFault('OUTPUT_INVALID', false)
  }
  const inspected = verification as Record<string, unknown>
  const expectedDuration = clips.reduce((sum, clip) => sum + (clip.media.durationMs ?? 0), 0)
  const expectedClipSha256 = clips.map(({ sha256: digest }) => digest)
  const consumedClipSha256 = inspected.consumedClipSha256
  const validMetadata = inspected.mimeType === 'video/mp4'
    && Number.isInteger(inspected.byteLength) && (inspected.byteLength as number) > 0
    && matchesAspectRatio(inspected.width as number, inspected.height as number, aspectRatio)
    && Number.isFinite(inspected.durationMs) && (inspected.durationMs as number) > 0
    && Math.abs((inspected.durationMs as number) - expectedDuration) <= 2_000
    && typeof inspected.sha256 === 'string' && /^[a-f0-9]{64}$/u.test(inspected.sha256)
    && inspected.disclosure === FACTORY_TOUR_DISCLOSURE
    && Array.isArray(consumedClipSha256)
    && consumedClipSha256.every((digest) => typeof digest === 'string')
    && stableJson(consumedClipSha256) === stableJson(expectedClipSha256)
  if (!validMetadata) throw new ExecutionFault('OUTPUT_INVALID', false)

  const metadata: FactoryTourOutputMetadata = {
    mimeType: 'video/mp4',
    byteLength: inspected.byteLength as number,
    width: inspected.width as number,
    height: inspected.height as number,
    durationMs: inspected.durationMs as number,
    sha256: inspected.sha256 as string,
    disclosure: FACTORY_TOUR_DISCLOSURE,
  }
  if (normalizedCandidate.kind === 'INLINE_BYTES') {
    if (normalizedCandidate.bytes.byteLength !== metadata.byteLength
      || sha256(normalizedCandidate.bytes) !== metadata.sha256) {
      throw new ExecutionFault('OUTPUT_INVALID', false)
    }
    return { ...normalizedCandidate, ...metadata }
  }
  return { ...normalizedCandidate, ...metadata }
}

function mediaRecord(
  value: unknown,
  code: 'FRAME_GENERATION_FAILED' | 'CLIP_GENERATION_FAILED',
): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ExecutionFault(code, false)
  }
  return value as Record<string, unknown>
}

function matchesImageMime(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    return bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
  }
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  return bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP'
}

function looksLikeMp4(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp'
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end))
}

function matchesAspectRatio(
  width: number,
  height: number,
  aspectRatio: FactoryTourAspectRatio,
): boolean {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return false
  const [expectedWidth, expectedHeight] = aspectRatio.split(':').map(Number)
  const expected = expectedWidth! / expectedHeight!
  return Math.abs(width / height - expected) / expected <= 0.03
}

function exactlyOne(
  values: unknown,
  code: 'FRAME_GENERATION_FAILED' | 'CLIP_GENERATION_FAILED',
): unknown {
  if (!Array.isArray(values) || values.length !== 1) throw new ExecutionFault(code, false)
  return values[0]
}

function identityFor(input: FactoryTourExecutionInput): FactoryTourExecutionIdentity {
  return {
    tenantId: input.tenantId,
    productId: input.product.productId,
    productVersion: input.product.productVersion,
    contextFingerprint: input.context.fingerprint,
    family: input.family,
  }
}

function usedReferences(
  context: ProductAssetContext,
  evidenceBindings: readonly FactoryTourEvidenceBinding[],
): FactoryTourUsedReferences {
  return {
    productFiles: context.sourceFiles,
    knowledgeVersions: context.knowledge,
    evidenceIds: [...new Set(context.knowledge.flatMap(({ evidenceIds }) => evidenceIds))].sort(),
    evidenceBindings: normalizeEvidenceBindings(evidenceBindings),
    referenceAssets: context.referenceAssets,
  }
}

function buildReceipt(
  input: FactoryTourExecutionInput | undefined,
  plan: FactoryTourWorkflowPlan | undefined,
  shots: readonly FactoryTourShotReceipt[],
  artifact?: FactoryTourMp4Artifact,
): FactoryTourExecutionReceipt {
  const artifactReceipt: FactoryTourArtifactReceipt | undefined = artifact
    ? {
        kind: artifact.kind,
        sha256: artifact.sha256,
        byteLength: artifact.byteLength,
        width: artifact.width,
        height: artifact.height,
        durationMs: artifact.durationMs,
        ...(artifact.kind === 'CONTROLLED_OBJECT' ? { objectKeyDigest: sha256(artifact.objectKey) } : {}),
      }
    : undefined
  const unsigned = {
    schemaVersion: FACTORY_TOUR_RECEIPT_VERSION,
    executionVersion: input?.executionVersion ?? 'unvalidated',
    idempotencyDigest: input ? sha256(`${input.tenantId}:${input.idempotencyKey}`) : sha256('unvalidated'),
    ...(plan ? { planFingerprint: plan.fingerprint } : {}),
    shots: shots.slice(0, 12),
    ...(artifactReceipt ? { artifact: artifactReceipt } : {}),
  } as const
  return { ...unsigned, fingerprint: sha256(stableJson(unsigned)) }
}

function storyboardIdempotencyKey(input: FactoryTourExecutionInput): string {
  return sha256(stableJson({
    parent: input.idempotencyKey,
    tenantId: input.tenantId,
    executionVersion: input.executionVersion,
    contextFingerprint: input.context.fingerprint,
    family: input.family,
    stage: 'storyboard',
  }))
}

function childIdempotencyKey(
  input: FactoryTourExecutionInput,
  plan: FactoryTourWorkflowPlan,
  stage: 'frame' | 'clip' | 'stitch',
  ordinal: number,
): string {
  return sha256(stableJson({
    parent: input.idempotencyKey,
    tenantId: input.tenantId,
    executionVersion: input.executionVersion,
    planFingerprint: plan.fingerprint,
    stage,
    ordinal,
  }))
}

function sanitizeFailure(
  error: unknown,
  stage: FactoryTourFailureStage,
  signal: AbortSignal,
): SanitizedFactoryTourFailure {
  if (signal.aborted || (error instanceof MediaProviderError && error.code === 'MEDIA_PROVIDER_ABORTED')) {
    return failure('ABORTED', stage, false)
  }
  if (error instanceof ExecutionFault) return failure(error.code, stage, error.retryable)
  if (error instanceof MediaProviderError) {
    const code = stage === 'GENERATE_FRAMES'
      ? 'FRAME_GENERATION_FAILED'
      : stage === 'GENERATE_CLIPS'
        ? 'CLIP_GENERATION_FAILED'
        : 'UNEXPECTED'
    return failure(code, stage, error.retryable)
  }
  if (error instanceof PromptSpecError) {
    if (error.code === 'PRODUCT_ASSET_CONTEXT_VISUAL_SOURCE_REQUIRED') {
      return failure('REFERENCE_INVALID', stage, false)
    }
    if (error.code === 'FACTORY_TOUR_WORKFLOW_TEMPLATE_MISMATCH'
      || error.code === 'FACTORY_TOUR_PROCESS_EVIDENCE_MISMATCH'
      || error.code === 'FACTORY_TOUR_FAMILY_MISMATCH') {
      return failure('PLAN_INVALID', stage, false)
    }
    return failure('CONTEXT_STALE', stage, false)
  }
  const defaults: Record<FactoryTourFailureStage, FactoryTourFailureCode> = {
    VALIDATE_INPUT: 'INPUT_INVALID',
    RESOLVE_EVIDENCE: 'UNEXPECTED',
    LOAD_REFERENCES: 'UNEXPECTED',
    CREATE_STORYBOARD: 'UNEXPECTED',
    BUILD_PLAN: 'PLAN_INVALID',
    GENERATE_FRAMES: 'FRAME_GENERATION_FAILED',
    GENERATE_CLIPS: 'CLIP_GENERATION_FAILED',
    STITCH: 'STITCH_FAILED',
    VERIFY_ARTIFACT: 'OUTPUT_INVALID',
    VALIDATE_OUTPUT: 'OUTPUT_INVALID',
  }
  return failure(defaults[stage], stage, false)
}

function failure(
  code: FactoryTourFailureCode,
  stage: FactoryTourFailureStage,
  retryable: boolean,
): SanitizedFactoryTourFailure {
  const reasons: Record<FactoryTourFailureCode, string> = {
    INPUT_INVALID: 'The structured request is invalid.',
    CONTEXT_STALE: 'The confirmed product context is stale or inconsistent.',
    REFERENCE_INVALID: 'A confirmed reference is missing or inconsistent.',
    PLAN_INVALID: 'The evidence-bound factory-tour plan is invalid.',
    FRAME_GENERATION_FAILED: 'A first frame could not be generated safely.',
    CLIP_GENERATION_FAILED: 'A video clip could not be generated safely.',
    STITCH_FAILED: 'The ordered clips could not be assembled safely.',
    OUTPUT_INVALID: 'The final MP4 descriptor is invalid.',
    ABORTED: 'The factory-tour execution was cancelled.',
    UNEXPECTED: 'The factory-tour execution failed safely.',
  }
  return { code, stage, retryable, reason: reasons[code] }
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new ExecutionFault('ABORTED', false)
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid()
  return value as Record<string, unknown>
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): void {
  if (Object.keys(value).length !== expected.length || expected.some((key) => !(key in value))
    || Object.keys(value).some((key) => !expected.includes(key))) invalid()
}

function invalid(): never {
  throw new ExecutionFault('INPUT_INVALID', false)
}

function uuid(value: unknown): string {
  const parsed = text(value, 36, 36)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(parsed)) invalid()
  return parsed
}

function positiveInt(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1) invalid()
  return value as number
}

function version(value: unknown): string {
  const parsed = text(value, 1, 80)
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(parsed)) invalid()
  return parsed
}

function text(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) invalid()
  return value.trim()
}

function enumValue<const Values extends readonly string[]>(value: unknown, values: Values): Values[number] {
  if (typeof value !== 'string' || !values.includes(value)) invalid()
  return value as Values[number]
}

function safeObjectKey(value: string): boolean {
  return value.length > 0 && value.length <= 1_024 && !value.startsWith('/') && !value.includes('..')
    && /^[A-Za-z0-9][A-Za-z0-9/_=+.,@-]*$/u.test(value)
}

function sha256(value: Uint8Array | string): string {
  return createHash('sha256').update(value).digest('hex')
}

function stableJson(value: unknown): string {
  if (value instanceof Uint8Array) return JSON.stringify({ byteLength: value.byteLength, sha256: sha256(value) })
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
