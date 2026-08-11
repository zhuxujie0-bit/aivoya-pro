import type { BusinessFact, MemoryAccessContext, MemoryEntityRef } from './contracts.js'

export interface BusinessFactSource {
  load(context: MemoryAccessContext, input: Readonly<{
    goal: string
    entity?: MemoryEntityRef
    projectId?: string
    taskId?: string
    maxItems: number
  }>): Promise<readonly BusinessFact[]>
}

export class NoBusinessFacts implements BusinessFactSource {
  async load(): Promise<readonly BusinessFact[]> {
    return []
  }
}

