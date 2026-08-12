import { z } from 'zod'

export const memoryScopeSchema = z.enum(['TASK', 'AGENT', 'PROJECT', 'TENANT', 'GLOBAL'])
export type MemoryScope = z.infer<typeof memoryScopeSchema>

export const experienceReasonSchema = z.enum([
  'HUMAN_CORRECTION',
  'REAL_OUTCOME',
  'IMPORTANT_SUCCESS',
  'IMPORTANT_FAILURE',
  'ANOMALY',
  'HIGH_VALUE_DECISION',
])
export type ExperienceReason = z.infer<typeof experienceReasonSchema>

export const memoryAccessContextSchema = z.object({
  tenantId: z.string().uuid(),
  agentId: z.string().trim().min(1).max(120),
  actorKind: z.enum(['LONG_LIVED', 'SUBAGENT']),
  parentAgentId: z.string().trim().min(1).max(120).optional(),
  actorId: z.string().uuid(),
  requestId: z.union([z.string().uuid(), z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/i)]),
}).strict()
export type MemoryAccessContext = Readonly<z.infer<typeof memoryAccessContextSchema>>

export const memoryEntityRefSchema = z.object({
  type: z.string().trim().min(1).max(80),
  id: z.string().trim().min(1).max(160),
}).strict()
export type MemoryEntityRef = Readonly<z.infer<typeof memoryEntityRefSchema>>

export const recordExperienceInputSchema = z.object({
  scope: memoryScopeSchema,
  reason: experienceReasonSchema,
  content: z.string().trim().min(20).max(20_000),
  importance: z.number().int().min(1).max(100),
  occurredAt: z.string().datetime({ offset: true }),
  taskId: z.string().trim().min(1).max(160).optional(),
  projectId: z.string().trim().min(1).max(160).optional(),
  entity: memoryEntityRefSchema.optional(),
  outcome: z.enum(['SUCCESS', 'FAILURE', 'PARTIAL', 'UNKNOWN']).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  supersedesMemoryId: z.string().uuid().optional(),
  sourceSubagentId: z.string().trim().min(1).max(120).optional(),
  sourceEventId: z.string().uuid().optional(),
  evidenceRefs: z.array(z.string().trim().min(1).max(240)).max(50).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict()
export type RecordExperienceInput = Readonly<z.infer<typeof recordExperienceInputSchema>>

export type RecordedExperience = Readonly<{
  id: string
  state: 'ACTIVE'
  deduplicated: boolean
}>

export const recallInputSchema = z.object({
  query: z.string().trim().min(3).max(4_000),
  goal: z.string().trim().min(1).max(4_000).optional(),
  taskId: z.string().trim().min(1).max(160).optional(),
  projectId: z.string().trim().min(1).max(160).optional(),
  entity: memoryEntityRefSchema.optional(),
  maxItems: z.number().int().min(1).max(50).default(10),
  maxTokens: z.number().int().min(128).max(8_192).default(2_048),
  includeGlobal: z.boolean().default(true),
}).strict()
export type RecallInput = Readonly<z.input<typeof recallInputSchema>>

export type RecalledMemory = Readonly<{
  id: string
  bankId: string
  sourceRecordId: string
  sourceEventId?: string
  evidenceRefs: readonly string[]
  type: 'experience' | 'observation'
  text: string
  context?: string
  occurredAt?: string
  score: number
}>

export type RecallResult = Readonly<{
  items: readonly RecalledMemory[]
  estimatedTokens: number
}>

export type BusinessFact = Readonly<{
  id: string
  kind: string
  text: string
  occurredAt?: string
  evidenceRefs: readonly string[]
  priority: number
}>

export type ContextPack = Readonly<{
  tenantId: string
  agentId: string
  taskId?: string
  projectId?: string
  entity?: MemoryEntityRef
  goal: string
  workingMemory: readonly string[]
  businessFacts: readonly BusinessFact[]
  memories: readonly RecalledMemory[]
  estimatedTokens: number
  maxTokens: number
}>

export type BuildContextInput = Readonly<{
  goal: string
  query?: string
  taskId?: string
  projectId?: string
  entity?: MemoryEntityRef
  workingMemory?: readonly string[]
  maxTokens?: number
  maxMemoryItems?: number
  includeGlobal?: boolean
}>

export type InvalidateInput = Readonly<{
  memoryId: string
  reason: string
}>

export type MemoryFeedbackSignal = 'HELPFUL' | 'UNHELPFUL' | 'CORRECT' | 'INCORRECT'

export type FeedbackInput = Readonly<{
  bankId: string
  externalMemoryId: string
  sourceRecordId?: string
  taskId?: string
  projectId?: string
  signal: MemoryFeedbackSignal
  comment?: string
}>

export interface MemoryGateway {
  record_experience(context: MemoryAccessContext, input: RecordExperienceInput): Promise<RecordedExperience>
  recall(context: MemoryAccessContext, input: RecallInput): Promise<RecallResult>
  build_context(context: MemoryAccessContext, input: BuildContextInput): Promise<ContextPack>
  invalidate(context: MemoryAccessContext, input: InvalidateInput): Promise<void>
  feedback(context: MemoryAccessContext, input: FeedbackInput): Promise<{ id: string }>
}
