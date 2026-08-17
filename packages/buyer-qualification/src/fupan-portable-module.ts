import {
  agentEvidenceRefSchema,
  fupanClassifyOutcomeResultSchema,
  type AgentEvidenceRef,
} from '@aivoya/contracts'
import {
  preparedAgentExecutionSchema,
  type PortableAgentModule,
  type PortableExecutionContext,
  type PortableReadPorts,
  type PreparedAgentArtifact,
  type PreparedAgentExecution,
} from '@aivoya/agent-portable-runtime'

import {
  FUPAN_OUTCOME_ARTIFACT_SCHEMA_VERSION,
  FUPAN_OUTCOME_ARTIFACT_TYPE,
  FUPAN_OUTCOME_ARTIFACT_VERSION,
  FUPAN_OUTCOME_MODULE_VERSION,
  classifyFupanOutcome,
} from './fupan-outcome-core.js'

export const FUPAN_CLASSIFY_PORTABLE_MODULE_VERSION = FUPAN_OUTCOME_MODULE_VERSION
export const FUPAN_CLASSIFY_PORTABLE_SKILL_ID = 'fupan/classify-outcome' as const

function artifactId(sourceEventFingerprint: string): string {
  return `fupan-classified-outcome:${sourceEventFingerprint}`
}

function emptyExecution(context: PortableExecutionContext, result: ReturnType<typeof classifyFupanOutcome>): PreparedAgentExecution {
  return preparedAgentExecutionSchema.parse({
    tenantId: context.tenantId,
    result,
    artifacts: [],
    domainMutations: [],
    evidenceProjections: [],
  })
}

function prepareArtifact(
  context: PortableExecutionContext,
  result: ReturnType<typeof classifyFupanOutcome>,
): PreparedAgentArtifact {
  const artifact = result.data.classifiedOutcome
  if (artifact === undefined || artifact === null || typeof artifact !== 'object' || Array.isArray(artifact)) {
    throw new Error('classified outcome result did not contain an artifact')
  }
  const parsedEvidence = result.evidenceRefs.map((ref) => agentEvidenceRefSchema.parse(ref))
  const sourceEventFingerprint = (artifact as { sourceEventFingerprint?: unknown }).sourceEventFingerprint
  const fingerprint = (artifact as { fingerprint?: unknown }).fingerprint
  const tenantId = (artifact as { tenantId?: unknown }).tenantId
  if (typeof sourceEventFingerprint !== 'string' || typeof fingerprint !== 'string' || tenantId !== context.tenantId) {
    throw new Error('classified outcome artifact scope is invalid')
  }
  const evidenceIds = parsedEvidence.map(({ id }) => id)
  if (evidenceIds.length === 0) throw new Error('classified outcome evidence is empty')
  const canonicalJson = structuredClone(artifact) as Record<string, unknown>
  return {
    artifactId: artifactId(sourceEventFingerprint),
    entityId: sourceEventFingerprint,
    artifactType: FUPAN_OUTCOME_ARTIFACT_TYPE,
    schemaVersion: FUPAN_OUTCOME_ARTIFACT_SCHEMA_VERSION,
    version: FUPAN_OUTCOME_ARTIFACT_VERSION,
    fingerprint,
    canonicalJson,
    evidenceIds,
  }
}

/**
 * Explicit Fupan Portable module. The input is already a Foundation envelope;
 * `prepare` deliberately ignores all read ports because classify-outcome is a
 * pure transformation of the normalized source and declared evidence closure.
 */
export function createFupanPortableModule(): PortableAgentModule {
  return {
    agentId: 'fupan',
    moduleVersion: FUPAN_CLASSIFY_PORTABLE_MODULE_VERSION,
    skillIds: [FUPAN_CLASSIFY_PORTABLE_SKILL_ID],
    async prepare(context, input, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
      void ports
      const result = fupanClassifyOutcomeResultSchema.parse(classifyFupanOutcome(input))
      if (result.status === 'stopped' || result.status === 'failed') {
        return emptyExecution(context, result)
      }
      const artifact = prepareArtifact(context, result)
      return preparedAgentExecutionSchema.parse({
        tenantId: context.tenantId,
        result,
        artifacts: [artifact],
        domainMutations: [],
        evidenceProjections: result.evidenceRefs.map((ref) => structuredClone(ref) as AgentEvidenceRef),
      })
    },
  }
}

export const fupanPortableModule = createFupanPortableModule()
