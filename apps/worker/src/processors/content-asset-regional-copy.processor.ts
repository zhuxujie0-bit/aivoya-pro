import { createHash } from 'node:crypto'

import {
  compileContentAssetRegionalCopy,
  type RegionalCopyModelPort,
} from '@aivoya/buyer-qualification'
import {
  contentAssetRegionalCopyInputSchema,
  contentAssetProductProfileSchema,
  type ContentAssetProductProfile,
  type ContentAssetRegionalCopy,
  type ContentAssetRegionalCopyEvidenceRef,
  type ContentAssetRegionalCopyImmutableFact,
  type ContentAssetRegionalCopyInput,
  type ContentAssetRegionalCopyLocale,
} from '@aivoya/contracts'

import type { RegionalCopyModelProfile } from '../generation/content-asset-regional-copy-model.js'
import { JobExecutionError } from './job-errors.js'
import type { ProcessorContext } from './job-processor.js'

export const CONTENT_ASSET_REGIONAL_COPY_LOCALES = Object.freeze(['zh-CN', 'en-US'] as const)

export interface ContentAssetRegionalCopyBundleInput {
  schemaVersion: 'content-asset-regional-copy-bundle-input/1'
  profileReviewStatus: 'PENDING_REVIEW' | 'APPROVED'
  sourceProfileFingerprint: string
  companyVoiceVersion?: string
  promptProfileVersion: string
  modelProfileVersion: string
  regionProfileVersions: Record<ContentAssetRegionalCopyLocale, string>
  productProfile: ContentAssetProductProfile
  evidenceRefs: ContentAssetRegionalCopyEvidenceRef[]
  immutableFacts: ContentAssetRegionalCopyImmutableFact[]
}

export type ContentAssetRegionalCopyBundleArtifact = Readonly<{
  schemaVersion: 'content-asset-regional-copy-bundle/1'
  artifactVersion: 1
  artifactFingerprint: string
  inputFingerprint: string
  sourceProfileFingerprint: string
  provider: RegionalCopyModelProfile['provider']
  model: string
  modelProfileVersion: string
  promptProfileVersion: string
  regionProfileVersions: Readonly<Record<ContentAssetRegionalCopyLocale, string>>
  copies: Readonly<Record<ContentAssetRegionalCopyLocale, ContentAssetRegionalCopy>>
}>

export type StoredContentAssetRegionalCopyBundle = Readonly<{
  id: string
  version: number
  artifact: ContentAssetRegionalCopyBundleArtifact
}>

export type RegionalCopyArtifactAcquisition =
  | Readonly<{ status: 'ACQUIRED' }>
  | Readonly<{ status: 'SUCCEEDED'; artifact: StoredContentAssetRegionalCopyBundle }>
  | Readonly<{ status: 'FAILED'; errorCode: string }>
  | Readonly<{ status: 'IN_PROGRESS' }>

export interface ContentAssetRegionalCopyArtifactStore {
  /** Implementations must make this acquisition atomic per tenant + idempotencyKey. */
  acquire(input: Readonly<{
    tenantId: string
    jobId: string
    generation: number
    idempotencyKey: string
    inputFingerprint: string
    sourceProfileFingerprint: string
  }>): Promise<RegionalCopyArtifactAcquisition>
  complete(input: Readonly<{
    tenantId: string
    jobId: string
    generation: number
    idempotencyKey: string
    artifact: ContentAssetRegionalCopyBundleArtifact
  }>): Promise<StoredContentAssetRegionalCopyBundle>
  fail(input: Readonly<{
    tenantId: string
    jobId: string
    generation: number
    idempotencyKey: string
    inputFingerprint: string
    sourceProfileFingerprint: string
    promptProfileVersion: string
    modelProfileVersion: string
    regionProfileVersions: Readonly<Record<ContentAssetRegionalCopyLocale, string>>
    completedLocales: readonly ContentAssetRegionalCopyLocale[]
    errorCode: string
  }>): Promise<void>
}

export interface RegionalCopyModelPortFactory {
  readonly profile: RegionalCopyModelProfile
  create(context: Readonly<{
    tenantId: string
    requestId: string
    signal: AbortSignal
  }>): RegionalCopyModelPort
}

export type ContentAssetRegionalCopyBundleProcessorResult = Readonly<{
  type: 'content.asset-regional-copy-bundle.v1'
  payload: Readonly<{
    artifactId: string
    artifactVersion: number
    artifactFingerprint: string
    sourceProfileFingerprint: string
    locales: typeof CONTENT_ASSET_REGIONAL_COPY_LOCALES
    provider: RegionalCopyModelProfile['provider']
    model: string
    modelProfileVersion: string
    promptProfileVersion: string
    regionProfileVersions: Readonly<Record<ContentAssetRegionalCopyLocale, string>>
    copyFingerprints: Readonly<Record<ContentAssetRegionalCopyLocale, string>>
  }>
}>

export class ContentAssetRegionalCopyProcessor {
  constructor(private readonly dependencies: Readonly<{
    modelPorts: RegionalCopyModelPortFactory
    artifacts: ContentAssetRegionalCopyArtifactStore
  }>) {}

