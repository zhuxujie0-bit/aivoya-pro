import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  buyerDiscoveryScheduleCreateSchema,
  buyerDiscoveryScheduleDefinitionSchema,
} from './index.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '22222222-2222-4222-8222-222222222222'
const SCHEDULE_ID = '33333333-3333-4333-8333-333333333333'
const ACTOR_ID = '44444444-4444-4444-8444-444444444444'
const TEST_NOW = new Date('2026-08-12T00:00:00.000Z')

const daily = { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30' } as const
const weekly = { kind: 'WEEKLY', timeZone: 'America/New_York', localTime: '08:15', isoWeekdays: [1, 3, 5] } as const
const once = { kind: 'ONCE', runAt: '2026-08-20T01:00:00.000Z' } as const

const requestTemplate = {
  schemaVersion: 'buyer-discovery/request-v1',
  tenantId: TENANT_ID,
  productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
  searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
  providerRequests: [{
    providerId: 'importyeti',
    providerRequestId: 'iy-template-1',
    requestFingerprint: 'c'.repeat(64),
    sourceConfidence: 0.9,
    request: { product_description: 'industrial bearing', supplier_country: 'China' },
  }],
} as const

function createInput(overrides: Record<string, unknown> = {}) {
  return {
    id: SCHEDULE_ID,
    tenantId: TENANT_ID,
    createdById: ACTOR_ID,
    definition: daily,
    requestTemplate,
    maxAttempts: 5,
    ...overrides,
  }
}

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(TEST_NOW)
})

afterAll(() => {
  vi.useRealTimers()
})

describe('buyer discovery schedule contracts', () => {
  it.each([daily, weekly, once])('accepts the strict %s schedule definition', (definition) => {
    expect(buyerDiscoveryScheduleDefinitionSchema.parse(definition)).toEqual(definition)
  })

  it('keeps canonical weekly weekdays sorted and unique', () => {
    expect(buyerDiscoveryScheduleDefinitionSchema.parse(weekly)).toEqual({
      kind: 'WEEKLY',
      timeZone: 'America/New_York',
      localTime: '08:15',
      isoWeekdays: [1, 3, 5],
    })
  })

  it.each([
    ['asia/shanghai', 'Asia/Shanghai'],
    ['US/Eastern', 'America/New_York'],
    ['UTC', 'UTC'],
    ['Etc/UTC', 'UTC'],
    ['Etc/GMT', 'UTC'],
  ])('canonicalizes the accepted IANA zone %s', (input, expected) => {
    expect(buyerDiscoveryScheduleDefinitionSchema.parse({
      kind: 'DAILY', timeZone: input, localTime: '09:30',
    })).toEqual({ kind: 'DAILY', timeZone: expected, localTime: '09:30' })
  })

  it.each(['DAILY', 'WEEKLY'] as const)('accepts a UTC %s schedule', (kind) => {
    const parsed = buyerDiscoveryScheduleDefinitionSchema.parse(kind === 'DAILY'
      ? { kind, timeZone: 'UTC', localTime: '09:30' }
      : { kind, timeZone: 'Etc/UTC', localTime: '09:30', isoWeekdays: [1, 5] })

    expect(parsed.timeZone).toBe('UTC')
  })

  it.each(['+08:00', 'CST', 'cst'])('rejects the non-IANA time-zone identifier %s', (timeZone) => {
    expect(() => buyerDiscoveryScheduleDefinitionSchema.parse({
      kind: 'DAILY', timeZone, localTime: '09:30',
    })).toThrow()
  })

  it('rejects one-time instants with sub-millisecond precision', () => {
    expect(() => buyerDiscoveryScheduleDefinitionSchema.parse({
      kind: 'ONCE', runAt: '2036-08-20T01:00:00.0001Z',
    })).toThrow()
  })

  it.each([
    { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30', cron: '* * * * *' },
    { kind: 'DAILY', timeZone: 'Not/AZone', localTime: '09:30' },
    { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '9:30' },
    { kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '24:00' },
    { kind: 'WEEKLY', timeZone: 'America/New_York', localTime: '08:15', isoWeekdays: [1, 1] },
    { kind: 'WEEKLY', timeZone: 'America/New_York', localTime: '08:15', isoWeekdays: [3, 1] },
    { kind: 'WEEKLY', timeZone: 'America/New_York', localTime: '08:15', isoWeekdays: [0] },
    { kind: 'ONCE', runAt: '2000-01-01T00:00:00.000Z' },
    { kind: 'ONCE', runAt: '2026-08-20 01:00:00' },
  ])('rejects malformed schedule definition: %j', (definition) => {
    expect(() => buyerDiscoveryScheduleDefinitionSchema.parse(definition)).toThrow()
  })

  it('accepts a tenant-bound, credential-free schedule template', () => {
    expect(buyerDiscoveryScheduleCreateSchema.parse(createInput())).toEqual(createInput())
  })

  it.each([
    ['unknown create field', createInput({ unexpected: true })],
    ['tenant mismatch', createInput({ requestTemplate: { ...requestTemplate, tenantId: OTHER_TENANT_ID } })],
    ['max attempts below bound', createInput({ maxAttempts: 0 })],
    ['max attempts above bound', createInput({ maxAttempts: 21 })],
    ['too few providers', createInput({ requestTemplate: { ...requestTemplate, providerRequests: [] } })],
    ['too many providers', createInput({ requestTemplate: {
      ...requestTemplate,
      providerRequests: Array.from({ length: 21 }, (_, index) => ({
        ...requestTemplate.providerRequests[0],
        providerRequestId: `provider-${index}`,
      })),
    } })],
    ['credential-shaped nested key', createInput({ requestTemplate: {
      ...requestTemplate,
      providerRequests: [{ ...requestTemplate.providerRequests[0], request: { query: 'bearings', headers: { Authorization: 'Bearer secret' } } }],
    } })],
  ])('rejects %s', (_name, input) => {
    expect(() => buyerDiscoveryScheduleCreateSchema.parse(input)).toThrow()
  })
})
