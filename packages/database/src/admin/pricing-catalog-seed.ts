import { Client } from 'pg'
import {
  CREDIT_KEYS,
  CREDITS,
  PLAN_KEYS,
  PLANS,
  UNLIMITED,
  type CreditKey,
  type PlanKey,
} from '@aivoya/contracts'

/**
 * Seeds the pricing catalog (EntitlementDefinitions + the 4 published Plans with their
 * PlanEntitlement limits) into the canonical database from the single-source-of-truth
 * catalog in `@aivoya/contracts`. Idempotent: existing entitlements/plans are left as-is.
 *
 * This seeds the GLOBAL catalog only. Putting a *tenant* onto a plan (subscription +
 * quota buckets) is `provisionPlan` (see plan-provisioning).
 */

const PLAN_VERSION = 1
/** BigInt limit used to represent an "unlimited/custom" plan quota. */
const UNLIMITED_LIMIT = 1_000_000n

export type PricingCatalogSeedResult = Readonly<{
  entitlementsCreated: number
  plansCreated: PlanKey[]
  plansSkipped: PlanKey[]
}>

export async function seedPricingCatalog(databaseUrl: string): Promise<PricingCatalogSeedResult> {
  if (!databaseUrl) throw new Error('DATABASE_URL_REQUIRED')
  const client = new Client({ connectionString: databaseUrl })
  let started = false
  try {
    await client.connect()
    await client.query('BEGIN')
    started = true
    await client.query('SET LOCAL ROLE aivoya_owner')
    const result = await performSeed(client)
    await client.query('COMMIT')
    started = false
    return result
  } catch (error) {
    if (started) await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    await client.end().catch(() => undefined)
  }
}

async function performSeed(client: Client): Promise<PricingCatalogSeedResult> {
  let entitlementsCreated = 0
  for (const key of CREDIT_KEYS) {
    const meta = CREDITS[key]
    const unit = key === 'digital_human.avatars' ? 'avatar' : 'credit'
    const inserted = await client.query(
      `INSERT INTO public.entitlement_definitions (key, kind, description, unit)
       VALUES ($1, 'QUOTA'::public."EntitlementKind", $2, $3)
       ON CONFLICT (key) DO NOTHING`,
      [key, meta.label, unit],
    )
    if (inserted.rowCount) entitlementsCreated += 1
  }

  const plansCreated: PlanKey[] = []
  const plansSkipped: PlanKey[] = []
  for (const planKey of PLAN_KEYS) {
    const existing = await client.query<{ id: string; published_at: string | null }>(
      'SELECT id, published_at FROM public.plans WHERE key = $1 AND version = $2 FOR UPDATE',
      [planKey, PLAN_VERSION],
    )
    if (existing.rows.length > 0) {
      plansSkipped.push(planKey)
      continue
    }
    await createPublishedPlan(client, planKey)
    plansCreated.push(planKey)
  }

  return { entitlementsCreated, plansCreated, plansSkipped }
}

async function createPublishedPlan(client: Client, planKey: PlanKey): Promise<void> {
  const plan = PLANS[planKey]
  const created = await client.query<{ id: string }>(
    `INSERT INTO public.plans (id, key, version, name)
     VALUES (gen_random_uuid(), $1, $2, $3)
     RETURNING id`,
    [planKey, PLAN_VERSION, plan.name],
  )
  const planId = created.rows[0]!.id

  for (const key of CREDIT_KEYS) {
    const quota = plan.quotas[key as CreditKey]
    const limit = quota === UNLIMITED ? UNLIMITED_LIMIT : BigInt(quota)
    await client.query(
      `INSERT INTO public.plan_entitlements (plan_id, plan_version, entitlement_key, enabled, limit_value)
       VALUES ($1, $2, $3, TRUE, $4::bigint)`,
      [planId, PLAN_VERSION, key, limit.toString()],
    )
  }

  // Publish last: entitlements must be attached before the plan becomes immutable.
  await client.query('UPDATE public.plans SET published_at = now() WHERE id = $1', [planId])
}
