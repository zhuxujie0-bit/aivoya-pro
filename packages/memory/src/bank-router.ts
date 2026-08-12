import { createHash } from 'node:crypto'

import type { MemoryAccessContext, RecallInput, RecordExperienceInput } from './contracts.js'
import type { MemoryBank, MemoryBankClass, TagGroup } from './engine.js'

export type RoutedWriteBank = MemoryBank & Readonly<{ scopeKey: string }>
export type RoutedRecallBank = MemoryBank & Readonly<{ tagGroups: readonly TagGroup[] }>

export class MemoryBankRouter {
  private readonly globalBankId: string

  constructor(globalBankSeed = 'aivoya-platform-global-v1') {
    this.globalBankId = opaque(`global:${globalBankSeed}`)
  }

  routeWrite(context: MemoryAccessContext, input: RecordExperienceInput): RoutedWriteBank {
    switch (input.scope) {
      case 'TASK': {
        if (!input.taskId) throw new TypeError('TASK memory requires taskId')
        return {
          bankId: privateBank(context),
          bankClass: 'PRIVATE',
          scopeKey: input.taskId,
          tags: ['scope:task', tag('task', input.taskId)],
        }
      }
      case 'AGENT':
        return {
          bankId: privateBank(context),
          bankClass: 'PRIVATE',
          scopeKey: context.agentId,
          tags: ['scope:agent'],
        }
      case 'PROJECT': {
        if (!input.projectId) throw new TypeError('PROJECT memory requires projectId')
        return {
          bankId: opaque(`project:${context.tenantId}:${input.projectId}`),
          bankClass: 'PROJECT',
          scopeKey: input.projectId,
          tags: ['scope:project'],
        }
      }
      case 'TENANT':
        return {
          bankId: opaque(`tenant:${context.tenantId}`),
          bankClass: 'TENANT',
          scopeKey: context.tenantId,
          tags: ['scope:tenant'],
        }
      case 'GLOBAL':
        throw new TypeError('GLOBAL memory is read-only in V1')
    }
  }

  routeRecall(context: MemoryAccessContext, input: RecallInput): readonly RoutedRecallBank[] {
    const taskFilters = input.taskId
      ? [
          { tags: ['scope:agent'], match: 'all_strict' as const },
          { tags: ['scope:task', tag('task', input.taskId)], match: 'all_strict' as const },
        ]
      : [{ tags: ['scope:agent'], match: 'all_strict' as const }]
    const banks: RoutedRecallBank[] = [{
      bankId: privateBank(context),
      bankClass: 'PRIVATE',
      tags: [],
      tagGroups: [{ or: taskFilters }],
    }]
    if (input.projectId) {
      banks.push({
        bankId: opaque(`project:${context.tenantId}:${input.projectId}`),
        bankClass: 'PROJECT',
        tags: ['scope:project'],
        tagGroups: [{ tags: ['scope:project'], match: 'all_strict' }],
      })
    }
    banks.push({
      bankId: opaque(`tenant:${context.tenantId}`),
      bankClass: 'TENANT',
      tags: ['scope:tenant'],
      tagGroups: [{ tags: ['scope:tenant'], match: 'all_strict' }],
    })
    if (input.includeGlobal !== false) {
      banks.push({
        bankId: this.globalBankId,
        bankClass: 'GLOBAL',
        tags: ['scope:global'],
        tagGroups: [{ tags: ['scope:global'], match: 'all_strict' }],
      })
    }
    return banks
  }

  isAccessibleBank(context: MemoryAccessContext, bankId: string, input: {
    taskId?: string
    projectId?: string
    includeGlobal?: boolean
  } = {}): boolean {
    return this.routeRecall(context, {
      query: 'access check',
      maxItems: 1,
      maxTokens: 128,
      includeGlobal: input.includeGlobal ?? true,
      ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
    }).some((bank) => bank.bankId === bankId)
  }

  tagsForScope(scope: RecordExperienceInput['scope'], scopeKey: string): readonly string[] {
    switch (scope) {
      case 'TASK': return ['scope:task', tag('task', scopeKey)]
      case 'AGENT': return ['scope:agent']
      case 'PROJECT': return ['scope:project']
      case 'TENANT': return ['scope:tenant']
      case 'GLOBAL': return ['scope:global']
    }
  }
}

function privateBank(context: MemoryAccessContext): string {
  return opaque(`private:${context.tenantId}:${context.agentId}`)
}

function tag(prefix: string, value: string): string {
  return `${prefix}:${opaque(value).slice(0, 24)}`
}

function opaque(value: string): string {
  return createHash('sha256').update(`aivoya-memory-v1:${value}`).digest('hex')
}

export function bankClassForScope(scope: RecordExperienceInput['scope']): MemoryBankClass {
  if (scope === 'TASK' || scope === 'AGENT') return 'PRIVATE'
  return scope
}
