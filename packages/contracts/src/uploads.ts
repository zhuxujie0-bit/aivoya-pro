import { z } from 'zod'

const integerStringSchema = z.string().regex(/^(0|[1-9]\d*)$/)
const positiveIntegerStringSchema = z.string().regex(/^[1-9]\d*$/)
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)
const dateTimeSchema = z.string().datetime({ offset: true })

function hasNoControlCharacters(value: string): boolean {
  return Array.from(value).every((character) => {
    const codePoint = character.codePointAt(0)
    return codePoint !== undefined && codePoint >= 32 && codePoint !== 127
  })
}

export const uploadStatusSchema = z.enum([
  'INITIATED', 'UPLOADING', 'VERIFYING', 'COMPLETED', 'ABORTED', 'EXPIRED', 'FAILED',
])

export const createUploadRequestSchema = z.object({
  originalName: z.string().trim().min(1).max(255).refine(hasNoControlCharacters),
  declaredMimeType: z.string().trim().min(1).max(127),
  size: positiveIntegerStringSchema,
  sha256: sha256Schema.optional(),
}).strict()

export const createUploadResponseSchema = z.object({
  uploadId: z.string().uuid(),
  partSize: positiveIntegerStringSchema,
  partCount: z.number().int().min(1).max(10_000),
  expiresAt: dateTimeSchema,
}).strict()

export const signUploadPartsRequestSchema = z.object({
  partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(100),
}).strict().superRefine(({ partNumbers }, context) => {
  if (new Set(partNumbers).size !== partNumbers.length) {
    context.addIssue({ code: 'custom', message: 'partNumbers must be unique', path: ['partNumbers'] })
  }
})

export const signedUploadPartSchema = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  url: z.string().url(),
  expiresAt: dateTimeSchema,
}).strict()

export const signUploadPartsResponseSchema = z.object({
  parts: z.array(signedUploadPartSchema).min(1).max(100),
}).strict()

export const completedUploadPartSchema = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  etag: z.string().trim().min(1).max(1024),
}).strict()

export const completeUploadRequestSchema = z.object({
  parts: z.array(completedUploadPartSchema).min(1).max(10_000),
}).strict().superRefine(({ parts }, context) => {
  const partNumbers = parts.map(({ partNumber }) => partNumber)
  if (new Set(partNumbers).size !== partNumbers.length) {
    context.addIssue({ code: 'custom', message: 'parts must contain unique part numbers', path: ['parts'] })
  }
})

export const uploadViewSchema = z.object({
  id: z.string().uuid(),
  originalName: z.string().min(1).max(255),
  declaredMimeType: z.string().min(1).max(127),
  detectedMimeType: z.string().min(1).max(127).nullable(),
  declaredSize: positiveIntegerStringSchema,
  verifiedSize: integerStringSchema.nullable(),
  sha256: sha256Schema.nullable(),
  status: uploadStatusSchema,
  partSize: positiveIntegerStringSchema,
  partCount: z.number().int().min(1).max(10_000),
  expiresAt: dateTimeSchema,
  completedAt: dateTimeSchema.nullable(),
  createdAt: dateTimeSchema,
}).strict()

export type UploadStatus = z.infer<typeof uploadStatusSchema>
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>
export type SignUploadPartsRequest = z.infer<typeof signUploadPartsRequestSchema>
export type CompleteUploadRequest = z.infer<typeof completeUploadRequestSchema>
export type UploadView = z.infer<typeof uploadViewSchema>
