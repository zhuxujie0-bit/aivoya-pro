import { z } from 'zod'

export const BrowserCommandSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('navigate'), url: z.string().url() }).strict(),
  z.object({ kind: z.literal('submit_query'), query: z.string().trim().min(1).max(500) }).strict(),
  z.object({ kind: z.literal('click_recognized'), targetId: z.string().min(1).max(100) }).strict(),
  z.object({
    kind: z.literal('scroll'),
    direction: z.enum(['down', 'up']),
    pixels: z.number().int().min(100).max(1_200),
  }).strict(),
  z.object({ kind: z.literal('go_back') }).strict(),
  z.object({ kind: z.literal('upload_plan_image'), localAssetId: z.string().uuid() }).strict(),
])

export type AllowedBrowserCommand = z.infer<typeof BrowserCommandSchema>
