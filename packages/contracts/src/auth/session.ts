import { z } from 'zod'
import { PERMISSION_KEYS } from './permissions.js'

export const AuthLoginRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    password: z.string().min(12).max(256),
    tenantSlug: z.string().trim().toLowerCase().min(1).max(63).optional(),
    remember: z.boolean().default(false),
    humanVerificationProof: z.string().min(32).max(256).optional(),
  })
  .strict()

export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>

const opaqueHumanVerificationValue = z.string().min(32).max(256)

export const AuthLoginIntentRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    remember: z.boolean().default(false),
  })
  .strict()
export type AuthLoginIntentRequest = z.infer<typeof AuthLoginIntentRequestSchema>

export const AuthLoginIntentResponseSchema = z
  .object({
    challengeRequired: z.boolean(),
    challengeId: opaqueHumanVerificationValue.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.challengeRequired !== Boolean(value.challengeId)) {
      context.addIssue({ code: 'custom', message: 'challengeId must match challengeRequired' })
    }
  })
export type AuthLoginIntentResponse = z.infer<typeof AuthLoginIntentResponseSchema>

export const AuthHumanVerificationRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(320),
    challengeId: opaqueHumanVerificationValue,
  })
  .strict()
export type AuthHumanVerificationRequest = z.infer<typeof AuthHumanVerificationRequestSchema>

export const AuthHumanVerificationResponseSchema = z
  .object({ proof: opaqueHumanVerificationValue })
  .strict()
export type AuthHumanVerificationResponse = z.infer<typeof AuthHumanVerificationResponseSchema>

// Backward-compatible name for consumers that have not moved to the formal auth name yet.
export const LoginRequestSchema = AuthLoginRequestSchema
export type LoginRequest = AuthLoginRequest

// Kept for the development-only compatibility endpoint.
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
    accountManagerName: z.string().min(1).nullable(),
    accountManagerEmail: z.string().email().nullable(),
  }),
  membership: z.object({
    id: z.string().uuid(),
    roles: z.array(z.string().min(1).max(64)),
  }),
  permissions: z.array(z.enum(PERMISSION_KEYS)),
  subscription: z.object({
    planKey: z.string().optional(),
    planName: z.string().min(1),
    endsAt: z.string().datetime().nullable(),
  }).nullable(),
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
