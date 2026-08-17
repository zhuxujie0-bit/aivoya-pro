import { isDeepStrictEqual } from 'node:util'

import { ZodError } from 'zod'

import {
  agentEvidenceRefSchema,
  agentRunContextSchema,
  agentSkillInputSchema,
  sanitizeAgentErrorMessage,
  zhiyinQualifyBuyerInputSchema,
  zhiyinScoreBuyerOpportunityInputSchema,
  zhiyinValueHypothesisInputSchema,
  ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
  ZHIYIN_QUALIFY_BUYER_SKILL_ID,
  ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
  type AgentEvidenceRef,
} from '@aivoya/contracts'
import {
  PortableCaseReadError,
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableExecutionContext,
  type PortableModuleInvocation,
  type PortableReadPorts,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  executeZhiyinQualifyBuyer,
  executeZhiyinScoreBuyerOpportunity,
} from './zhiyin-agent-core.js'
import {
  assertZhiyinValueHypothesisPreparedArtifactBinding,
  executeZhiyinValueHypothesis,
} from './zhiyin-value-hypothesis-core.js'

export const ZHIYIN_PORTABLE_MODULE_VERSION = 'zhiyin-portable-module/2' as const
export const ZHIYIN_PORTABLE_ARTIFACT_STORE_ADAPTER_ID = 'zhiyin.artifact-store/1' as const
export const ZHIYIN_PORTABLE_EVIDENCE_STORE_ADAPTER_ID = 'zhiyin.evidence-store/1' as const

const DETERMINISTIC_TELEMETRY = {
  durationMs: 0,
  toolCalls: 0,
  modelVersion: ZHIYIN_PORTABLE_MODULE_VERSION,
  promptVersion: 'none/1',
} as const

function failedExecution(context: PortableExecutionContext, skillId: typeof ZHIYIN_SKILL_IDS[number], code: string, message: string): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result: {
      status: 'failed',
      skillId,
      data: { reasonCode: code, summary: 'Zhiyin portable read boundary failed safely.' },
      evidenceRefs: [],
      telemetry: { ...DETERMINISTIC_TELEMETRY },
      nextHandoffs: [],
      error: {
        code,
        message: sanitizeAgentErrorMessage(message).slice(0, 2_000),
        retryable: false,
      },
    },
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

const ZHIYIN_SKILL_IDS = [
  ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID,
  ZHIYIN_QUALIFY_BUYER_SKILL_ID,
  ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID,
] as const

function requestedSkill(
  input: unknown,
  invocation?: PortableModuleInvocation,
): typeof ZHIYIN_SKILL_IDS[number] {
  if (invocation) {
    if (invocation.agentId !== 'zhiyin' || !ZHIYIN_SKILL_IDS.includes(invocation.skillId as typeof ZHIYIN_SKILL_IDS[number])) {
      throw new PortableCaseReadError('requested Skill is not owned by the Zhiyin portable module')
    }
    return invocation.skillId as typeof ZHIYIN_SKILL_IDS[number]
  }
  const data = input && typeof input === 'object' && 'data' in input
    ? (input as { data?: unknown }).data
    : undefined
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const keys = Object.keys(data)
    if (keys.includes('qualificationInput')) return ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID
    if (keys.includes('scoreArtifact')) return ZHIYIN_QUALIFY_BUYER_SKILL_ID
    if (keys.includes('qualificationArtifact')) return ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID
  }
  throw new PortableCaseReadError('requested Zhiyin Skill is missing')
}

function artifactIdentity(value: Record<string, unknown>) {
  return {
    artifactId: value.artifactId as string,
    artifactType: value.artifactType as string,
    schemaVersion: value.schemaVersion as string,
    version: value.version as string,
    fingerprint: value.fingerprint as string,
    contentFingerprint: value.contentFingerprint as string,
    tenantId: value.tenantId as string,
    entityId: value.entityId as string,
  }
}

async function readFullEvidence(
  input: { evidenceRefs: readonly AgentEvidenceRef[] },
  context: PortableExecutionContext,
  ports: PortableReadPorts,
): Promise<AgentEvidenceRef[]> {
  const refs: AgentEvidenceRef[] = []
  const ids = new Set<string>()
  for (const raw of input.evidenceRefs) {
    const ref = agentEvidenceRefSchema.parse(raw)
    if (ids.has(ref.id) || ref.tenantId !== context.tenantId) {
      throw new PortableCaseReadError('declared evidence closure is duplicate or cross-tenant')
    }
    ids.add(ref.id)
    const stored = agentEvidenceRefSchema.parse(await ports.readEvidence(ref.id))
    if (!isDeepStrictEqual(stored, ref)) {
      throw new PortableCaseReadError('declared evidence content does not byte-match the read port')
    }
    refs.push(stored)
  }
  return refs
}

