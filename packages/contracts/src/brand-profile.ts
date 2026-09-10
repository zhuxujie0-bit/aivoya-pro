import { z } from 'zod'

/**
 * The logo is stored inline with the brand profile — either a normal link the user pasted, or a
 * small image embedded as a base64 data URL (the "upload a file" path; object storage here only
 * yields links that expire in minutes, so it can't back a persistent <img src>). The cap fits a
 * ~512 KiB image once base64-encoded (~700 KB of text) with headroom.
 */
const LOGO_URL_MAX = 1_000_000

/** Empty, a normal http(s)/relative link, or an inline image data URL — never arbitrary text/blobs. */
const isAcceptableLogo = (value: string): boolean =>
  value === '' ||
  /^(https?:\/\/|\.?\/)/u.test(value) ||
  /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,/u.test(value)

export const brandProfileResponseSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  companyName: z.string().min(1).max(160),
  nameEn: z.string().max(160),
  site: z.string().max(320),
  business: z.string().max(2_000),
  address: z.string().max(500),
  signature: z.string(),
  logoUrl: z.string().max(LOGO_URL_MAX),
}).strict()

export const brandProfileUpdateRequestSchema = z.object({
  version: z.number().int().min(0),
  companyName: z.string().trim().min(1).max(160),
  nameEn: z.string().max(160),
  site: z.string().max(320),
  business: z.string().max(2_000),
  address: z.string().max(500),
  signature: z.string().trim().min(1).max(10_000),
  logoUrl: z.string().trim().max(LOGO_URL_MAX).default('').refine(isAcceptableLogo, {
    message: 'logoUrl must be empty, an http(s)/relative link, or an image data URL',
  }),
}).strict()

export type BrandProfileResponse = z.infer<typeof brandProfileResponseSchema>
export type BrandProfileUpdateRequest = z.infer<typeof brandProfileUpdateRequestSchema>
