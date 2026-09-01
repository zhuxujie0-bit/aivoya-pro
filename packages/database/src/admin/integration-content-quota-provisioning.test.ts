import { describe, expect, it } from 'vitest'
import {
  IntegrationContentQuotaError,
  parseIntegrationContentQuotaInput,
  provisionIntegrationContentQuotaWithPort,
  type OwnerQueryPort,
} from './integration-content-quota-provisioning.js'

const validInput = {
  tenantSlug: 'integration-tenant-01',
  requestId: '11111111-1111-4111-8111-111111111111',
  productParseLimit: 1000,
  contentAssetLimit: 1000,
  now: '2026-09-02T08:45:00+08:00',
} as const

describe('integration content quota input', () => {
  it('accepts the fixed quota contract and preserves the offset-aware instant', () => {
    expect(parseIntegrationContentQuotaInput(validInput)).toEqual(validInput)
  })

  it.each([
    '',
    'Uppercase',
    '-leading',
    'trailing-',
    'path/tenant',
    'a'.repeat(64),
  ])('rejects an invalid tenant slug: %j', (tenantSlug) => {
    expectInputInvalid({ ...validInput, tenantSlug })
  })

  it.each([
    { requestId: 'not-a-uuid' },
    { productParseLimit: 999 },
    { contentAssetLimit: 1001 },
    { now: '2026-09-02T00:45:00' },
    { now: 'not-a-date' },
    { extra: true },
  ])('rejects contract drift without exposing the rejected value: %j', (change) => {
    expectInputInvalid({ ...validInput, ...change })
  })

  it.each(['tenantSlug', 'requestId', 'productParseLimit', 'contentAssetLimit', 'now'] as const)(
    'rejects a missing %s field',
    (field) => {
      const input: Record<string, unknown> = { ...validInput }
      delete input[field]
      expectInputInvalid(input)
    },
  )
})

function expectInputInvalid(input: unknown): void {
  try {
    parseIntegrationContentQuotaInput(input)
    throw new Error('expected input failure')
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(IntegrationContentQuotaError)
    expect(error).toMatchObject({ code: 'INPUT_INVALID' })
    expect(String(error)).toBe('IntegrationContentQuotaError: INPUT_INVALID')
  }
}