  async execute(
    rawInput: unknown,
    context: ProcessorContext,
  ): Promise<ContentAssetRegionalCopyBundleProcessorResult> {
    let input: ContentAssetRegionalCopyBundleInput
    try {
      input = parseBundleInput(rawInput)
    } catch {
      throw executionError('JOB_INPUT_INVALID')
    }
    if (input.modelProfileVersion !== this.dependencies.modelPorts.profile.modelProfileVersion) {
      throw executionError('CONTENT_ASSET_REGIONAL_COPY_PROFILE_MISMATCH')
    }

    const inputFingerprint = bundleInputFingerprint(input)
    const idempotencyKey = idempotencyKeyForFingerprint(inputFingerprint)
    context.signal.throwIfAborted()
    const acquisition = await this.dependencies.artifacts.acquire({
      tenantId: context.tenantId,
      jobId: context.jobId,
      generation: context.generation,
      idempotencyKey,
      inputFingerprint,
      sourceProfileFingerprint: input.sourceProfileFingerprint,
    })
    if (acquisition.status === 'SUCCEEDED') return result(acquisition.artifact)
    if (acquisition.status === 'FAILED') throw executionError(acquisition.errorCode)
    if (acquisition.status === 'IN_PROGRESS') {
      throw new JobExecutionError(
        'CONTENT_ASSET_REGIONAL_COPY_IN_PROGRESS',
        'CONTENT_ASSET_REGIONAL_COPY_IN_PROGRESS',
        true,
      )
    }
    await checkpoint(context, 10)

    const port = this.dependencies.modelPorts.create({
      tenantId: context.tenantId,
      requestId: context.jobId,
      signal: context.signal,
    })
    const copies = {} as Record<ContentAssetRegionalCopyLocale, ContentAssetRegionalCopy>
    const completedLocales: ContentAssetRegionalCopyLocale[] = []
    for (const [index, locale] of CONTENT_ASSET_REGIONAL_COPY_LOCALES.entries()) {
      context.signal.throwIfAborted()
      const compiled = await compileContentAssetRegionalCopy(localeInput(input, locale), port)
      if (compiled.status === 'FAILED') {
        await this.dependencies.artifacts.fail({
          tenantId: context.tenantId,
          jobId: context.jobId,
          generation: context.generation,
          idempotencyKey,
          inputFingerprint,
          sourceProfileFingerprint: input.sourceProfileFingerprint,
          promptProfileVersion: input.promptProfileVersion,
          modelProfileVersion: input.modelProfileVersion,
          regionProfileVersions: Object.freeze({ ...input.regionProfileVersions }),
          completedLocales: Object.freeze([...completedLocales]),
          errorCode: compiled.errorCode,
        })
        throw executionError(compiled.errorCode)
      }
      copies[locale] = compiled.copy
      completedLocales.push(locale)
      await checkpoint(context, index === 0 ? 45 : 80)
    }

    const artifact = buildArtifact(input, inputFingerprint, this.dependencies.modelPorts.profile, copies)
    await checkpoint(context, 95)
    const stored = await this.dependencies.artifacts.complete({
      tenantId: context.tenantId,
      jobId: context.jobId,
      generation: context.generation,
      idempotencyKey,
      artifact,
    })
    return result(stored)
  }
}

export function regionalCopyBundleIdempotencyKey(rawInput: ContentAssetRegionalCopyBundleInput): string {
  return idempotencyKeyForFingerprint(bundleInputFingerprint(parseBundleInput(rawInput)))
}

function parseBundleInput(rawInput: unknown): ContentAssetRegionalCopyBundleInput {
  if (!isRecord(rawInput) || rawInput.schemaVersion !== 'content-asset-regional-copy-bundle-input/1') {
    throw new Error('invalid regional copy bundle input')
  }
  const allowedKeys = new Set([
    'schemaVersion', 'profileReviewStatus', 'sourceProfileFingerprint', 'companyVoiceVersion',
    'promptProfileVersion', 'modelProfileVersion', 'regionProfileVersions', 'productProfile',
    'evidenceRefs', 'immutableFacts',
  ])
  if (Object.keys(rawInput).some((key) => !allowedKeys.has(key)) || !isRecord(rawInput.regionProfileVersions)) {
    throw new Error('invalid regional copy bundle input')
  }
  const regionProfileVersions = rawInput.regionProfileVersions
  const parsed = CONTENT_ASSET_REGIONAL_COPY_LOCALES.map((locale) =>
    contentAssetRegionalCopyInputSchema.parse({
      schemaVersion: 'content-asset-regional-copy-input/1',
      locale,
      profileReviewStatus: rawInput.profileReviewStatus,
      sourceProfileFingerprint: rawInput.sourceProfileFingerprint,
      regionProfileVersion: regionProfileVersions[locale],
      ...(rawInput.companyVoiceVersion === undefined ? {} : { companyVoiceVersion: rawInput.companyVoiceVersion }),
      promptProfileVersion: rawInput.promptProfileVersion,
      modelProfileVersion: rawInput.modelProfileVersion,
      productProfile: rawInput.productProfile,
      evidenceRefs: rawInput.evidenceRefs,
      immutableFacts: rawInput.immutableFacts,
    }))
  const zh = parsed[0]!
  const en = parsed[1]!
  return {
    schemaVersion: 'content-asset-regional-copy-bundle-input/1',
    profileReviewStatus: zh.profileReviewStatus,
    sourceProfileFingerprint: zh.sourceProfileFingerprint,
    ...(zh.companyVoiceVersion ? { companyVoiceVersion: zh.companyVoiceVersion } : {}),
    promptProfileVersion: zh.promptProfileVersion,
    modelProfileVersion: zh.modelProfileVersion,
    regionProfileVersions: { 'zh-CN': zh.regionProfileVersion, 'en-US': en.regionProfileVersion },
    productProfile: contentAssetProductProfileSchema.parse(zh.productProfile),
    evidenceRefs: [...zh.evidenceRefs],
    immutableFacts: [...zh.immutableFacts],
  }
}

