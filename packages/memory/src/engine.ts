export type MemoryBankClass = 'PRIVATE' | 'PROJECT' | 'TENANT' | 'GLOBAL'

export type TagGroupLeaf = Readonly<{
  tags: readonly string[]
  match: 'all_strict' | 'exact'
}>

export type TagGroup = TagGroupLeaf | Readonly<{ or: readonly TagGroupLeaf[] }>

export type MemoryBank = Readonly<{
  bankId: string
  bankClass: MemoryBankClass
  tags: readonly string[]
}>

export type EngineRecallItem = Readonly<{
  id: string
  text: string
  type: 'experience' | 'observation'
  context?: string
  occurredAt?: string
  sourceFactIds: readonly string[]
  score: number
}>

export interface MemoryEngine {
  ensureBank(bank: MemoryBank): Promise<void>
  retainExperience(input: Readonly<{
    bank: MemoryBank
    documentId: string
    content: string
    context: string
    timestamp: string
  }>): Promise<{ externalMemoryIds: readonly string[] }>
  recall(input: Readonly<{
    bank: MemoryBank
    query: string
    maxTokens: number
    tagGroups: readonly TagGroup[]
  }>): Promise<readonly EngineRecallItem[]>
  invalidate(bank: MemoryBank, externalMemoryIds: readonly string[], reason: string): Promise<void>
  consolidate(bank: MemoryBank, observationScopes: readonly (readonly string[])[]): Promise<void>
}
