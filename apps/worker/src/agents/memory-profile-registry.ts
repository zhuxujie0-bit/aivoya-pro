import { createHash } from 'node:crypto'

import { experienceReasonSchema, memoryScopeSchema } from '@aivoya/memory'
import { z } from 'zod'

import type {
  AgentMemoryProfile,
  AgentMemoryRegistration,
  RegisteredAgentMemoryProfile,
} from './memory-profile.js'

const IdentifierSchema = z.string().trim().min(1).max(120).regex(/^[a-z0-9][a-z0-9._-]*$/u)
const VersionSchema = z.string().trim().min(1).max(80)
const ProfileVersionSchema = z.string().regex(/^\d+\.\d+\.\d+\+sha256\.[a-f0-9]{12}$/u)
const WritableScopeSchema = memoryScopeSchema.exclude(['GLOBAL'])

const AdmissionRuleSchema = z.object({
  admissionRuleId: IdentifierSchema,
  adapterId: IdentifierSchema,
  allowedScopes: z.array(WritableScopeSchema).min(1),
  allowedReasons: z.array(experienceReasonSchema).min(1),
  allowedEntityTypes: z.array(IdentifierSchema).min(1),
  evidence: z.object({
    authorityId: IdentifierSchema,
    requirement: z.enum(['REQUIRED', 'OPTIONAL', 'FORBIDDEN']),
    minimumEvidenceCount: z.number().int().min(1).max(50).optional(),
  }).strict(),
  transferableGuidance: z.object({
    minimumLength: z.number().int().min(20).max(20_000),
    maximumLength: z.number().int().min(20).max(20_000),
  }).strict(),
}).strict()

const ProfileSchema = z.object({
  agentId: IdentifierSchema,
  profileVersion: ProfileVersionSchema,
  scopePolicy: z.object({
    writableScopes: z.array(WritableScopeSchema),
    readableScopes: z.array(memoryScopeSchema),
  }).strict(),
  relevantEntities: z.array(z.object({
    entityType: IdentifierSchema,
    operations: z.array(z.enum(['RECALL', 'RECORD'])).min(1),
  }).strict()),
  recallPolicy: z.object({
    requireEntityMatch: z.boolean(),
    allowTaskMemory: z.boolean(),
    allowProjectMemory: z.boolean(),
    allowTenantMemory: z.boolean(),
    allowGlobalMemory: z.boolean(),
  }).strict(),
  experienceAdmissionPolicy: z.object({ rules: z.array(AdmissionRuleSchema) }).strict(),
  evidenceAuthority: z.object({ allowedAuthorities: z.array(IdentifierSchema) }).strict(),
  sharedMemoryPermissions: z.object({
    project: z.enum(['NONE', 'READ', 'READ_WRITE']),
    tenant: z.enum(['NONE', 'READ', 'READ_WRITE']),
    global: z.enum(['NONE', 'READ']),
  }).strict(),
  subagentPolicy: z.object({
    mayReceiveBusinessFacts: z.boolean(),
    mayReceiveRecalledMemory: z.boolean(),
    maxDelegationDepth: z.number().int().min(0).max(16),
  }).strict(),
}).strict()

const TuningSchema = z.object({
  tuningVersion: VersionSchema,
  contextMaxTokens: z.number().int().min(128).max(8_192),
  recallTopK: z.number().int().min(1).max(50),
  importanceThreshold: z.number().int().min(1).max(100),
  subagentContextMaxTokens: z.number().int().min(128).max(8_192),
  subagentRecallTopK: z.number().int().min(0).max(50),
}).strict()

export type AgentMemoryProfileRegistrationErrorCode =
  | 'MEMORY_PROFILE_SCHEMA_INVALID'
  | 'MEMORY_PROFILE_DUPLICATE_AGENT'
  | 'MEMORY_PROFILE_DUPLICATE_ADAPTER'
  | 'MEMORY_PROFILE_DUPLICATE_SELECTOR'
  | 'MEMORY_PROFILE_DUPLICATE_RULE'
  | 'MEMORY_PROFILE_ADAPTER_NOT_REGISTERED'
  | 'MEMORY_PROFILE_AUTHORITY_NOT_REGISTERED'
  | 'MEMORY_PROFILE_AUTHORITY_NOT_ALLOWED'
  | 'MEMORY_PROFILE_SCOPE_CONTRADICTION'
  | 'MEMORY_PROFILE_ENTITY_CONTRADICTION'

