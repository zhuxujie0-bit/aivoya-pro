import { createHash } from 'node:crypto'

import {
  FACTORY_TOUR_DISCLOSURE,
  parseFactoryTourMediaRequest,
  productAssetContextFingerprintPayload,
  type FactoryTourClipRequest,
  type FactoryTourFamily,
  type FactoryTourFrameRequest,
  type FactoryTourShotIntent,
  type ProductAssetContext,
} from './factory-tour-contract.js'

import {
  compilePromptSpec,
  computeProductAssetContextFingerprint,
  type ResolvedProductAssetContext,
} from '../prompt-spec.js'
import type { Storyboard } from './shared.js'

export { FACTORY_TOUR_DISCLOSURE } from './factory-tour-contract.js'
export type { FactoryTourFamily } from './factory-tour-contract.js'
export const FACTORY_TOUR_WORKFLOW_VERSION = 'factory-tour-workflow/1' as const

export type CanonicalFactoryTourProcessStep = Readonly<{
  seq: number
  station: string
  segment?: string
  filmable?: boolean
  knowledgeVersionId: string
  evidenceIds: readonly string[]
}>

export type FactoryTourWorkflowShot = Readonly<{
  ordinal: number
  durationSeconds: number
  intent: FactoryTourShotIntent
  frameRequest: FactoryTourFrameRequest
  framePromptFingerprint: string
}>

export type FactoryTourWorkflowPlan = Readonly<{
  schemaVersion: typeof FACTORY_TOUR_WORKFLOW_VERSION
  tenantId: string
  productId: string
  contextFingerprint: string
  family: FactoryTourFamily
  language: string
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:3' | '3:4'
  templateVersion: string
  disclosure: typeof FACTORY_TOUR_DISCLOSURE
  storyboardFingerprint: string
  shots: readonly FactoryTourWorkflowShot[]
  fingerprint: string
}>

export type BuildFactoryTourWorkflowPlanInput = Readonly<{
  tenantId: string
  resolved: ResolvedProductAssetContext
  family: FactoryTourFamily
  storyboard: Storyboard
  processSteps: readonly CanonicalFactoryTourProcessStep[]
  language: string
  aspectRatio?: '16:9' | '9:16' | '1:1' | '4:3' | '3:4'
  templateVersion: string
}>

/**
 * Converts an LLM-authored storyboard into bounded media Port requests. The storyboard may influence
 * timing and camera style, but it cannot introduce processes or claims: every process shot is rebuilt
 * from a KnowledgeVersion/Evidence-bound process step.
 */
export function buildFactoryTourWorkflowPlan(
  input: BuildFactoryTourWorkflowPlanInput,
): FactoryTourWorkflowPlan {
  assertCurrentContext(input.resolved)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(input.tenantId)) {
    throw new Error('FACTORY_TOUR_TENANT_ID_INVALID')
  }
  const shotCount = input.storyboard.shots.length
  if (shotCount < 3 || shotCount > 12) throw new Error('FACTORY_TOUR_SHOT_COUNT_INVALID')
  if (!input.resolved.context.sourceFiles.some(({ kind }) => kind === 'IMAGE')
    && input.resolved.context.referenceAssets.length === 0) {
    throw new Error('FACTORY_TOUR_VISUAL_SOURCE_REQUIRED')
  }

  const steps = validateProcessSteps(input.processSteps, input.resolved, input.family)
  const qualitySteps = steps.filter((step) => isQualityStep(step))
  const quality = qualitySteps.at(-1)
  if (!quality) throw new Error('FACTORY_TOUR_QUALITY_STEP_REQUIRED')
  const processCount = Math.max(0, shotCount - 3)
  const processPool = steps.filter((step) => !isQualityStep(step))
  if (processPool.length < processCount) throw new Error('FACTORY_TOUR_PROCESS_COVERAGE_INSUFFICIENT')
  const selectedProcesses = selectAcrossSequence(processPool, processCount)

  let processIndex = 0
  const shots = input.storyboard.shots.map((storyboardShot, ordinal): FactoryTourWorkflowShot => {
    const role = ordinal === 0
      ? 'ESTABLISHING'
      : ordinal === shotCount - 1
        ? 'DISPATCH'
        : ordinal === shotCount - 2
          ? 'QUALITY'
          : 'PROCESS'
    const process = role === 'QUALITY'
      ? processReference(quality)
      : role === 'PROCESS'
        ? processReference(selectedProcesses[processIndex++]!)
        : undefined
    const intent: FactoryTourShotIntent = {
      schemaVersion: 'factory-tour-shot/1',
      family: input.family,
      role,
      ordinal,
      totalShots: shotCount,
      camera: cameraIntent(storyboardShot.camera, role),
      ...(process ? { process } : {}),
      disclosure: FACTORY_TOUR_DISCLOSURE,
    }
    const frameRequest = parseFactoryTourMediaRequest({
      context: input.resolved.context,
      purpose: 'factory_tour',
      kind: 'IMAGE',
      language: input.language,
      aspectRatio: input.aspectRatio ?? '16:9',
      template: {
        templateId: 'factory-tour.workflow.frame',
        version: input.templateVersion,
      },
      factoryTourShot: intent,
      count: 1,
    }) as FactoryTourFrameRequest
    const framePromptFingerprint = compilePromptSpec(frameRequest, input.resolved).fingerprint
    return {
      ordinal,
      durationSeconds: clampDuration(storyboardShot.durationS),
      intent,
      frameRequest,
      framePromptFingerprint,
    }
  })

  const storyboardFingerprint = sha256(stableJson({
    contextFingerprint: input.resolved.context.fingerprint,
    storyboard: input.storyboard,
  }))
  const unsigned = {
    schemaVersion: FACTORY_TOUR_WORKFLOW_VERSION,
    tenantId: input.tenantId,
    productId: input.resolved.context.productId,
    contextFingerprint: input.resolved.context.fingerprint,
    family: input.family,
    language: input.language,
    aspectRatio: input.aspectRatio ?? '16:9',
    templateVersion: input.templateVersion,
    disclosure: FACTORY_TOUR_DISCLOSURE,
    storyboardFingerprint,
    shots,
  } as const
  return { ...unsigned, fingerprint: sha256(stableJson(unsigned)) }
}

