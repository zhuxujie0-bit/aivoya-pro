import {
  InterpretDraftResponseSchema,
  SearchPlanSchema,
  type GenerateSearchPlanRequest,
  type InterpretDraftRequest,
  type InterpretDraftResponse,
  type SearchPlan,
} from '@aivoya/contracts/lead-search'
import {
  LeadDetailSchema,
  LeadImportCommitResponseSchema,
  LeadImportPreviewResponseSchema,
  LeadListResponseSchema,
  type LeadDetail,
  type LeadImportCommitRequest,
  type LeadImportCommitResponse,
  type LeadImportPreviewRequest,
  type LeadImportPreviewResponse,
  type LeadListQuery,
  type LeadListResponse,
} from '@aivoya/contracts/lead-import'
import type { ApiClient, CommandOptions, RequestControlOptions } from './client.js'
import { appendQuery, requestWithBody } from './client.js'

export interface LeadApi {
  interpretDraft(input: InterpretDraftRequest, options?: RequestControlOptions): Promise<InterpretDraftResponse>
  generatePlan(input: GenerateSearchPlanRequest, options?: RequestControlOptions): Promise<SearchPlan>
  previewImport(input: LeadImportPreviewRequest, options: CommandOptions): Promise<LeadImportPreviewResponse>
  commitImport(batchId: string, input: LeadImportCommitRequest, options: CommandOptions): Promise<LeadImportCommitResponse>
  listLeads(query: LeadListQuery, options?: RequestControlOptions): Promise<LeadListResponse>
  getLead(id: string, options?: RequestControlOptions): Promise<LeadDetail>
}

export function createLeadApi(client: ApiClient): LeadApi {
  return {
    interpretDraft: (input, options = {}) => client.post(
      '/lead-search-plans/interpret', InterpretDraftResponseSchema, requestWithBody(input, options),
    ),
    generatePlan: (input, options = {}) => client.post(
      '/lead-search-plans/generate', SearchPlanSchema, requestWithBody(input, options),
    ),
    previewImport: (input, options) => client.post(
      '/leads/imports/preview', LeadImportPreviewResponseSchema, requestWithBody(input, options),
    ),
    commitImport: (batchId, input, options) => client.post(
      `/leads/imports/${encodeURIComponent(batchId)}/commit`,
      LeadImportCommitResponseSchema,
      requestWithBody(input, options),
    ),
    listLeads: (query, options = {}) => client.get(
      appendQuery('/leads', query), LeadListResponseSchema, options,
    ),
    getLead: (id, options = {}) => client.get(
      `/leads/${encodeURIComponent(id)}`, LeadDetailSchema, options,
    ),
  }
}
