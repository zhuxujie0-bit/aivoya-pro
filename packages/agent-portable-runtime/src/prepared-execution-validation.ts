import { createHash } from 'node:crypto'

import {
  sanitizeAgentErrorMessage,
  type AgentSkillId,
} from '@aivoya/contracts'
import { ZodError } from 'zod'

import {
  preparedAgentExecutionSchema,
  type PreparedAgentExecution,
} from './contracts.js'

export const PORTABLE_ARTIFACT_STORAGE_ID_NAMESPACE = 'portable-agent-artifact-storage/v1' as const

export class PortablePreparedResultValidationError extends Error {
  readonly code = 'invalid_module_output'

  constructor(message: string) {
    super(message)
    this.name = 'PortablePreparedResultValidationError'
  }
}

function zodIssueSummary(error: ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`)
    .join('; ')
}

export function parsePreparedAgentExecutionForScope(
  output: unknown,
  scope: { readonly tenantId: string, readonly skillId: AgentSkillId },
): PreparedAgentExecution {
  let prepared: PreparedAgentExecution
  try {
    prepared = preparedAgentExecutionSchema.parse(output)
  } catch (error) {
    if (error instanceof ZodError) {
      throw new PortablePreparedResultValidationError(
        `prepared module output failed validation: ${sanitizeAgentErrorMessage(zodIssueSummary(error))}`,
      )
    }
    throw error
  }
  if (prepared.tenantId !== scope.tenantId) {
    throw new PortablePreparedResultValidationError('prepared tenant scope does not match the trusted execution')
  }
  if (prepared.result.skillId !== scope.skillId) {
    throw new PortablePreparedResultValidationError('prepared Skill scope does not match the trusted execution')
  }
  return prepared
}

export function portableArtifactStorageId(identity: {
  readonly tenantId: string
  readonly agentRunId: string
  readonly artifactKey: string
  readonly artifactVersion: string
}): string {
  const encoded = [
    PORTABLE_ARTIFACT_STORAGE_ID_NAMESPACE,
    identity.tenantId,
    identity.agentRunId,
    identity.artifactKey,
    identity.artifactVersion,
  ]
    .map((part) => `${Buffer.byteLength(part, 'utf8')}:${part}`)
    .join('|')
  const hex = createHash('sha256').update(encoded, 'utf8').digest('hex')
  const variant = '89ab'.charAt(Number.parseInt(hex.charAt(16), 16) % 4)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
