import { Client } from 'pg'
import { z } from 'zod'

const SYSTEM_ACTOR_ID = '00000000-0000-4000-8000-000000000000'
const CONTENT_ASSET_PERIOD = 'development'
const LIMIT = '1000'

const ENTITLEMENTS = [
  { key: 'product.parse', description: 'Product material parse operations', unit: 'file' },
  { key: 'phase0.test.jobs', description: 'Integration content asset jobs', unit: 'job' },
] as const

const TenantSlug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
const OffsetAwareTimestamp = z.string().datetime({ offset: true }).refine(
  (value) => Number.isFinite(new Date(value).getTime()),
)

const IntegrationContentQuotaInputSchema = z.object({
  tenantId: z.string().uuid(),
  tenantSlug: TenantSlug,
  requestId: z.string().uuid(),
  productParseLimit: z.literal(1000),
  contentAssetLimit: z.literal(1000),
  now: OffsetAwareTimestamp,
}).strict()

export type IntegrationContentQuotaInput = Readonly<z.infer<typeof IntegrationContentQuotaInputSchema>>

export type IntegrationContentQuotaResult = Readonly<{
  status: 'PROVISIONED' | 'NOOP'
  planKey: string
  planVersion: number
  productParsePeriod: string
  productParseLimit: '1000'
  contentAssetPeriod: 'development'
  contentAssetLimit: '1000'
}>

export type IntegrationContentQuotaErrorCode =
  | 'INPUT_INVALID'
  | 'DATABASE_DIRECT_URL_REQUIRED'
  | 'TENANT_NOT_FOUND'
  | 'TENANT_NOT_ACTIVE'
  | 'ENTITLEMENT_CONFLICT'
  | 'ACTIVE_SUBSCRIPTION_CONFLICT'
  | 'QUOTA_BUCKET_CONFLICT'
  | 'DATABASE_CONFLICT'
  | 'OPERATION_FAILED'

export class IntegrationContentQuotaError extends Error {
  constructor(readonly code: IntegrationContentQuotaErrorCode) {
    super(code)
    this.name = 'IntegrationContentQuotaError'
  }
}

export function parseIntegrationContentQuotaInput(value: unknown): IntegrationContentQuotaInput {
  const result = IntegrationContentQuotaInputSchema.safeParse(value)
  if (!result.success) throw new IntegrationContentQuotaError('INPUT_INVALID')
  return result.data
}

export type OwnerQueryPort = Readonly<{
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<{ rows: Row[]; rowCount: number | null }>
}>

type TenantRow = { id: string; status: string }
type DefinitionRow = { key: string; kind: string; unit: string | null }
type SubscriptionRow = { id: string; plan_id: string; plan_version: number; plan_key: string }
type BucketRow = {
  id: string
  subscription_id: string
  entitlement_key: string
  period_key: string
  limit_value: string
  used_value: string
  reserved_value: string
}

export async function provisionIntegrationContentQuotaWithPort(
  port: OwnerQueryPort,
  value: unknown,
): Promise<IntegrationContentQuotaResult> {
  const input = parseIntegrationContentQuotaInput(value)
  try {
    return await performProvision(port, input)
  } catch (error: unknown) {
    throw sanitizeError(error)
  }
}

export async function provisionIntegrationContentQuota(
  databaseUrl: string,
  value: unknown,
): Promise<IntegrationContentQuotaResult> {
  const input = parseIntegrationContentQuotaInput(value)
  if (!databaseUrl) throw new IntegrationContentQuotaError('DATABASE_DIRECT_URL_REQUIRED')

  const client = new Client({ connectionString: databaseUrl })
  let transactionStarted = false
  try {
    await client.connect()
    await client.query('BEGIN')
    transactionStarted = true
    await client.query('SET LOCAL ROLE aivoya_owner')
    const result = await provisionIntegrationContentQuotaWithPort(toOwnerQueryPort(client), input)
    await client.query('COMMIT')
    transactionStarted = false
    return result
  } catch (error: unknown) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => undefined)
    throw sanitizeError(error)
  } finally {
    await client.end().catch(() => undefined)
  }
}

