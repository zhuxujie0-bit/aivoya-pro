import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  buyerDiscoveryScheduleDefinitionSchema,
  buyerDiscoveryScheduleRequestTemplateSchema,
} from '@aivoya/contracts'

import {
  discoveryScheduleOccurrenceIdentities,
  materializeDiscoverySchedulePayload,
  nextDiscoveryScheduleOccurrence,
} from './discovery-schedule-time.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const SCHEDULE_ID = '22222222-2222-4222-8222-222222222222'
const TEST_NOW = new Date('2026-08-12T00:00:00.000Z')

const requestTemplate = buyerDiscoveryScheduleRequestTemplateSchema.parse({
  schemaVersion: 'buyer-discovery/request-v1',
  tenantId: TENANT_ID,
  productProfile: { version: 'profile/1', fingerprint: 'a'.repeat(64) },
  searchStrategy: { version: 'buyer-search/1', fingerprint: 'b'.repeat(64) },
  providerRequests: [
    {
      providerId: 'importyeti',
      providerRequestId: 'iy-template-1',
      requestFingerprint: 'c'.repeat(64),
      sourceConfidence: 0.9,
      request: { product_description: 'industrial bearing' },
    },
    {
      providerId: 'outscraper',
      providerRequestId: 'os-template-1',
      requestFingerprint: 'd'.repeat(64),
      sourceConfidence: 0.8,
      request: { query: 'bearing distributors' },
    },
  ],
})

function definition(input: unknown) {
  return buyerDiscoveryScheduleDefinitionSchema.parse(input)
}

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(TEST_NOW)
})

afterAll(() => {
  vi.useRealTimers()
})

describe('nextDiscoveryScheduleOccurrence', () => {
  it('returns the next Shanghai daily local time as UTC', () => {
    const result = nextDiscoveryScheduleOccurrence(
      definition({ kind: 'DAILY', timeZone: 'Asia/Shanghai', localTime: '09:30' }),
      new Date('2026-08-12T00:00:00.000Z'),
    )

    expect(result?.toISOString()).toBe('2026-08-12T01:30:00.000Z')
  })

  it('calculates daily and weekly schedules in canonical UTC', () => {
    expect(nextDiscoveryScheduleOccurrence(
      definition({ kind: 'DAILY', timeZone: 'UTC', localTime: '09:30' }),
      new Date('2026-08-12T09:00:00.000Z'),
    )?.toISOString()).toBe('2026-08-12T09:30:00.000Z')
    expect(nextDiscoveryScheduleOccurrence(
      definition({ kind: 'WEEKLY', timeZone: 'Etc/UTC', localTime: '09:30', isoWeekdays: [5] }),
      new Date('2026-08-12T09:00:00.000Z'),
    )?.toISOString()).toBe('2026-08-14T09:30:00.000Z')
  })

  it('uses the next configured New York weekday in a normal week', () => {
    const result = nextDiscoveryScheduleOccurrence(
      definition({ kind: 'WEEKLY', timeZone: 'America/New_York', localTime: '08:15', isoWeekdays: [1, 3, 5] }),
      new Date('2026-08-11T13:00:00.000Z'),
    )

    expect(result?.toISOString()).toBe('2026-08-12T12:15:00.000Z')
  })

  it('uses cron-parser’s next valid local occurrence across the New York spring-forward gap', () => {
    const result = nextDiscoveryScheduleOccurrence(
      definition({ kind: 'DAILY', timeZone: 'America/New_York', localTime: '02:30' }),
      new Date('2026-03-08T06:00:00.000Z'),
    )

    expect(result?.toISOString()).toBe('2026-03-08T07:30:00.000Z')
  })

  it('uses the deterministic first New York fall-back local occurrence', () => {
    const result = nextDiscoveryScheduleOccurrence(
      definition({ kind: 'DAILY', timeZone: 'America/New_York', localTime: '01:30' }),
      new Date('2026-11-01T04:00:00.000Z'),
    )

    expect(result?.toISOString()).toBe('2026-11-01T05:30:00.000Z')
  })

  it('skips the second New York fall-back occurrence after the first one has passed', () => {
    const result = nextDiscoveryScheduleOccurrence(
      definition({ kind: 'DAILY', timeZone: 'America/New_York', localTime: '01:30' }),
      new Date('2026-11-01T06:00:00.000Z'),
    )

    expect(result?.toISOString()).toBe('2026-11-02T06:30:00.000Z')
  })

  it('returns a future one-time instant and null when it is no longer future', () => {
    const once = definition({ kind: 'ONCE', runAt: '2026-08-20T01:00:00.000Z' })

    expect(nextDiscoveryScheduleOccurrence(once, new Date('2026-08-12T00:00:00.000Z'))?.toISOString())
      .toBe('2026-08-20T01:00:00.000Z')
    expect(nextDiscoveryScheduleOccurrence(once, new Date('2026-08-20T01:00:00.000Z'))).toBeNull()
  })
})

describe('materializeDiscoverySchedulePayload', () => {
  it('uses the exact occurrence timestamp for the request and every provider request', () => {
    const payload = materializeDiscoverySchedulePayload(requestTemplate, new Date('2026-08-12T01:30:00.123Z'))

    expect(payload.requestedAt).toBe('2026-08-12T01:30:00.123Z')
    expect(payload.providerRequests.map((providerRequest) => providerRequest.requestedAt))
      .toEqual(['2026-08-12T01:30:00.123Z', '2026-08-12T01:30:00.123Z'])
  })
})

describe('discoveryScheduleOccurrenceIdentities', () => {
  it('rejects an invalid scheduled date before hashing identities', () => {
    expect(() => discoveryScheduleOccurrenceIdentities({
      tenantId: TENANT_ID,
      scheduleId: SCHEDULE_ID,
      revision: 0,
      scheduledFor: new Date('invalid'),
    })).toThrow('scheduledFor must be a valid Date')
  })

  it('derives stable, distinct RFC-4122 UUIDs for one schedule occurrence', () => {
    const input = {
      tenantId: TENANT_ID,
      scheduleId: SCHEDULE_ID,
      revision: 3,
      scheduledFor: new Date('2026-08-12T01:30:00.000Z'),
    }

    const first = discoveryScheduleOccurrenceIdentities(input)
    const second = discoveryScheduleOccurrenceIdentities(input)

    expect(first).toEqual(second)
    expect(first.occurrenceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
    expect(first.discoveryRequestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
    expect(first.jobId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
    expect(new Set(Object.values(first)).size).toBe(3)
  })

  it('changes every identity when the revision or scheduled instant changes', () => {
    const base = {
      tenantId: TENANT_ID,
      scheduleId: SCHEDULE_ID,
      revision: 3,
      scheduledFor: new Date('2026-08-12T01:30:00.000Z'),
    }

    const identities = discoveryScheduleOccurrenceIdentities(base)
    const revised = discoveryScheduleOccurrenceIdentities({ ...base, revision: 4 })
    const rescheduled = discoveryScheduleOccurrenceIdentities({
      ...base,
      scheduledFor: new Date('2026-08-13T01:30:00.000Z'),
    })

    expect(revised.occurrenceId).not.toBe(identities.occurrenceId)
    expect(revised.discoveryRequestId).not.toBe(identities.discoveryRequestId)
    expect(revised.jobId).not.toBe(identities.jobId)
    expect(rescheduled.occurrenceId).not.toBe(identities.occurrenceId)
    expect(rescheduled.discoveryRequestId).not.toBe(identities.discoveryRequestId)
    expect(rescheduled.jobId).not.toBe(identities.jobId)
  })
})
