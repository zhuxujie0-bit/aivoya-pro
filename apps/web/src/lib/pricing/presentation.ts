import type { TranslationKey } from '@/i18n/types'

type PricingTranslator = (key: TranslationKey) => string

// These keys identify labels owned by the canonical static pricing catalog.
// Standard plan identities use these labels even when supplied by the API.
// Unknown/custom plan names and tenant names remain source data.
const creditLabels: Readonly<Record<string, TranslationKey>> = {
  "lead.search": "pricing.credit.search",
  "lead.enrich": "pricing.credit.enrich",
  "lead.outreach": "pricing.credit.outreach",
  "lead.verify": "pricing.credit.verify",
  "phase0.test.jobs": "pricing.credit.aiTask",
  "digital_human.avatars": "pricing.credit.avatar"
}

const creditDescriptions: Readonly<Record<string, TranslationKey>> = {
  "lead.search": "pricing.creditDescription.search",
  "lead.enrich": "pricing.creditDescription.enrich",
  "lead.outreach": "pricing.creditDescription.outreach",
  "lead.verify": "pricing.creditDescription.verify",
  "phase0.test.jobs": "pricing.creditDescription.aiTask",
  "digital_human.avatars": "pricing.creditDescription.avatar"
}

const planNames: Readonly<Record<string, TranslationKey>> = {
  "free": "pricing.plan.free",
  "pro": "pricing.plan.pro",
  "team": "pricing.plan.team",
  "enterprise": "pricing.plan.enterprise"
}

const planSupport: Readonly<Record<string, TranslationKey>> = {
  "free": "pricing.support.free",
  "pro": "pricing.support.pro",
  "team": "pricing.support.team",
  "enterprise": "pricing.support.enterprise"
}

const packLabels: Readonly<Record<string, TranslationKey>> = {
  "pack.enrich.100": "pricing.pack.enrich",
  "pack.outreach.100": "pricing.pack.outreach",
  "pack.verify.1000": "pricing.pack.verify",
  "pack.search.100": "pricing.pack.search",
  "pack.aitask.5000": "pricing.pack.aiTask",
  "pack.avatar.1": "pricing.pack.avatar"
}

function pricingLabel(
  keys: Readonly<Record<string, TranslationKey>>,
  key: string,
  t: PricingTranslator,
  fallback: string,
): string {
  return Object.hasOwn(keys, key) ? t(keys[key]) : fallback
}

export function pricingCreditLabel(key: string, t: PricingTranslator, fallback = '—'): string {
  return pricingLabel(creditLabels, key, t, fallback)
}

export function pricingCreditDescription(key: string, t: PricingTranslator, fallback = ''): string {
  return pricingLabel(creditDescriptions, key, t, fallback)
}

export function pricingPlanName(key: string, t: PricingTranslator, fallback = '—'): string {
  return pricingLabel(planNames, key, t, fallback)
}

export function pricingPlanSupport(key: string, t: PricingTranslator, fallback = '—'): string {
  return pricingLabel(planSupport, key, t, fallback)
}

export function pricingPackLabel(key: string, t: PricingTranslator, fallback = '—'): string {
  return pricingLabel(packLabels, key, t, fallback)
}
