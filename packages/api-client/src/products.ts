import { acceptedJobSchema } from '@aivoya/contracts/assets'
import { cursorPageSchema } from '@aivoya/contracts/cursor'
import {
  attachProductFileRequestSchema,
  createProductRequestSchema,
  productFilePageSchema,
  productFileViewSchema,
  productParseJobListItemSchema,
  productPageSchema,
  productViewSchema,
  updateProductRequestSchema,
} from '@aivoya/contracts/products'
import { z } from 'zod'

import type { ApiClient, CommandOptions, RequestControlOptions } from './client.js'
import { appendQuery, requestWithBody } from './client.js'

export interface PageQuery {
  readonly cursor?: string
  readonly limit?: number
}

type CreateProductRequest = z.input<typeof createProductRequestSchema>
type UpdateProductRequest = z.input<typeof updateProductRequestSchema>
type AttachProductFileRequest = z.input<typeof attachProductFileRequestSchema>
const productEvidenceSupplementalProfileSchema = z.enum(['OCR', 'VISION'])
const productEvidenceReasonCodeSchema = z.enum([
  'INITIAL_UPLOAD',
  'BASELINE',
  'USER_REQUESTED',
  'MANUAL_RETRY',
  'RETRY_AFTER_NEEDS_OCR',
  'RETRY_AFTER_NEEDS_VISION',
  'NEEDS_OCR',
  'NEEDS_VISION',
])
export const productEvidenceParseRequestSchema = z.object({
  supplementalProfiles: z.array(productEvidenceSupplementalProfileSchema).max(2).default([])
    .superRefine((profiles, context) => {
      if (new Set(profiles).size !== profiles.length) {
        context.addIssue({ code: 'custom', message: 'supplementalProfiles must be unique' })
      }
    }),
  reasonCode: productEvidenceReasonCodeSchema.default('INITIAL_UPLOAD'),
}).strict()
export type ProductEvidenceParseRequest = z.input<typeof productEvidenceParseRequestSchema>
type ProductView = z.output<typeof productViewSchema>
type ProductPage = z.output<typeof productPageSchema>
type ProductFileView = z.output<typeof productFileViewSchema>
type ProductFilePage = z.output<typeof productFilePageSchema>
type AcceptedJob = z.output<typeof acceptedJobSchema>
type JobPage = z.output<ReturnType<typeof cursorPageSchema<typeof productParseJobListItemSchema>>>

const jobPageSchema = cursorPageSchema(productParseJobListItemSchema)

export interface ProductsClient {
  list(query?: PageQuery, options?: RequestControlOptions): Promise<ProductPage>
  create(body: CreateProductRequest, options: CommandOptions): Promise<ProductView>
  get(id: string, options?: RequestControlOptions): Promise<ProductView>
  update(id: string, body: UpdateProductRequest, options: CommandOptions): Promise<ProductView>
  archive(id: string, options: CommandOptions): Promise<ProductView>
  listFiles(id: string, query?: PageQuery, options?: RequestControlOptions): Promise<ProductFilePage>
  attachFile(id: string, body: AttachProductFileRequest, options: CommandOptions): Promise<ProductFileView>
  removeFile(id: string, fileId: string, options: CommandOptions): Promise<ProductFileView>
  parseFile(
    id: string,
    fileId: string,
    bodyOrOptions: ProductEvidenceParseRequest | CommandOptions,
    options?: CommandOptions,
  ): Promise<AcceptedJob>
  listParseJobs(id: string, query?: PageQuery, options?: RequestControlOptions): Promise<JobPage>
}

export function createProductsClient(client: ApiClient): ProductsClient {
  return {
    list: (query = {}, options) => client.get(appendQuery('/products', query), productPageSchema, options),
    create: (body, options) => client.post('/products', productViewSchema, requestWithBody(body, options)),
    get: (id, options) => client.get(`/products/${segment(id)}`, productViewSchema, options),
    update: (id, body, options) => client.patch(
      `/products/${segment(id)}`,
      productViewSchema,
      requestWithBody(body, options),
    ),
    archive: (id, options) => client.delete(`/products/${segment(id)}`, productViewSchema, options),
    listFiles: (id, query = {}, options) => client.get(
      appendQuery(`/products/${segment(id)}/files`, query),
      productFilePageSchema,
      options,
    ),
    attachFile: (id, body, options) => client.post(
      `/products/${segment(id)}/files`,
      productFileViewSchema,
      requestWithBody(body, options),
    ),
    removeFile: (id, fileId, options) => client.delete(
      `/products/${segment(id)}/files/${segment(fileId)}`,
      productFileViewSchema,
      options,
    ),
    parseFile: (id, fileId, bodyOrOptions, options) => {
      const hasBody = options !== undefined
      const body = hasBody ? productEvidenceParseRequestSchema.parse(bodyOrOptions) : undefined
      const commandOptions = (hasBody ? options : bodyOrOptions) as CommandOptions
      return client.post(
        `/products/${segment(id)}/files/${segment(fileId)}/parse`,
        acceptedJobSchema,
        hasBody ? requestWithBody(body, commandOptions) : commandOptions,
      )
    },
    listParseJobs: (id, query = {}, options) => client.get(
      appendQuery(`/products/${segment(id)}/parse-jobs`, query),
      jobPageSchema,
      { ...options, cache: 'no-store' },
    ),
  }
}

function segment(value: string): string {
  return encodeURIComponent(value)
}
