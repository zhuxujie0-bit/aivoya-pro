import { z } from 'zod'
import { PLAN_KEYS, PACKS } from '../pricing/catalog.js'

/**
 * 购买/升级「意向」(intent) 流程契约。
 *
 * 客户在计费页面发起两类意向：topup（加购某个 à-la-carte 包）或 upgrade（升级到某个套餐）。
 * 意向进入运营收件箱（operator inbox）待审批，最终状态为 pending/approved/rejected。
 *
 * 与 pricing/catalog 保持一致：targetPlanKey 复用 PLAN_KEYS 的套餐概念，packId 复用 PACKS 的包 id 概念。
 * 这里刻意用 z.string()（带长度上限）而非 z.enum，以便旧的包/套餐 id 在过渡期仍可被接受，
 * 具体是否可购再由服务端对照 PACKS / PLAN_KEYS 校验。
 *
 * PLAN_KEYS / PACKS 被 import 以确保本模块与目录（catalog）同源，并在类型层面提示可选值。
 */

/** À-la-carte 包 id 的已知集合（来自 catalog.PACKS），用于服务端参考校验。 */
export const KNOWN_PACK_IDS = PACKS.map((pack) => pack.id) as readonly string[]

/** 已知套餐 key（来自 catalog.PLAN_KEYS），用于服务端参考校验。 */
export const KNOWN_PLAN_KEYS = PLAN_KEYS as readonly string[]

export const createBillingIntentRequestSchema = z
  .object({
    kind: z.enum(['topup', 'upgrade']),
    packId: z.string().max(64).optional(),
    targetPlanKey: z.string().max(32).optional(),
    quantity: z.number().int().min(1).max(999).default(1),
    note: z.string().max(500).optional(),
  })
  .strict()
  .refine((value) => (value.kind === 'topup' ? Boolean(value.packId) : true), {
    message: 'packId is required when kind is "topup"',
    path: ['packId'],
  })
  .refine((value) => (value.kind === 'upgrade' ? Boolean(value.targetPlanKey) : true), {
    message: 'targetPlanKey is required when kind is "upgrade"',
    path: ['targetPlanKey'],
  })
export type CreateBillingIntentRequest = z.infer<typeof createBillingIntentRequestSchema>

export const billingIntentViewSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['topup', 'upgrade']),
  packId: z.string().nullable(),
  targetPlanKey: z.string().nullable(),
  quantity: z.number().int().min(1).max(999),
  note: z.string().nullable(),
  status: z.enum(['pending', 'approved', 'rejected']),
  createdAt: z.string().datetime(),
  // 运营收件箱（operator inbox）需要的租户信息。
  tenantId: z.string(),
  tenantName: z.string(),
  tenantSlug: z.string(),
})
export type BillingIntentView = z.infer<typeof billingIntentViewSchema>

export const billingIntentListSchema = z.object({
  intents: z.array(billingIntentViewSchema),
})
export type BillingIntentList = z.infer<typeof billingIntentListSchema>
