import {
  acceptedJobSchema,
  approveAssetRequestSchema,
  assetFolderPageSchema,
  assetFolderViewSchema,
  assetPageSchema,
  assetVersionPageSchema,
  assetViewSchema,
  createAssetRequestSchema,
  createFolderRequestSchema,
  generateTextRequestSchema,
  restoreAssetRequestSchema,
  signedDownloadResponseSchema,
  updateAssetRequestSchema,
  updateFolderRequestSchema,
} from '@aivoya/contracts/assets'
import type { z } from 'zod'

import type { ApiClient, CommandOptions, RequestControlOptions } from './client.js'
import { appendQuery, requestWithBody } from './client.js'
import type { PageQuery } from './products.js'

export interface AssetListQuery extends PageQuery {
  readonly folderId?: string | null
  readonly productId?: string
  readonly kind?: 'COPY' | 'IMAGE' | 'POSTER' | 'VIDEO' | 'DIGITAL_HUMAN' | 'DOCUMENT'
  readonly status?: 'DRAFT' | 'PENDING_REVIEW' | 'APPROVED' | 'ARCHIVED'
  readonly channel?: 'EMAIL' | 'LINKEDIN' | 'WHATSAPP' | 'LANDING_PAGE' | 'GENERAL'
  readonly market?: string
}

type AssetFolderPage = z.output<typeof assetFolderPageSchema>
type AssetFolderView = z.output<typeof assetFolderViewSchema>
type AssetPage = z.output<typeof assetPageSchema>
type AssetView = z.output<typeof assetViewSchema>
type AssetVersionPage = z.output<typeof assetVersionPageSchema>
type SignedDownload = z.output<typeof signedDownloadResponseSchema>
type AcceptedJob = z.output<typeof acceptedJobSchema>
type CreateFolderRequest = z.input<typeof createFolderRequestSchema>
type UpdateFolderRequest = z.input<typeof updateFolderRequestSchema>
type CreateAssetRequest = z.input<typeof createAssetRequestSchema>
type UpdateAssetRequest = z.input<typeof updateAssetRequestSchema>
type ApproveAssetRequest = z.input<typeof approveAssetRequestSchema>
type RestoreAssetRequest = z.input<typeof restoreAssetRequestSchema>
type GenerateTextRequest = z.input<typeof generateTextRequestSchema>

export interface AssetsClient {
  listFolders(query?: PageQuery, options?: RequestControlOptions): Promise<AssetFolderPage>
  createFolder(body: CreateFolderRequest, options: CommandOptions): Promise<AssetFolderView>
  updateFolder(id: string, body: UpdateFolderRequest, options: CommandOptions): Promise<AssetFolderView>
  archiveFolder(id: string, body: ApproveAssetRequest, options: CommandOptions): Promise<AssetFolderView>
  list(query?: AssetListQuery, options?: RequestControlOptions): Promise<AssetPage>
  create(body: CreateAssetRequest, options: CommandOptions): Promise<AssetView>
  get(id: string, options?: RequestControlOptions): Promise<AssetView>
  update(id: string, body: UpdateAssetRequest, options: CommandOptions): Promise<AssetView>
  archive(id: string, body: ApproveAssetRequest, options: CommandOptions): Promise<AssetView>
  restore(id: string, body: RestoreAssetRequest, options: CommandOptions): Promise<AssetView>
  listVersions(id: string, query?: PageQuery, options?: RequestControlOptions): Promise<AssetVersionPage>
  approve(id: string, body: ApproveAssetRequest, options: CommandOptions): Promise<AssetView>
  download(id: string, options?: RequestControlOptions): Promise<SignedDownload>
}

export interface GenerationClient {
  generateText(body: GenerateTextRequest, options: CommandOptions): Promise<AcceptedJob>
}

export function createAssetsClient(client: ApiClient): AssetsClient {
  return {
    listFolders: (query = {}, options) => client.get(
      appendQuery('/asset-folders', query),
      assetFolderPageSchema,
      options,
    ),
    createFolder: (body, options) => client.post(
      '/asset-folders',
      assetFolderViewSchema,
      requestWithBody(body, options),
    ),
    updateFolder: (id, body, options) => client.patch(
      `/asset-folders/${segment(id)}`,
      assetFolderViewSchema,
      requestWithBody(body, options),
    ),
    archiveFolder: (id, body, options) => client.delete(
      `/asset-folders/${segment(id)}`,
      assetFolderViewSchema,
      requestWithBody(body, options),
    ),
    list: (query = {}, options) => client.get(appendQuery('/assets', query), assetPageSchema, options),
    create: (body, options) => client.post('/assets', assetViewSchema, requestWithBody(body, options)),
    get: (id, options) => client.get(`/assets/${segment(id)}`, assetViewSchema, options),
    update: (id, body, options) => client.patch(
      `/assets/${segment(id)}`,
      assetViewSchema,
      requestWithBody(body, options),
    ),
    archive: (id, body, options) => client.delete(
      `/assets/${segment(id)}`,
      assetViewSchema,
      requestWithBody(body, options),
    ),
    restore: (id, body, options) => client.post(
      `/assets/${segment(id)}/restore`,
      assetViewSchema,
      requestWithBody(body, options),
    ),
    listVersions: (id, query = {}, options) => client.get(
      appendQuery(`/assets/${segment(id)}/versions`, query),
      assetVersionPageSchema,
      options,
    ),
    approve: (id, body, options) => client.post(
      `/assets/${segment(id)}/approve`,
      assetViewSchema,
      requestWithBody(body, options),
    ),
    download: (id, options) => client.get(
      `/assets/${segment(id)}/download`,
      signedDownloadResponseSchema,
      options,
    ),
  }
}

export function createGenerationClient(client: ApiClient): GenerationClient {
  return {
    generateText: (body, options) => client.post(
      '/content/generate-text',
      acceptedJobSchema,
      requestWithBody(body, options),
    ),
  }
}

function segment(value: string): string {
  return encodeURIComponent(value)
}
