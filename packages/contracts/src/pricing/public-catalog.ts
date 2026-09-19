/**
 * Public pricing catalog — the customer-safe projection of the pricing catalog,
 * served by the HTTP API (`GET /api/v1/pricing/catalog`) for the desktop app.
 *
 * The internal `costRmb` margin field on each credit (see `CreditMeta` in
 * `./catalog.ts`) is intentionally omitted here. This serializer is the single
 * place that enforces the "never expose costRmb to customers" rule — the API and
 * any client should go through it (or `publicPricingCatalogSchema`) rather than
 * reshaping the raw catalog themselves.
 */
import { z } from 'zod'

import {
  CREDIT_DISPLAY_ORDER,
  CREDIT_KEYS,
  CREDITS,
  PACKS,
  PLANS,
  UNLIMITED,
} from './catalog.js'

/** A credit meter as shown to customers — no `costRmb`. */
export const publicCreditSchema = z.object({
  key: z.string(),
  label: z.string(),
  desc: z.string(),
  unitPriceRmb: z.number(),
})

/** A plan tier. Quota/seat values of `unlimited` (-1) mean 不限/定制. */
export const publicPlanSchema = z.object({
  key: z.string(),
  name: z.string(),
  monthlyRmb: z.number().nullable(),
  annualRmb: z.number().nullable(),
  custom: z.boolean(),
  featured: z.boolean(),
  quotas: z.record(z.string(), z.number()),
  resultCap: z.number(),
  seats: z.number(),
  support: z.string(),
})

/** An à-la-carte top-up pack. */
export const publicPackSchema = z.object({
  id: z.string(),
  creditKey: z.string(),
  label: z.string(),
  quantity: z.number(),
  priceRmb: z.number(),
})

export const publicPricingCatalogSchema = z.object({
  plans: z.array(publicPlanSchema),
  credits: z.array(publicCreditSchema),
  packs: z.array(publicPackSchema),
  creditKeys: z.array(z.string()),
  creditDisplayOrder: z.array(z.string()),
  /** Sentinel value (-1) that quota/seat fields use for "unlimited / custom". */
  unlimited: z.number(),
})

export type PublicCredit = z.infer<typeof publicCreditSchema>
export type PublicPlan = z.infer<typeof publicPlanSchema>
export type PublicPack = z.infer<typeof publicPackSchema>
export type PublicPricingCatalog = z.infer<typeof publicPricingCatalogSchema>

/**
 * Build the customer-safe pricing catalog. Never includes the internal `costRmb`.
 * Credits are returned in `CREDIT_DISPLAY_ORDER` for consistent UI rendering.
 */
export function toPublicPricingCatalog(): PublicPricingCatalog {
  return {
    plans: Object.values(PLANS).map((plan) => ({
      key: plan.key,
      name: plan.name,
      monthlyRmb: plan.monthlyRmb,
      annualRmb: plan.annualRmb,
      custom: plan.custom,
      featured: plan.featured,
      quotas: { ...plan.quotas },
      resultCap: plan.resultCap,
      seats: plan.seats,
      support: plan.support,
    })),
    credits: CREDIT_DISPLAY_ORDER.map((key) => {
      const credit = CREDITS[key]
      return {
        key: credit.key,
        label: credit.label,
        desc: credit.desc,
        unitPriceRmb: credit.unitPriceRmb,
      }
    }),
    packs: PACKS.map((pack) => ({
      id: pack.id,
      creditKey: pack.creditKey,
      label: pack.label,
      quantity: pack.quantity,
      priceRmb: pack.priceRmb,
    })),
    creditKeys: [...CREDIT_KEYS],
    creditDisplayOrder: [...CREDIT_DISPLAY_ORDER],
    unlimited: UNLIMITED,
  }
}