async function performProvision(
  port: OwnerQueryPort,
  input: IntegrationContentQuotaInput,
): Promise<IntegrationContentQuotaResult> {
  const productParsePeriod = new Date(input.now).toISOString().slice(0, 7)
  await port.query(
    "SELECT set_config('app.tenant_id', $1, true), set_config('app.actor_id', $2, true), set_config('app.request_id', $3, true)",
    [input.tenantId, SYSTEM_ACTOR_ID, input.requestId],
  )

  const tenants = await port.query<TenantRow>(
    'SELECT id, status FROM public.tenants WHERE id = $1 AND slug = $2 FOR UPDATE',
    [input.tenantId, input.tenantSlug],
  )
  if (tenants.rows.length !== 1) throw new IntegrationContentQuotaError('TENANT_NOT_FOUND')
  const tenant = tenants.rows[0]!
  if (tenant.status !== 'ACTIVE') throw new IntegrationContentQuotaError('TENANT_NOT_ACTIVE')

  let changed = false
  for (const entitlement of ENTITLEMENTS) {
    const definitions = await port.query<DefinitionRow>(
      'SELECT key, kind, unit FROM public.entitlement_definitions WHERE key = $1 FOR UPDATE',
      [entitlement.key],
    )
    if (definitions.rows.length === 0) {
      await port.query(
        'INSERT INTO public.entitlement_definitions (key, kind, description, unit) VALUES ($1, $2::public."EntitlementKind", $3, $4)',
        [entitlement.key, 'QUOTA', entitlement.description, entitlement.unit],
      )
      changed = true
      continue
    }
    if (
      definitions.rows.length !== 1
      || definitions.rows[0]!.kind !== 'QUOTA'
      || definitions.rows[0]!.unit !== entitlement.unit
    ) {
      throw new IntegrationContentQuotaError('ENTITLEMENT_CONFLICT')
    }
  }

  const subscriptions = await port.query<SubscriptionRow>(
    `SELECT subscription.id, subscription.plan_id, subscription.plan_version, plan.key AS plan_key
     FROM public.tenant_subscriptions subscription
     JOIN public.plans plan
       ON plan.id = subscription.plan_id AND plan.version = subscription.plan_version
     WHERE subscription.tenant_id = $1 AND subscription.status = 'ACTIVE'
     ORDER BY subscription.id FOR UPDATE OF subscription`,
    [tenant.id],
  )
  if (subscriptions.rows.length !== 1) throw new IntegrationContentQuotaError('ACTIVE_SUBSCRIPTION_CONFLICT')
  const subscription = subscriptions.rows[0]!

  for (const bucket of [
    { entitlementKey: ENTITLEMENTS[0].key, periodKey: productParsePeriod },
    { entitlementKey: ENTITLEMENTS[1].key, periodKey: CONTENT_ASSET_PERIOD },
  ] as const) {
    const existing = await port.query<BucketRow>(
      `SELECT id, subscription_id, entitlement_key, period_key, limit_value::text,
              used_value::text, reserved_value::text
       FROM public.quota_buckets
       WHERE tenant_id = $1 AND entitlement_key = $2 AND period_key = $3
       FOR UPDATE`,
      [tenant.id, bucket.entitlementKey, bucket.periodKey],
    )
    if (existing.rows.length === 0) {
      await port.query<BucketRow>(
        `INSERT INTO public.quota_buckets
           (tenant_id, subscription_id, entitlement_key, period_key, limit_value, used_value, reserved_value, updated_at)
         VALUES ($1, $2, $3, $4, $5::bigint, 0, 0, $6::timestamptz)
         RETURNING id, subscription_id, entitlement_key, period_key, limit_value::text,
                   used_value::text, reserved_value::text`,
        [tenant.id, subscription.id, bucket.entitlementKey, bucket.periodKey, LIMIT, input.now],
      )
      changed = true
      continue
    }
    if (existing.rows.length !== 1 || !isExactBucket(existing.rows[0]!, subscription.id, bucket.entitlementKey, bucket.periodKey)) {
      throw new IntegrationContentQuotaError('QUOTA_BUCKET_CONFLICT')
    }
  }

  if (changed) {
    await port.query(
      `INSERT INTO public.audit_events
         (tenant_id, actor_id, request_id, action, resource_type, resource_id, outcome, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, 'SUCCESS', $7::jsonb)`,
      [
        tenant.id,
        SYSTEM_ACTOR_ID,
        input.requestId,
        'INTEGRATION_CONTENT_QUOTA_PROVISIONED',
        'tenant',
        tenant.id,
        JSON.stringify({
          planKey: subscription.plan_key,
          planVersion: subscription.plan_version,
          productParsePeriod,
          productParseLimit: LIMIT,
          contentAssetPeriod: CONTENT_ASSET_PERIOD,
          contentAssetLimit: LIMIT,
        }),
      ],
    )
  }

  return {
    status: changed ? 'PROVISIONED' : 'NOOP',
    planKey: subscription.plan_key,
    planVersion: subscription.plan_version,
    productParsePeriod,
    productParseLimit: LIMIT,
    contentAssetPeriod: CONTENT_ASSET_PERIOD,
    contentAssetLimit: LIMIT,
  }
}

function isExactBucket(
  bucket: BucketRow,
  subscriptionId: string,
  entitlementKey: string,
  periodKey: string,
): boolean {
  if (
    bucket.subscription_id !== subscriptionId
    || bucket.entitlement_key !== entitlementKey
    || bucket.period_key !== periodKey
    || bucket.limit_value !== LIMIT
  ) return false
  try {
    const limit = BigInt(bucket.limit_value)
    const used = BigInt(bucket.used_value)
    const reserved = BigInt(bucket.reserved_value)
    return used >= 0n && reserved >= 0n && used + reserved <= limit
  } catch {
    return false
  }
}

function toOwnerQueryPort(client: Client): OwnerQueryPort {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      values: readonly unknown[] = [],
    ): Promise<{ rows: Row[]; rowCount: number | null }> {
      const result = await client.query<Row>(sql, [...values])
      return { rows: result.rows, rowCount: result.rowCount }
    },
  }
}

function sanitizeError(error: unknown): IntegrationContentQuotaError {
  if (error instanceof IntegrationContentQuotaError) return error
  if (isDatabaseError(error)) return new IntegrationContentQuotaError('DATABASE_CONFLICT')
  return new IntegrationContentQuotaError('OPERATION_FAILED')
}

function isDatabaseError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
}
