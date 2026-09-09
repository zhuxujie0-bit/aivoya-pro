import { z } from 'zod'

/**
 * Self-serve checkout contracts. The client sends a checkout request; the server computes the amount
 * from the pricing catalog (never trusts a client-supplied price) and returns a QR to render.
 */

export const PAYMENT_METHODS = ['alipay', 'wechat'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const PAYMENT_CYCLES = ['monthly', 'yearly'] as const
export type PaymentCycle = (typeof PAYMENT_CYCLES)[number]

export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'expired'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export const createCheckoutRequestSchema = z
  .object({
    kind: z.enum(['plan', 'topup']),
    method: z.enum(PAYMENT_METHODS),
    planKey: z.string().max(32).optional(),
    cycle: z.enum(PAYMENT_CYCLES).optional(),
    packId: z.string().max(64).optional(),
    quantity: z.number().int().min(1).max(999).default(1),
  })
  .strict()
  .refine((v) => v.kind !== 'plan' || (!!v.planKey && !!v.cycle), {
    message: 'plan checkout requires planKey and cycle',
  })
  .refine((v) => v.kind !== 'topup' || !!v.packId, {
    message: 'topup checkout requires packId',
  })
export type CreateCheckoutRequest = z.infer<typeof createCheckoutRequestSchema>

export const checkoutResponseSchema = z.object({
  chargeId: z.string().uuid(),
  qrContent: z.string(),
  amountRmb: z.number().int(),
  method: z.enum(PAYMENT_METHODS),
  /** True in mock mode — the UI shows a "simulate payment" button (no real gateway yet). */
  simulate: z.boolean(),
})
export type CheckoutResponse = z.infer<typeof checkoutResponseSchema>

export const paymentStatusResponseSchema = z.object({ status: z.enum(PAYMENT_STATUSES) })
export type PaymentStatusResponse = z.infer<typeof paymentStatusResponseSchema>

export const paymentViewSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  tenantName: z.string(),
  tenantSlug: z.string(),
  kind: z.enum(['plan', 'topup']),
  planKey: z.string().nullable(),
  cycle: z.enum(PAYMENT_CYCLES).nullable(),
  packId: z.string().nullable(),
  quantity: z.number().int(),
  method: z.enum(PAYMENT_METHODS),
  amountRmb: z.number().int(),
  status: z.enum(PAYMENT_STATUSES),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
})
export type PaymentView = z.infer<typeof paymentViewSchema>
