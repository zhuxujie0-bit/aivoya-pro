import { z } from 'zod'
import { PERMISSION_KEYS } from './permissions.js'

export const DevLoginRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    password: z.string().min(12).max(256),
    tenantSlug: z.string().trim().toLowerCase().min(1).max(63).optional(),
    remember: z.boolean().default(false),
  })
  .strict()

export type DevLoginRequest = z.infer<typeof DevLoginRequestSchema>

export const MeResponseSchema = z.object({
  user: z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    displayName: z.string().min(1),
    locale: z.string().min(2),
  }),
  tenant: z.object({
    id: z.string().uuid(),
    slug: z.string().min(1),
    name: z.string().min(1),
    timezone: z.string().min(1),
    locale: z.string().min(2),
  }),
  membership: z.object({
    id: z.string().uuid(),
    roles: z.array(z.string().min(1).max(64)),
  }),
  permissions: z.array(z.enum(PERMISSION_KEYS)),
  entitlements: z.array(
    z.object({
      key: z.string().min(1),
      kind: z.enum(['FEATURE', 'QUOTA']),
      enabled: z.boolean(),
      limit: z.string().regex(/^\d+$/).nullable(),
      used: z.string().regex(/^\d+$/).nullable(),
      reserved: z.string().regex(/^\d+$/).nullable(),
    }),
  ),
  sessionExpiresAt: z.string().datetime(),
})

export type MeResponse = z.infer<typeof MeResponseSchema>
