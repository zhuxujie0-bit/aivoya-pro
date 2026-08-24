import { cursorPageSchema } from '@aivoya/contracts/cursor'
import {
  knowledgeCommandResponseSchema,
  knowledgeEntryPageSchema,
  knowledgeEntryViewSchema,
  knowledgeVersionViewSchema,
  optimisticCommandRequestSchema,
  reviseKnowledgeRequestSchema,
  rollbackKnowledgeRequestSchema,
} from '@aivoya/contracts/products'
import type { z } from 'zod'

import type { ApiClient, CommandOptions, RequestControlOptions } from './client.js'
import { appendQuery, requestWithBody } from './client.js'
import type { PageQuery } from './products.js'

export interface KnowledgeListQuery extends PageQuery {
  readonly includeDoubted?: boolean
  readonly includeDeleted?: boolean
}

type KnowledgeEntryPage = z.output<typeof knowledgeEntryPageSchema>
type KnowledgeEntryView = z.output<typeof knowledgeEntryViewSchema>
type KnowledgeVersionPage = z.output<ReturnType<typeof cursorPageSchema<typeof knowledgeVersionViewSchema>>>
type KnowledgeCommandResponse = z.output<typeof knowledgeCommandResponseSchema>
type ReviseKnowledgeRequest = z.input<typeof reviseKnowledgeRequestSchema>
type OptimisticCommandRequest = z.input<typeof optimisticCommandRequestSchema>
type RollbackKnowledgeRequest = z.input<typeof rollbackKnowledgeRequestSchema>

const knowledgeVersionPageSchema = cursorPageSchema(knowledgeVersionViewSchema)

export interface KnowledgeClient {
  list(productId: string, query?: KnowledgeListQuery, options?: RequestControlOptions): Promise<KnowledgeEntryPage>
  get(id: string, options?: RequestControlOptions): Promise<KnowledgeEntryView>
  history(id: string, query?: PageQuery, options?: RequestControlOptions): Promise<KnowledgeVersionPage>
  revise(id: string, body: ReviseKnowledgeRequest, options: CommandOptions): Promise<KnowledgeCommandResponse>
  doubt(id: string, body: OptimisticCommandRequest, options: CommandOptions): Promise<KnowledgeCommandResponse>
  delete(id: string, body: OptimisticCommandRequest, options: CommandOptions): Promise<KnowledgeCommandResponse>
  restore(id: string, body: OptimisticCommandRequest, options: CommandOptions): Promise<KnowledgeCommandResponse>
  rollback(id: string, body: RollbackKnowledgeRequest, options: CommandOptions): Promise<KnowledgeCommandResponse>
}

export function createKnowledgeClient(client: ApiClient): KnowledgeClient {
  return {
    list: (productId, query = {}, options) => client.get(
      appendQuery(`/products/${segment(productId)}/knowledge`, query),
      knowledgeEntryPageSchema,
      options,
    ),
    get: (id, options) => client.get(`/knowledge/${segment(id)}`, knowledgeEntryViewSchema, options),
    history: (id, query = {}, options) => client.get(
      appendQuery(`/knowledge/${segment(id)}/versions`, query),
      knowledgeVersionPageSchema,
      options,
    ),
    revise: (id, body, options) => client.patch(
      `/knowledge/${segment(id)}`,
      knowledgeCommandResponseSchema,
      requestWithBody(body, options),
    ),
    doubt: (id, body, options) => client.post(
      `/knowledge/${segment(id)}/doubt`,
      knowledgeCommandResponseSchema,
      requestWithBody(body, options),
    ),
    delete: (id, body, options) => client.delete(
      `/knowledge/${segment(id)}`,
      knowledgeCommandResponseSchema,
      requestWithBody(body, options),
    ),
    restore: (id, body, options) => client.post(
      `/knowledge/${segment(id)}/restore`,
      knowledgeCommandResponseSchema,
      requestWithBody(body, options),
    ),
    rollback: (id, body, options) => client.post(
      `/knowledge/${segment(id)}/rollback`,
      knowledgeCommandResponseSchema,
      requestWithBody(body, options),
    ),
  }
}

function segment(value: string): string {
  return encodeURIComponent(value)
}
