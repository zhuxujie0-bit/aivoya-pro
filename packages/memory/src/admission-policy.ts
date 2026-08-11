import {
  memoryAccessContextSchema,
  recordExperienceInputSchema,
  type MemoryAccessContext,
  type RecordExperienceInput,
} from './contracts.js'

export type MemoryPolicyErrorCode =
  | 'SUBAGENT_PERSISTENCE_FORBIDDEN'
  | 'GLOBAL_SCOPE_READ_ONLY'
  | 'MEMORY_SCOPE_KEY_REQUIRED'
  | 'EXPERIENCE_INVALID'

export class MemoryPolicyError extends Error {
  constructor(readonly code: MemoryPolicyErrorCode) {
    super(code)
    this.name = 'MemoryPolicyError'
  }
}

export function assertExperienceAdmitted(
  context: MemoryAccessContext,
  input: RecordExperienceInput,
): void {
  const parsedContext = memoryAccessContextSchema.safeParse(context)
  if (!parsedContext.success) throw new MemoryPolicyError('EXPERIENCE_INVALID')
  if (parsedContext.data.actorKind === 'SUBAGENT') {
    throw new MemoryPolicyError('SUBAGENT_PERSISTENCE_FORBIDDEN')
  }

  const parsedInput = recordExperienceInputSchema.safeParse(input)
  if (!parsedInput.success) throw new MemoryPolicyError('EXPERIENCE_INVALID')
  if (parsedInput.data.scope === 'GLOBAL') throw new MemoryPolicyError('GLOBAL_SCOPE_READ_ONLY')
  if (parsedInput.data.scope === 'TASK' && !parsedInput.data.taskId) {
    throw new MemoryPolicyError('MEMORY_SCOPE_KEY_REQUIRED')
  }
  if (parsedInput.data.scope === 'PROJECT' && !parsedInput.data.projectId) {
    throw new MemoryPolicyError('MEMORY_SCOPE_KEY_REQUIRED')
  }
}