describe('integration content quota owner operation', () => {
  it('resolves an exact active tenant before performing any tenant-scoped work', async () => {
    const missing = new FakeOwnerQueryPort({ tenants: [] })
    await expect(provisionIntegrationContentQuotaWithPort(missing, validInput)).rejects.toMatchObject({ code: 'TENANT_NOT_FOUND' })
    expect(missing.calls).toHaveLength(1)
    expect(missing.calls[0]!.values).toEqual([validInput.tenantSlug])

    const inactive = new FakeOwnerQueryPort({ tenants: [{ id: TENANT_ID, status: 'SUSPENDED' }] })
    await expect(provisionIntegrationContentQuotaWithPort(inactive, validInput)).rejects.toMatchObject({ code: 'TENANT_NOT_ACTIVE' })
    expect(inactive.calls).toHaveLength(1)
  })

  it('creates missing quota definitions and rejects kind or unit drift', async () => {
    const port = new FakeOwnerQueryPort()
    await provisionIntegrationContentQuotaWithPort(port, validInput)
    expect([...port.definitions.entries()]).toEqual([
      ['product.parse', { kind: 'QUOTA', unit: 'file' }],
      ['phase0.test.jobs', { kind: 'QUOTA', unit: 'job' }],
    ])

    for (const definition of [
      { kind: 'FEATURE', unit: 'file' },
      { kind: 'QUOTA', unit: 'request' },
    ]) {
      const drifted = new FakeOwnerQueryPort({
        definitions: new Map([
          ['product.parse', definition],
          ['phase0.test.jobs', { kind: 'QUOTA', unit: 'job' }],
        ]),
      })
      await expect(provisionIntegrationContentQuotaWithPort(drifted, validInput)).rejects.toMatchObject({ code: 'ENTITLEMENT_CONFLICT' })
      expect(drifted.plan).toBeNull()
    }
  })

  it('builds the fixed unpublished plan with exactly two quota grants before publishing it', async () => {
    const port = new FakeOwnerQueryPort()
    const result = await provisionIntegrationContentQuotaWithPort(port, validInput)

    expect(result).toMatchObject({ status: 'PROVISIONED', planKey: 'integration-content-test', planVersion: 1 })
    expect(port.plan).toEqual({ id: PLAN_ID, key: 'integration-content-test', version: 1, name: 'Integration Content Test', published_at: validInput.now })
    expect(port.planEntitlements).toEqual([
      { entitlement_key: 'product.parse', enabled: true, limit_value: '1000' },
      { entitlement_key: 'phase0.test.jobs', enabled: true, limit_value: '1000' },
    ])
    expect(port.writes.indexOf('plan:insert')).toBeLessThan(port.writes.indexOf('plan-entitlement:insert:product.parse'))
    expect(port.writes.indexOf('plan-entitlement:insert:phase0.test.jobs')).toBeLessThan(port.writes.indexOf('plan:publish'))
  })

  it('accepts only an exactly matching published plan', async () => {
    const exact = readyPort()
    await expect(provisionIntegrationContentQuotaWithPort(exact, validInput)).resolves.toMatchObject({ status: 'NOOP' })

    const invalidSets = [
      [{ entitlement_key: 'product.parse', enabled: true, limit_value: '1000' }],
      [
        { entitlement_key: 'product.parse', enabled: true, limit_value: '1000' },
        { entitlement_key: 'phase0.test.jobs', enabled: false, limit_value: '1000' },
      ],
      [
        { entitlement_key: 'product.parse', enabled: true, limit_value: '999' },
        { entitlement_key: 'phase0.test.jobs', enabled: true, limit_value: '1000' },
      ],
      [
        { entitlement_key: 'product.parse', enabled: true, limit_value: '1000' },
        { entitlement_key: 'phase0.test.jobs', enabled: true, limit_value: '1000' },
        { entitlement_key: 'unexpected', enabled: true, limit_value: '1000' },
      ],
    ]
    for (const planEntitlements of invalidSets) {
      const drifted = readyPort({ planEntitlements })
      await expect(provisionIntegrationContentQuotaWithPort(drifted, validInput)).rejects.toMatchObject({ code: 'PLAN_CONFLICT' })
    }
  })

  it('creates the fixed subscription, replays it, and rejects another active plan', async () => {
    const absent = readyPort({ subscriptions: [], buckets: [] })
    await expect(provisionIntegrationContentQuotaWithPort(absent, validInput)).resolves.toMatchObject({ status: 'PROVISIONED' })
    expect(absent.subscriptions).toEqual([{ id: SUBSCRIPTION_ID, plan_id: PLAN_ID, plan_version: 1 }])
    expect(absent.calls.find((call) => call.sql.includes('FROM public.tenant_subscriptions'))?.values).toEqual([TENANT_ID])

    const exact = readyPort()
    await expect(provisionIntegrationContentQuotaWithPort(exact, validInput)).resolves.toMatchObject({ status: 'NOOP' })

    const conflicting = readyPort({ subscriptions: [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', plan_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', plan_version: 7 }] })
    await expect(provisionIntegrationContentQuotaWithPort(conflicting, validInput)).rejects.toMatchObject({ code: 'ACTIVE_SUBSCRIPTION_CONFLICT' })
  })

  it('creates the product UTC-month and content development buckets', async () => {
    const port = readyPort({ buckets: [] })
    const result = await provisionIntegrationContentQuotaWithPort(port, validInput)

    expect(result).toEqual({
      status: 'PROVISIONED',
      planKey: 'integration-content-test',
      planVersion: 1,
      productParsePeriod: '2026-09',
      productParseLimit: '1000',
      contentAssetPeriod: 'development',
      contentAssetLimit: '1000',
    })
    expect(port.buckets.map(({ entitlement_key, period_key, limit_value }) => ({ entitlement_key, period_key, limit_value }))).toEqual([
      { entitlement_key: 'product.parse', period_key: '2026-09', limit_value: '1000' },
      { entitlement_key: 'phase0.test.jobs', period_key: 'development', limit_value: '1000' },
    ])
  })

  it('derives the product parse period from the UTC instant across a month boundary', async () => {
    const input = { ...validInput, now: '2026-09-01T00:30:00+08:00' }
    const port = readyPort({
      buckets: [{ ...productBucket(), period_key: '2026-08' }, contentBucket()],
    })

    await expect(provisionIntegrationContentQuotaWithPort(port, input)).resolves.toMatchObject({
      status: 'NOOP',
      productParsePeriod: '2026-08',
    })
  })

  it.each([
    { subscription_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' },
    { limit_value: '999' },
    { used_value: '900', reserved_value: '101' },
  ])('fails closed for bucket drift: %j', async (change) => {
    const port = readyPort({
      buckets: [
        { ...productBucket(), ...change },
        contentBucket(),
      ],
    })
    await expect(provisionIntegrationContentQuotaWithPort(port, validInput)).rejects.toMatchObject({ code: 'QUOTA_BUCKET_CONFLICT' })
  })

  it('fails closed when a bucket lookup is ambiguous', async () => {
    const port = readyPort({ buckets: [productBucket(), { ...productBucket(), id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' }, contentBucket()] })
    await expect(provisionIntegrationContentQuotaWithPort(port, validInput)).rejects.toMatchObject({ code: 'QUOTA_BUCKET_CONFLICT' })
  })

  it('returns NOOP on a second identical invocation without creating rows or another audit', async () => {
    const port = new FakeOwnerQueryPort()
    await expect(provisionIntegrationContentQuotaWithPort(port, validInput)).resolves.toMatchObject({ status: 'PROVISIONED' })
    const writesAfterFirst = [...port.writes]
    await expect(provisionIntegrationContentQuotaWithPort(port, validInput)).resolves.toMatchObject({ status: 'NOOP' })
    expect(port.writes).toEqual(writesAfterFirst)
    expect(port.audits).toHaveLength(1)
    expect(port.audits[0]).toMatchObject({
      actor_id: '00000000-0000-4000-8000-000000000000',
      action: 'INTEGRATION_CONTENT_QUOTA_PROVISIONED',
      resource_type: 'tenant',
      resource_id: TENANT_ID,
    })
  })

  it('translates unknown query failures without exposing database or query detail', async () => {
    const secret = 'postgresql://operator:credential@db.example.invalid/aivoya SELECT raw_secret'
    const port: OwnerQueryPort = { query: async () => { throw new Error(secret) } }
    try {
      await provisionIntegrationContentQuotaWithPort(port, validInput)
      throw new Error('expected operation failure')
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(IntegrationContentQuotaError)
      expect(error).toMatchObject({ code: 'OPERATION_FAILED' })
      expect(String(error)).not.toContain(secret)
      expect(JSON.stringify(error)).not.toContain('credential')
    }
  })
})

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PLAN_ID = '22222222-2222-4222-8222-222222222222'
const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333'

type DefinitionRow = { kind: string; unit: string }
type PlanRow = { id: string; key: string; version: number; name: string; published_at: string | null }
type PlanEntitlementRow = { entitlement_key: string; enabled: boolean; limit_value: string | null }
type SubscriptionRow = { id: string; plan_id: string; plan_version: number }
type BucketRow = {
  id: string
  subscription_id: string
  entitlement_key: string
  period_key: string
  limit_value: string
  used_value: string
  reserved_value: string
}

type FakeState = {
  tenants?: Array<{ id: string; status: string }>
  definitions?: Map<string, DefinitionRow>
  plan?: PlanRow | null
  planEntitlements?: PlanEntitlementRow[]
  subscriptions?: SubscriptionRow[]
  buckets?: BucketRow[]
}

class FakeOwnerQueryPort implements OwnerQueryPort {
  readonly calls: Array<{ sql: string; values: readonly unknown[] }> = []
  readonly writes: string[] = []
  readonly audits: Array<Record<string, unknown>> = []
  readonly tenants: Array<{ id: string; status: string }>
  readonly definitions: Map<string, DefinitionRow>
  plan: PlanRow | null
  readonly planEntitlements: PlanEntitlementRow[]
  readonly subscriptions: SubscriptionRow[]
  readonly buckets: BucketRow[]

  constructor(state: FakeState = {}) {
    this.tenants = state.tenants ?? [{ id: TENANT_ID, status: 'ACTIVE' }]
    this.definitions = state.definitions ?? new Map()
    this.plan = state.plan === undefined ? null : state.plan
    this.planEntitlements = state.planEntitlements ?? []
    this.subscriptions = state.subscriptions ?? []
    this.buckets = state.buckets ?? []
  }

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values: readonly unknown[] = [],
  ): Promise<{ rows: Row[]; rowCount: number | null }> {
    this.calls.push({ sql, values })
    const normalized = sql.replace(/\s+/g, ' ').trim()
    if (normalized.includes('FROM public.tenants')) return result(this.tenants)
    if (normalized.includes("set_config('app.tenant_id'")) return result([{ configured: true }])
    if (normalized.startsWith('SELECT key, kind, unit FROM public.entitlement_definitions')) {
      const key = String(values[0])
      const definition = this.definitions.get(key)
      return result(definition ? [{ key, ...definition }] : [])
    }
    if (normalized.startsWith('INSERT INTO public.entitlement_definitions')) {
      const key = String(values[0])
      this.definitions.set(key, { kind: String(values[1]), unit: String(values[3]) })
      this.writes.push(`definition:insert:${key}`)
      return result([])
    }
    if (normalized.includes('FROM public.plans') && normalized.startsWith('SELECT')) return result(this.plan ? [this.plan] : [])
    if (normalized.startsWith('INSERT INTO public.plans')) {
      this.plan = { id: PLAN_ID, key: String(values[0]), version: Number(values[1]), name: String(values[2]), published_at: null }
      this.writes.push('plan:insert')
      return result([this.plan])
    }
    if (normalized.startsWith('SELECT entitlement_key, enabled, limit_value::text FROM public.plan_entitlements')) return result(this.planEntitlements)
    if (normalized.startsWith('INSERT INTO public.plan_entitlements')) {
      const row = { entitlement_key: String(values[2]), enabled: true, limit_value: String(values[3]) }
      this.planEntitlements.push(row)
      this.writes.push(`plan-entitlement:insert:${row.entitlement_key}`)
      return result([])
    }
    if (normalized.startsWith('UPDATE public.plans SET published_at')) {
      if (!this.plan) throw new Error('plan missing')
      this.plan.published_at = String(values[0])
      this.writes.push('plan:publish')
      return result([this.plan])
    }
    if (normalized.includes('FROM public.tenant_subscriptions')) return result(this.subscriptions)
    if (normalized.startsWith('INSERT INTO public.tenant_subscriptions')) {
      const row = { id: SUBSCRIPTION_ID, plan_id: String(values[1]), plan_version: Number(values[2]) }
      this.subscriptions.push(row)
      this.writes.push('subscription:insert')
      return result([row])
    }
    if (normalized.includes('FROM public.quota_buckets')) {
      return result(this.buckets.filter((bucket) => bucket.entitlement_key === values[1] && bucket.period_key === values[2]))
    }
    if (normalized.startsWith('INSERT INTO public.quota_buckets')) {
      const row: BucketRow = {
        id: this.buckets.length === 0 ? '44444444-4444-4444-8444-444444444444' : '55555555-5555-4555-8555-555555555555',
        subscription_id: String(values[1]), entitlement_key: String(values[2]), period_key: String(values[3]),
        limit_value: String(values[4]), used_value: '0', reserved_value: '0',
      }
      this.buckets.push(row)
      this.writes.push(`bucket:insert:${row.entitlement_key}:${row.period_key}`)
      return result([row])
    }
    if (normalized.startsWith('INSERT INTO public.audit_events')) {
      this.audits.push({
        tenant_id: values[0], actor_id: values[1], request_id: values[2], action: values[3],
        resource_type: values[4], resource_id: values[5], metadata: JSON.parse(String(values[6])),
      })
      this.writes.push('audit:insert')
      return result([])
    }
    throw new Error(`unexpected query: ${normalized}`)
  }
}

function result<Row extends Record<string, unknown>>(rows: Row[]): { rows: Row[]; rowCount: number } {
  return { rows, rowCount: rows.length }
}

function readyPort(overrides: FakeState = {}): FakeOwnerQueryPort {
  return new FakeOwnerQueryPort({
    definitions: new Map([
      ['product.parse', { kind: 'QUOTA', unit: 'file' }],
      ['phase0.test.jobs', { kind: 'QUOTA', unit: 'job' }],
    ]),
    plan: { id: PLAN_ID, key: 'integration-content-test', version: 1, name: 'Integration Content Test', published_at: validInput.now },
    planEntitlements: [
      { entitlement_key: 'product.parse', enabled: true, limit_value: '1000' },
      { entitlement_key: 'phase0.test.jobs', enabled: true, limit_value: '1000' },
    ],
    subscriptions: [{ id: SUBSCRIPTION_ID, plan_id: PLAN_ID, plan_version: 1 }],
    buckets: [productBucket(), contentBucket()],
    ...overrides,
  })
}

function productBucket(): BucketRow {
  return {
    id: '44444444-4444-4444-8444-444444444444', subscription_id: SUBSCRIPTION_ID,
    entitlement_key: 'product.parse', period_key: '2026-09', limit_value: '1000', used_value: '0', reserved_value: '0',
  }
}

function contentBucket(): BucketRow {
  return {
    id: '55555555-5555-4555-8555-555555555555', subscription_id: SUBSCRIPTION_ID,
    entitlement_key: 'phase0.test.jobs', period_key: 'development', limit_value: '1000', used_value: '0', reserved_value: '0',
  }
}
