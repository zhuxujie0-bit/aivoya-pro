import { z } from 'zod'
import { MeResponseSchema } from './auth/session.js'

const desktopCredentialSchema = z.string().min(32).max(256)
const dateTimeSchema = z.string().datetime({ offset: true })

export const DesktopLoginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(12).max(256),
  tenantSlug: z.string().trim().toLowerCase().min(1).max(63).optional(),
  remember: z.boolean().default(true),
}).strict()

export const DesktopRefreshRequestSchema = z.object({
  refreshToken: desktopCredentialSchema,
}).strict()

export const DesktopLogoutRequestSchema = DesktopRefreshRequestSchema

export const DesktopSessionResponseSchema = z.object({
  accessToken: desktopCredentialSchema,
  accessExpiresAt: dateTimeSchema,
  refreshToken: desktopCredentialSchema,
  refreshExpiresAt: dateTimeSchema,
  principal: MeResponseSchema,
}).strict()

export type DesktopLoginRequest = z.infer<typeof DesktopLoginRequestSchema>
export type DesktopRefreshRequest = z.infer<typeof DesktopRefreshRequestSchema>
export type DesktopLogoutRequest = z.infer<typeof DesktopLogoutRequestSchema>
export type DesktopSessionResponse = z.infer<typeof DesktopSessionResponseSchema>