/**
 * Rebuilds one approved shot as a video request while preserving the exact product context. The
 * executor binds the generated first-frame bytes by SHA-256 through the provider-neutral media port;
 * this function refuses product, Knowledge, source-file, reference-asset, or plan drift.
 */
export function buildFactoryTourClipRequest(input: Readonly<{
  plan: FactoryTourWorkflowPlan
  shotOrdinal: number
  tenantId: string
  context: ProductAssetContext
}>): FactoryTourClipRequest {
  const { fingerprint, ...unsignedPlan } = input.plan
  if (fingerprint !== sha256(stableJson(unsignedPlan))) {
    throw new Error('FACTORY_TOUR_PLAN_FINGERPRINT_MISMATCH')
  }
  const shot = input.plan.shots[input.shotOrdinal]
  if (!shot || shot.ordinal !== input.shotOrdinal) throw new Error('FACTORY_TOUR_SHOT_NOT_FOUND')
  const expectedFingerprint = computeProductAssetContextFingerprint(
    productAssetContextFingerprintPayload(input.context),
  )
  if (input.tenantId !== input.plan.tenantId
    || input.context.fingerprint !== expectedFingerprint
    || input.context.productId !== input.plan.productId
    || input.context.productVersion !== shot.frameRequest.context.productVersion
    || stableJson(input.context.knowledge) !== stableJson(shot.frameRequest.context.knowledge)
    || stableJson(input.context.sourceFiles) !== stableJson(shot.frameRequest.context.sourceFiles)
    || stableJson(input.context.referenceAssets) !== stableJson(shot.frameRequest.context.referenceAssets)) {
    throw new Error('FACTORY_TOUR_FRAME_CONTEXT_MISMATCH')
  }
  return parseFactoryTourMediaRequest({
    context: input.context,
    purpose: 'factory_tour',
    kind: 'VIDEO',
    language: shot.frameRequest.language,
    aspectRatio: shot.frameRequest.aspectRatio,
    template: {
      templateId: 'factory-tour.workflow.clip',
      version: shot.frameRequest.template.version,
    },
    factoryTourShot: shot.intent,
    durationSeconds: shot.durationSeconds,
  }) as FactoryTourClipRequest
}

function assertCurrentContext(resolved: ResolvedProductAssetContext): void {
  const context = resolved.context
  const expected = computeProductAssetContextFingerprint(productAssetContextFingerprintPayload(context))
  if (context.fingerprint !== expected) throw new Error('FACTORY_TOUR_CONTEXT_FINGERPRINT_MISMATCH')
}