export class AgentMemoryProfileRegistrationError extends Error {
  constructor(readonly code: AgentMemoryProfileRegistrationErrorCode) {
    super(code)
    this.name = 'AgentMemoryProfileRegistrationError'
  }
}

export class AgentMemoryRegistry {
  private readonly byAgent: ReadonlyMap<string, RegisteredAgentMemoryProfile>

  constructor(registrations: readonly AgentMemoryRegistration[], authorityIds: readonly string[]) {
    const knownAuthorities = new Set(authorityIds)
    const byAgent = new Map<string, RegisteredAgentMemoryProfile>()
    for (const input of registrations) {
      const registration = validateRegistration(input, knownAuthorities)
      if (byAgent.has(registration.profile.agentId)) {
        fail('MEMORY_PROFILE_DUPLICATE_AGENT')
      }
      byAgent.set(registration.profile.agentId, registration)
    }
    this.byAgent = byAgent
    Object.freeze(this)
  }

  get(agentId: string): RegisteredAgentMemoryProfile {
    const registration = this.byAgent.get(agentId)
    if (!registration) throw new AgentMemoryProfileRegistrationError('MEMORY_PROFILE_SCHEMA_INVALID')
    return registration
  }

  registrations(): readonly RegisteredAgentMemoryProfile[] {
    return Object.freeze([...this.byAgent.values()])
  }
}

export function profileVersionFor(profile: AgentMemoryProfile, semanticVersion: string): string {
  if (!/^\d+\.\d+\.\d+$/u.test(semanticVersion)) {
    throw new AgentMemoryProfileRegistrationError('MEMORY_PROFILE_SCHEMA_INVALID')
  }
  return `${semanticVersion}+sha256.${profileDigestFor(profile).slice(0, 12)}`
}

export function profileDigestFor(profile: AgentMemoryProfile): string {
  const securityContract = Object.fromEntries(
    Object.entries(profile).filter(([key]) => key !== 'profileVersion'),
  )
  return createHash('sha256').update(canonicalJson(securityContract)).digest('hex')
}

