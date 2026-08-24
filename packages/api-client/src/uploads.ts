import {
  completeUploadRequestSchema,
  createUploadRequestSchema,
  createUploadResponseSchema,
  signUploadPartsRequestSchema,
  signUploadPartsResponseSchema,
  uploadViewSchema,
} from '@aivoya/contracts/uploads'
import { z } from 'zod'

import type { ApiClient, CommandOptions, RequestControlOptions } from './client.js'
import { requestWithBody } from './client.js'

type CreateUploadRequest = z.input<typeof createUploadRequestSchema>
type CreateUploadResponse = z.output<typeof createUploadResponseSchema>
type SignUploadPartsRequest = z.input<typeof signUploadPartsRequestSchema>
type SignUploadPartsResponse = z.output<typeof signUploadPartsResponseSchema>
type CompleteUploadRequest = z.input<typeof completeUploadRequestSchema>
type UploadView = z.output<typeof uploadViewSchema>

export interface UploadsClient {
  create(body: CreateUploadRequest, options: CommandOptions): Promise<CreateUploadResponse>
  signParts(id: string, body: SignUploadPartsRequest, options?: RequestControlOptions): Promise<SignUploadPartsResponse>
  complete(id: string, body: CompleteUploadRequest, options: CommandOptions): Promise<UploadView>
  abort(id: string, options: CommandOptions): Promise<void>
  get(id: string, options?: RequestControlOptions): Promise<UploadView>
}

export function createUploadsClient(client: ApiClient): UploadsClient {
  return {
    create: (body, options) => client.post('/uploads', createUploadResponseSchema, requestWithBody(body, options)),
    signParts: (id, body, options) => client.post(
      `/uploads/${segment(id)}/parts`,
      signUploadPartsResponseSchema,
      requestWithBody(body, options),
    ),
    complete: (id, body, options) => client.post(
      `/uploads/${segment(id)}/complete`,
      uploadViewSchema,
      requestWithBody(body, options),
    ),
    abort: (id, options) => client.delete(`/uploads/${segment(id)}`, z.undefined(), options),
    get: (id, options) => client.get(`/uploads/${segment(id)}`, uploadViewSchema, options),
  }
}

function segment(value: string): string {
  return encodeURIComponent(value)
}