function validateProcessSteps(
  raw: readonly CanonicalFactoryTourProcessStep[],
  resolved: ResolvedProductAssetContext,
  family: FactoryTourFamily,
): readonly CanonicalFactoryTourProcessStep[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new Error('FACTORY_TOUR_PROCESS_STEPS_REQUIRED')
  }
  const steps = raw.filter(({ filmable }) => filmable !== false).toSorted((left, right) => left.seq - right.seq)
  if (steps.length === 0) throw new Error('FACTORY_TOUR_PROCESS_STEPS_REQUIRED')
  if (new Set(steps.map(({ seq }) => seq)).size !== steps.length
    || steps.some(({ seq, station }) => !Number.isInteger(seq) || seq < 1 || !safeInline(station))) {
    throw new Error('FACTORY_TOUR_PROCESS_STEP_INVALID')
  }
  for (const step of steps) {
    if (step.segment !== undefined && !safeInline(step.segment)) {
      throw new Error('FACTORY_TOUR_PROCESS_STEP_INVALID')
    }
    const source = resolved.knowledge.find(({ versionId }) => versionId === step.knowledgeVersionId)
    if (!source
      || stableJson([...source.evidenceIds].sort()) !== stableJson([...step.evidenceIds].sort())) {
      throw new Error('FACTORY_TOUR_PROCESS_EVIDENCE_MISMATCH')
    }
    const fact = normalize(`${source.title} ${source.body}`)
    if (!fact.includes(normalize(step.station))
      || (step.segment && !fact.includes(normalize(step.segment)))) {
      throw new Error('FACTORY_TOUR_PROCESS_EVIDENCE_MISMATCH')
    }
    const operation = `${step.station} ${step.segment ?? ''}`
    if (family === 'ASSEMBLY' && machiningTerms(operation)) {
      throw new Error('FACTORY_TOUR_FAMILY_MISMATCH')
    }
    if (family === 'MACHINING_FORMING' && assemblyOnlyTerms(operation)) {
      throw new Error('FACTORY_TOUR_FAMILY_MISMATCH')
    }
    if (family === 'MACHINING_FORMING' && !isQualityStep(step)
      && !machiningFormingTerms(operation)) {
      throw new Error('FACTORY_TOUR_FAMILY_MISMATCH')
    }
  }
  return steps
}

function processReference(step: CanonicalFactoryTourProcessStep) {
  return {
    station: step.station.trim(),
    ...(step.segment ? { segment: step.segment.trim() } : {}),
    knowledgeVersionId: step.knowledgeVersionId,
    evidenceIds: [...step.evidenceIds],
  }
}

function selectAcrossSequence<T>(values: readonly T[], count: number): readonly T[] {
  if (count === 0) return []
  if (count === 1) return [values[Math.floor((values.length - 1) / 2)]!]
  return Array.from({ length: count }, (_, index) => (
    values[Math.round(index * (values.length - 1) / (count - 1))]!
  ))
}

function cameraIntent(
  camera: string,
  role: FactoryTourShotIntent['role'],
): FactoryTourShotIntent['camera'] {
  if (role === 'ESTABLISHING') return 'WIDE_STATIC'
  if (role === 'DISPATCH') return 'TRACKING'
  if (role === 'QUALITY') return 'FIXED_DETAIL'
  if (/macro|特写|detail|close/iu.test(camera)) return 'MACRO'
  if (/track|follow|跟|移/iu.test(camera)) return 'TRACKING'
  if (/push|推/iu.test(camera)) return 'SLOW_PUSH'
  return 'FIXED_DETAIL'
}

function isQualityStep(step: CanonicalFactoryTourProcessStep): boolean {
  return /(?:质量|检测|检验|测试|测漏|试验|inspection|quality|test|measurement|metrology)/iu
    .test(step.station)
}

function assemblyOnlyTerms(value: string): boolean {
  return /(?:装配|组装|接线|布线|接管|接头安装|水管连接|软管连接|包装|打包|assembly|wiring|hose\s*connection|connector\s*installation|packing|packaging)/iu
    .test(value)
}

function machiningTerms(value: string): boolean {
  return /(?:冲压|数控|机加工|铣削|车削|切削|切割|折弯|成形|锻造|磨削|去毛刺|表面处理|毛坯|cnc|machining|machine\s*tool|milling|turning|stamping|cutting|forming|forging|grinding|deburring|surface\s*finish|metal\s*blank|sheet\s*metal)/iu
    .test(value)
}

function machiningFormingTerms(value: string): boolean {
  return machiningTerms(value)
}

function safeInline(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length > 0 && trimmed.length <= 120 && !/[\p{Cc}\p{Cf}]/u.test(trimmed)
}

function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/gu, '')
}

function clampDuration(value: number): number {
  if (!Number.isFinite(value)) throw new Error('FACTORY_TOUR_DURATION_INVALID')
  return Math.max(4, Math.min(6, Math.round(value)))
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}
