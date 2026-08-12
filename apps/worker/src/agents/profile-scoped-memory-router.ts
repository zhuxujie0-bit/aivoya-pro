import type { MemoryAccessContext, RecallInput } from '@aivoya/memory'
import { MemoryBankRouter } from '@aivoya/memory'

import type { AgentMemoryProfile } from './memory-profile.js'

export class ProfileScopedMemoryBankRouter extends MemoryBankRouter {
  constructor(
    private readonly profile: AgentMemoryProfile,
    globalBankSeed?: string,
  ) {
    super(globalBankSeed)
  }

  override routeRecall(context: MemoryAccessContext, input: RecallInput) {
    const readable = new Set(this.profile.scopePolicy.readableScopes)
    return super.routeRecall(context, input).flatMap((bank) => {
      if (bank.bankClass === 'PROJECT' && !readable.has('PROJECT')) return []
      if (bank.bankClass === 'TENANT' && !readable.has('TENANT')) return []
      if (bank.bankClass === 'GLOBAL' && !readable.has('GLOBAL')) return []
      if (bank.bankClass !== 'PRIVATE') return [bank]

      const allowAgent = readable.has('AGENT')
      const allowTask = readable.has('TASK') && input.taskId !== undefined
      if (!allowAgent && !allowTask) return []
      const disjunction = bank.tagGroups.find(
        (group): group is Extract<typeof group, { or: unknown }> => 'or' in group,
      )
      const taskTags = disjunction?.or.find(({ tags }) => tags.includes('scope:task'))?.tags ?? []
      return [{
        ...bank,
        tagGroups: [{
          or: [
            ...(allowAgent ? [{ tags: ['scope:agent'], match: 'all_strict' as const }] : []),
            ...(allowTask ? [{
              tags: taskTags,
              match: 'all_strict' as const,
            }] : []),
          ],
        }],
      }]
    })
  }

  allowedBankIds(context: MemoryAccessContext, input: RecallInput): ReadonlySet<string> {
    return new Set(this.routeRecall(context, input).map(({ bankId }) => bankId))
  }
}