function localeInput(
  input: ContentAssetRegionalCopyBundleInput,
  locale: ContentAssetRegionalCopyLocale,
): ContentAssetRegionalCopyInput {
  return {
    schemaVersion: 'content-asset-regional-copy-input/1',
    locale,
    profileReviewStatus: input.profileReviewStatus,
    sourceProfileFingerprint: input.sourceProfileFingerprint,
    regionProfileVersion: input.regionProfileVersions[locale],
    ...(input.companyVoiceVersion ? { companyVoiceVersion: input.companyVoiceVersion } : {}),
    promptProfileVersion: input.promptProfileVersion,
    modelProfileVersion: input.modelProfileVersion,
    productProfile: input.productProfile,
    evidenceRefs: input.evidenceRefs,
    immutableFacts: input.immutableFacts,
  }
}

function bundleInputFingerprint(input: ContentAssetRegionalCopyBundleInput): string {
  return hashCanonical({
    ...input,
    evidenceRefs: [...input.evidenceRefs].sort((left, right) =>
      compare(left.evidenceBlockId, right.evidenceBlockId)),
    immutableFacts: [...input.immutableFacts].map((fact) => ({
      ...fact,
      evidenceBlockIds: [...fact.evidenceBlockIds].sort(compare),
    })).sort((left, right) => compare(left.factId, right.factId)),
  })
}

function buildArtifact(
  input: ContentAssetRegionalCopyBundleInput,
  inputFingerprint: string,
  profile: RegionalCopyModelProfile,
  copies: Record<ContentAssetRegionalCopyLocale, ContentAssetRegionalCopy>,
): ContentAssetRegionalCopyBundleArtifact {
  const semanticArtifact = {
    schemaVersion: 'content-asset-regional-copy-bundle/1' as const,
    artifactVersion: 1 as const,
    inputFingerprint,
    sourceProfileFingerprint: input.sourceProfileFingerprint,
    provider: profile.provider,
    model: profile.model,
    modelProfileVersion: input.modelProfileVersion,
    promptProfileVersion: input.promptProfileVersion,
    regionProfileVersions: Object.freeze({ ...input.regionProfileVersions }),
    copies: Object.freeze({ 'zh-CN': copies['zh-CN'], 'en-US': copies['en-US'] }),
  }
  return Object.freeze({
    ...semanticArtifact,
    artifactFingerprint: hashCanonical(semanticArtifact),
  })
}

function result(stored: StoredContentAssetRegionalCopyBundle): ContentAssetRegionalCopyBundleProcessorResult {
  return {
    type: 'content.asset-regional-copy-bundle.v1',
    payload: {
      artifactId: stored.id,
      artifactVersion: stored.version,
      artifactFingerprint: stored.artifact.artifactFingerprint,
      sourceProfileFingerprint: stored.artifact.sourceProfileFingerprint,
      locales: CONTENT_ASSET_REGIONAL_COPY_LOCALES,
      provider: stored.artifact.provider,
      model: stored.artifact.model,
      modelProfileVersion: stored.artifact.modelProfileVersion,
      promptProfileVersion: stored.artifact.promptProfileVersion,
      regionProfileVersions: stored.artifact.regionProfileVersions,
      copyFingerprints: {
        'zh-CN': stored.artifact.copies['zh-CN'].semanticOutputFingerprint,
        'en-US': stored.artifact.copies['en-US'].semanticOutputFingerprint,
      },
    },
  }
}

function idempotencyKeyForFingerprint(inputFingerprint: string): string {
  return `regional-copy:${inputFingerprint}`
}

function executionError(code: string): JobExecutionError {
  return new JobExecutionError(code, code, false)
}

async function checkpoint(context: ProcessorContext, progress: number): Promise<void> {
  context.signal.throwIfAborted()
  await context.reportProgress(progress)
  context.signal.throwIfAborted()
}

function hashCanonical(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalValue(value))).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonicalValue(record[key])]))
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
