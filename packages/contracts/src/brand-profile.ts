import { z } from 'zod'

export const brandProfileResponseSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  companyName: z.string().min(1).max(160),
  nameEn: z.string().max(160),
  site: z.string().max(320),
  business: z.string().max(2_000),
  address: z.string().max(500),
  signature: z.string(),
}).strict()

export const brandProfileUpdateRequestSchema = z.object({
  version: z.number().int().min(0),
  companyName: z.string().trim().min(1).max(160),
  nameEn: z.string().max(160),
  site: z.string().max(320),
  business: z.string().max(2_000),
  address: z.string().max(500),
  signature: z.string().trim().min(1).max(10_000),
}).strict()

export type BrandProfileResponse = z.infer<typeof brandProfileResponseSchema>
export type BrandProfileUpdateRequest = z.infer<typeof brandProfileUpdateRequestSchema>
