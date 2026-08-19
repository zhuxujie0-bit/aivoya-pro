import {
  agentEvidenceRefSchema,
  fupanAttributeOutcomesResultSchema,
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
import { z } from 'zod'

import {
  FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION,
  FUPAN_ATTRIBUTION_ARTIFACT_TYPE,
  FUPAN_ATTRIBUTION_ARTIFACT_VERSION,
  FUPAN_ATTRIBUTION_MODULE_VERSION,
  attributeFupanOutcomes,
} from './fupan-attribution-core.js'

import {
  FUPAN_OUTCOME_ARTIFACT_SCHEMA_VERSION,
  FUPAN_OUTCOME_ARTIFACT_TYPE,
  FUPAN_OUTCOME_ARTIFACT_VERSION,
  FUPAN_OUTCOME_MODULE_VERSION,
  classifyFupanOutcome,
} from './fupan-outcome-core.js'
import {
  FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION,
  FUPAN_RECALIBRATION_ARTIFACT_TYPE,
  FUPAN_RECALIBRATION_ARTIFACT_VERSION,
  FUPAN_RECALIBRATION_MODULE_VERSION,
  fupanProposeRecalibrationResultSchema,
  fupanRecalibrationRequestSchema,
  proposeFupanRecalibration,
} from './fupan-recalibration-core.js'

export const FUPAN_CLASSIFY_PORTABLE_MODULE_VERSION = FUPAN_OUTCOME_MODULE_VERSION
export const FUPAN_CLASSIFY_PORTABLE_SKILL_ID = 'fupan/classify-outcome' as const
export const FUPAN_ATTRIBUTE_PORTABLE_SKILL_ID = 'fupan/attribute-outcomes' as const
export const FUPAN_RECALIBRATION_PORTABLE_SKILL_ID = 'fupan/propose-recalibration' as const
export const FUPAN_PORTABLE_MODULE_VERSION = FUPAN_OUTCOME_MODULE_VERSION

if (FUPAN_ATTRIBUTION_MODULE_VERSION !== FUPAN_PORTABLE_MODULE_VERSION
  || FUPAN_RECALIBRATION_MODULE_VERSION !== FUPAN_PORTABLE_MODULE_VERSION) {
  throw new Error('Fupan portable core module versions must remain aligned')
}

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

function emptyPreparedExecution(
  context: PortableExecutionContext,
  result: PreparedAgentExecution['result'],
): PreparedAgentExecution {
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

function prepareAttributionArtifact(
  context: PortableExecutionContext,
  result: ReturnType<typeof attributeFupanOutcomes>,
): PreparedAgentArtifact {
  const artifact = result.data.outcomeAttribution
  if (artifact === undefined || artifact === null || typeof artifact !== 'object' || Array.isArray(artifact)) {
    throw new Error('outcome attribution result did not contain an artifact')
  }
  const parsedEvidence = result.evidenceRefs.map((ref) => agentEvidenceRefSchema.parse(ref))
  const dataset = (artifact as { dataset?: { datasetFingerprint?: unknown } }).dataset
  const fingerprint = (artifact as { fingerprint?: unknown }).fingerprint
  const tenantId = (artifact as { tenantId?: unknown }).tenantId
  if (typeof dataset?.datasetFingerprint !== 'string' || typeof fingerprint !== 'string' || tenantId !== context.tenantId) {
    throw new Error('outcome attribution artifact scope is invalid')
  }
  const evidenceIds = parsedEvidence.map(({ id }) => id)
  if (evidenceIds.length === 0) throw new Error('outcome attribution evidence is empty')
  return {
    artifactId: `fupan-outcome-attribution:${dataset.datasetFingerprint}`,
    entityId: dataset.datasetFingerprint,
    artifactType: FUPAN_ATTRIBUTION_ARTIFACT_TYPE,
    schemaVersion: FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION,
    version: FUPAN_ATTRIBUTION_ARTIFACT_VERSION,
    fingerprint,
    canonicalJson: structuredClone(artifact) as Record<string, unknown>,
    evidenceIds,
  }
}

const portableArtifactIdentitySchema = z.object({
  artifactId: z.string().min(1),
  artifactType: z.string().min(1),
  schemaVersion: z.string().min(1),
  version: z.string().min(1),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  contentFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  tenantId: z.string().uuid(),
  entityId: z.string().min(1),
}).strict()

const portableRecalibrationRequestSchema = fupanRecalibrationRequestSchema.extend({
  developmentAttribution: portableArtifactIdentitySchema,
  heldOutAttribution: portableArtifactIdentitySchema,
})

function prepareRecalibrationArtifact(
  context: PortableExecutionContext,
  result: z.infer<typeof fupanProposeRecalibrationResultSchema>,
): PreparedAgentArtifact {
  const artifact = result.data.recalibrationProposal
  if (artifact === undefined || artifact === null || typeof artifact !== 'object' || Array.isArray(artifact)) {
    throw new Error('recalibration result did not contain an artifact')
  }
  const fingerprint = (artifact as { fingerprint?: unknown }).fingerprint
  const tenantId = (artifact as { tenantId?: unknown }).tenantId
  if (typeof fingerprint !== 'string' || tenantId !== context.tenantId) {
    throw new Error('recalibration artifact scope is invalid')
  }
  const evidenceIds = result.evidenceRefs.map((ref) => ref.id)
  if (evidenceIds.length === 0) throw new Error('recalibration evidence is empty')
  return {
    artifactId: `fupan-recalibration:${fingerprint}`,
    entityId: fingerprint,
    artifactType: FUPAN_RECALIBRATION_ARTIFACT_TYPE,
    schemaVersion: FUPAN_RECALIBRATION_ARTIFACT_SCHEMA_VERSION,
    version: FUPAN_RECALIBRATION_ARTIFACT_VERSION,
    fingerprint,
    canonicalJson: structuredClone(artifact) as Record<string, unknown>,
    evidenceIds,
  }
}

/**
 * Explicit Fupan Portable module. The versioned input discriminator selects
 * one of the three frozen Skills. Classification and attribution are pure
 * envelope transformations; recalibration resolves its two immutable
 * attribution artifacts through the declared read ports.
 */
export function createFupanPortableModule(): PortableAgentModule {
  return {
    agentId: 'fupan',
    moduleVersion: FUPAN_PORTABLE_MODULE_VERSION,
    skillIds: [
      FUPAN_CLASSIFY_PORTABLE_SKILL_ID,
      FUPAN_ATTRIBUTE_PORTABLE_SKILL_ID,
      FUPAN_RECALIBRATION_PORTABLE_SKILL_ID,
    ],
    async prepare(context, input, ports: PortableReadPorts): Promise<PreparedAgentExecution> {
      const schemaVersion = input.data.schemaVersion
      if (schemaVersion === 'outcome-attribution-request/v1') {
        const result = fupanAttributeOutcomesResultSchema.parse(attributeFupanOutcomes(input))
        if (result.status === 'stopped' || result.status === 'failed') {
          return emptyPreparedExecution(context, result)
        }
        const artifact = prepareAttributionArtifact(context, result)
        return preparedAgentExecutionSchema.parse({
          tenantId: context.tenantId,
          result,
          artifacts: [artifact],
          domainMutations: [],
          evidenceProjections: result.evidenceRefs.map((ref) => structuredClone(ref) as AgentEvidenceRef),
        })
      }
      if (schemaVersion === 'recalibration-proposal-request/v1') {
        const request = portableRecalibrationRequestSchema.safeParse(input.data)
        if (!request.success) {
          return emptyPreparedExecution(context, proposeFupanRecalibration(context, input.data, undefined, undefined, []))
        }
        const { developmentAttribution, heldOutAttribution, ...coreRequest } = request.data
        const [development, heldOut] = await Promise.all([
          ports.readArtifact(developmentAttribution),
          ports.readArtifact(heldOutAttribution),
        ])
        if (development.identity.artifactType !== FUPAN_ATTRIBUTION_ARTIFACT_TYPE
          || development.identity.schemaVersion !== FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION
          || heldOut.identity.artifactType !== FUPAN_ATTRIBUTION_ARTIFACT_TYPE
          || heldOut.identity.schemaVersion !== FUPAN_ATTRIBUTION_ARTIFACT_SCHEMA_VERSION) {
          return emptyPreparedExecution(context, proposeFupanRecalibration(context, coreRequest, undefined, undefined, []))
        }
        const evidenceIds = [...new Set([...development.evidenceIds, ...heldOut.evidenceIds])].sort()
        const evidenceRefs = await Promise.all(evidenceIds.map((id) => ports.readEvidence(id)))
        const result = fupanProposeRecalibrationResultSchema.parse(proposeFupanRecalibration(
          context,
          coreRequest,
          development.canonicalJson,
          heldOut.canonicalJson,
          evidenceRefs,
        ))
        if (result.status !== 'completed') return emptyPreparedExecution(context, result)
        return preparedAgentExecutionSchema.parse({
          tenantId: context.tenantId,
          result,
          artifacts: [prepareRecalibrationArtifact(context, result)],
          domainMutations: [],
          evidenceProjections: result.evidenceRefs.map((ref) => structuredClone(ref) as AgentEvidenceRef),
        })
      }
      void ports
      const result = fupanClassifyOutcomeResultSchema.parse(classifyFupanOutcome(input))
      if (result.status === 'stopped' || result.status === 'failed') return emptyExecution(context, result)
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