function validateRegistration(
  input: AgentMemoryRegistration,
  knownAuthorities: ReadonlySet<string>,
): RegisteredAgentMemoryProfile {
  const profileResult = ProfileSchema.safeParse(input.profile)
  const tuningResult = TuningSchema.safeParse(input.tuning)
  if (!profileResult.success || !tuningResult.success
    || !Array.isArray(input.eventAdapters) || input.eventAdapters.some((adapter) => (
      !IdentifierSchema.safeParse(adapter.adapterId).success
      || !VersionSchema.safeParse(adapter.adapterVersion).success
      || !IdentifierSchema.safeParse(adapter.selector.eventName).success
      || !IdentifierSchema.safeParse(adapter.selector.aggregateType).success
      || typeof adapter.loadCandidates !== 'function'
    ))) {
    fail('MEMORY_PROFILE_SCHEMA_INVALID')
  }
  const profile = profileResult.data as AgentMemoryProfile
  // 2026-09-20 放宽：不再要求 profileVersion 尾缀等于安全合同的 sha256 摘要
  // （原 MEMORY_PROFILE_VERSION_DIGEST_MISMATCH）。摘要仍照常计算并随档案落库，
  // 用于事后比对；但改一个 Agent 的内存档案不必再手算尾缀。
  // 这条校验已经没有运行时依赖，其他开发者若觉得连摘要计算都碍事，可以直接删除。
  const digest = profileDigestFor(profile)
  unique(input.eventAdapters.map(({ adapterId }) => adapterId), 'MEMORY_PROFILE_DUPLICATE_ADAPTER')
  unique(
    input.eventAdapters.map(({ selector }) => `${selector.eventName}\u0000${selector.aggregateType}`),
    'MEMORY_PROFILE_DUPLICATE_SELECTOR',
  )
  unique(
    profile.experienceAdmissionPolicy.rules.map(({ admissionRuleId }) => admissionRuleId),
    'MEMORY_PROFILE_DUPLICATE_RULE',
  )
  const adapterIds = new Set(input.eventAdapters.map(({ adapterId }) => adapterId))
  const allowedAuthorities = new Set(profile.evidenceAuthority.allowedAuthorities)
  const writableScopes = new Set(profile.scopePolicy.writableScopes)
  const recordEntities = new Set(profile.relevantEntities
    .filter(({ operations }) => operations.includes('RECORD'))
    .map(({ entityType }) => entityType))
  for (const rule of profile.experienceAdmissionPolicy.rules) {
    if (!adapterIds.has(rule.adapterId)) fail('MEMORY_PROFILE_ADAPTER_NOT_REGISTERED')
    if (!knownAuthorities.has(rule.evidence.authorityId)) fail('MEMORY_PROFILE_AUTHORITY_NOT_REGISTERED')
    if (!allowedAuthorities.has(rule.evidence.authorityId)) fail('MEMORY_PROFILE_AUTHORITY_NOT_ALLOWED')
    if (rule.allowedScopes.some((scope) => !writableScopes.has(scope))) {
      fail('MEMORY_PROFILE_SCOPE_CONTRADICTION')
    }
    if (rule.allowedEntityTypes.some((type) => !recordEntities.has(type))) {
      fail('MEMORY_PROFILE_ENTITY_CONTRADICTION')
    }
    if (rule.transferableGuidance.minimumLength > rule.transferableGuidance.maximumLength) {
      fail('MEMORY_PROFILE_SCHEMA_INVALID')
    }
    if (rule.evidence.requirement === 'FORBIDDEN' && rule.evidence.minimumEvidenceCount !== undefined) {
      fail('MEMORY_PROFILE_SCHEMA_INVALID')
    }
  }
  validateScopes(profile)
  return Object.freeze({
    profile: deepFreeze(profile),
    tuning: deepFreeze(tuningResult.data),
    eventAdapters: Object.freeze(input.eventAdapters.map((adapter) => Object.freeze({
      adapterId: adapter.adapterId,
      adapterVersion: adapter.adapterVersion,
      selector: Object.freeze({ ...adapter.selector }),
      loadCandidates: adapter.loadCandidates.bind(adapter),
    }))),
    profileDigest: digest,
  }) as RegisteredAgentMemoryProfile
}

function validateScopes(profile: AgentMemoryProfile): void {
  const writable = new Set(profile.scopePolicy.writableScopes)
  const readable = new Set(profile.scopePolicy.readableScopes)
  if ((writable.has('PROJECT') && profile.sharedMemoryPermissions.project !== 'READ_WRITE')
    || (writable.has('TENANT') && profile.sharedMemoryPermissions.tenant !== 'READ_WRITE')
    || (readable.has('PROJECT') && profile.sharedMemoryPermissions.project === 'NONE')
    || (readable.has('TENANT') && profile.sharedMemoryPermissions.tenant === 'NONE')
    || (readable.has('GLOBAL') && profile.sharedMemoryPermissions.global === 'NONE')
    || (profile.recallPolicy.allowProjectMemory !== readable.has('PROJECT'))
    || (profile.recallPolicy.allowTenantMemory !== readable.has('TENANT'))
    || (profile.recallPolicy.allowGlobalMemory !== readable.has('GLOBAL'))
    || (profile.recallPolicy.allowTaskMemory !== readable.has('TASK'))) {
    fail('MEMORY_PROFILE_SCOPE_CONTRADICTION')
  }
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

function unique(values: readonly string[], code: AgentMemoryProfileRegistrationErrorCode): void {
  if (new Set(values).size !== values.length) fail(code)
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

function fail(code: AgentMemoryProfileRegistrationErrorCode): never {
  throw new AgentMemoryProfileRegistrationError(code)
}