async function readArtifact(
  identity: Record<string, unknown>,
  context: PortableExecutionContext,
  ports: PortableReadPorts,
): Promise<Record<string, unknown>> {
  const expected = artifactIdentity(identity)
  if (expected.tenantId !== context.tenantId) {
    throw new PortableCaseReadError('declared artifact is cross-tenant')
  }
  const stored = await ports.readArtifact(expected)
  if (!isDeepStrictEqual(stored.identity, expected)) {
    throw new PortableCaseReadError('read artifact identity does not match the declared native identity')
  }
  // File artifacts persist the native content payload separately from its
  // identity envelope.  Zhiyin's score/qualification artifacts need that
  // envelope restored before their strict contracts can replay; Xiwei and
  // Lieying payloads are consumed as native content and remain untouched.
  if ((expected.artifactType === 'verified_company_identity'
    || expected.artifactType === 'buyer_opportunity_score'
    || expected.artifactType === 'buyer_qualification')
    && !Object.hasOwn(stored.canonicalJson, 'artifactId')) {
    return { ...expected, ...stored.canonicalJson }
  }
  return stored.canonicalJson
}

async function prepareScore(
  context: PortableExecutionContext,
  input: unknown,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const parsed = zhiyinScoreBuyerOpportunityInputSchema.parse(input)
  const profileRef = parsed.data.profileRef as unknown as Record<string, unknown>
  const identityRef = parsed.data.companyIdentityRef as unknown as Record<string, unknown>
  const [profileArtifact, companyIdentityArtifact] = await Promise.all([
    readArtifact(profileRef, context, ports),
    readArtifact(identityRef, context, ports),
  ])
  await readFullEvidence(parsed, context, ports)
  if (!isDeepStrictEqual(profileArtifact, parsed.data.profileArtifact)
    || !isDeepStrictEqual(companyIdentityArtifact, parsed.data.companyIdentityArtifact)) {
    return failedExecution(context, ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID, 'ZHIYIN_PORTABLE_CONTENT_MISMATCH', 'declared artifact content differs from the read port')
  }
  const preparedInput = {
    ...parsed,
    data: {
      ...parsed.data,
      profileArtifact,
      companyIdentityArtifact,
    },
  }
  return executeZhiyinScoreBuyerOpportunity(preparedInput)
}

async function prepareQualify(
  context: PortableExecutionContext,
  input: unknown,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const parsed = zhiyinQualifyBuyerInputSchema.parse(input)
  const scoreArtifact = parsed.data.scoreArtifact as unknown as Record<string, unknown>
  const resolved = await readArtifact(scoreArtifact, context, ports)
  const evidenceRefs = await readFullEvidence(parsed, context, ports)
  if (!isDeepStrictEqual(resolved, scoreArtifact)) {
    return failedExecution(context, ZHIYIN_QUALIFY_BUYER_SKILL_ID, 'ZHIYIN_PORTABLE_CONTENT_MISMATCH', 'declared qualification source content differs from the read port')
  }
  return executeZhiyinQualifyBuyer({ ...parsed, data: { scoreArtifact: resolved }, evidenceRefs })
}

async function prepareValue(
  context: PortableExecutionContext,
  input: unknown,
  ports: PortableReadPorts,
): Promise<PreparedAgentExecution> {
  const parsed = zhiyinValueHypothesisInputSchema.parse(input)
  const qualificationRef = parsed.data.qualificationArtifact as unknown as Record<string, unknown>
  const qualificationArtifact = await readArtifact(qualificationRef, context, ports)
  const evidenceRefs = await readFullEvidence(parsed, context, ports)
  const execution = executeZhiyinValueHypothesis(parsed, qualificationArtifact, evidenceRefs)
  const result = execution.result as unknown as Parameters<typeof assertZhiyinValueHypothesisPreparedArtifactBinding>[0]
  assertZhiyinValueHypothesisPreparedArtifactBinding(result, execution.artifacts, context.tenantId)
  return execution
}

export function createZhiyinPortableModule(): PortableAgentModule {
  return {
    agentId: 'zhiyin',
    moduleVersion: ZHIYIN_PORTABLE_MODULE_VERSION,
    skillIds: [...ZHIYIN_SKILL_IDS],
    async prepare(context, input, ports, invocation) {
      agentRunContextSchema.parse(context)
      agentSkillInputSchema.parse(input)
      const skillId = requestedSkill(input, invocation)
      try {
        switch (skillId) {
          case ZHIYIN_SCORE_BUYER_OPPORTUNITY_SKILL_ID:
            return await prepareScore(context, input, ports)
          case ZHIYIN_QUALIFY_BUYER_SKILL_ID:
            return await prepareQualify(context, input, ports)
          case ZHIYIN_FORM_VALUE_HYPOTHESIS_SKILL_ID:
            return await prepareValue(context, input, ports)
        }
      } catch (error) {
        if (error instanceof PortableCaseReadError || error instanceof ZodError) {
          return failedExecution(context, skillId, 'ZHIYIN_PORTABLE_READ_FAILED', error instanceof Error ? error.message : 'portable read failed')
        }
        throw error
      }
    },
  }
}
