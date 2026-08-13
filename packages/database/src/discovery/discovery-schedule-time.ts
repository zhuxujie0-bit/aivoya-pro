import { createHash } from 'node:crypto'

import cronParser from 'cron-parser'

import {
  buyerDiscoveryRequestPayloadSchema,
  type BuyerDiscoveryRequestPayload,
  type BuyerDiscoveryScheduleDefinition,
  type BuyerDiscoveryScheduleRequestTemplate,
} from '@aivoya/contracts'

export type DiscoveryScheduleOccurrenceIdentityInput = Readonly<{
  tenantId: string
  scheduleId: string
  revision: number
  scheduledFor: Date
}>

const { parseExpression } = cronParser

export function nextDiscoveryScheduleOccurrence(
  definition: BuyerDiscoveryScheduleDefinition,
  after: Date,
): Date | null {
  assertValidDate(after, 'after')

  if (definition.kind === 'ONCE') {
    const runAt = new Date(definition.runAt)
    assertValidDate(runAt, 'definition.runAt')
    return runAt.getTime() > after.getTime() ? runAt : null
  }

  const [hour, minute] = localTimeParts(definition.localTime)
  const expression = definition.kind === 'DAILY'
    ? `${minute} ${hour} * * *`
    : `${minute} ${hour} * * ${definition.isoWeekdays.map(toCronWeekday).join(',')}`

  const candidate = parseExpression(expression, {
    currentDate: after,
    tz: definition.timeZone,
  }).next().toDate()

  // cron-parser can return the second copy of an overlapping wall-clock minute
  // when `after` falls between the two copies. A schedule owns only the first
  // occurrence of a local slot, so move to the next cron slot in that case.
  if (hasEarlierMatchingWallMinute(candidate, definition.timeZone)) {
    return parseExpression(expression, {
      currentDate: candidate,
      tz: definition.timeZone,
    }).next().toDate()
  }
  return candidate
}

export function materializeDiscoverySchedulePayload(
  template: BuyerDiscoveryScheduleRequestTemplate,
  scheduledFor: Date,
): BuyerDiscoveryRequestPayload {
  assertValidDate(scheduledFor, 'scheduledFor')
  const requestedAt = scheduledFor.toISOString()
  return buyerDiscoveryRequestPayloadSchema.parse({
    ...template,
    requestedAt,
    providerRequests: template.providerRequests.map((providerRequest) => ({
      ...providerRequest,
      requestedAt,
    })),
  })
}

export function discoveryScheduleOccurrenceIdentities(
  input: DiscoveryScheduleOccurrenceIdentityInput,
): { occurrenceId: string; discoveryRequestId: string; jobId: string } {
  assertValidDate(input.scheduledFor, 'scheduledFor')
  if (!Number.isSafeInteger(input.revision) || input.revision < 0) {
    throw new RangeError('revision must be a non-negative safe integer')
  }

  return {
    occurrenceId: deterministicUuid('occurrence', input),
    discoveryRequestId: deterministicUuid('discovery-request', input),
    jobId: deterministicUuid('background-job', input),
  }
}

function localTimeParts(localTime: string): readonly [number, number] {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(localTime)
  if (!match) throw new RangeError('localTime must be an exact HH:mm value')
  return [Number(match[1]), Number(match[2])]
}

function toCronWeekday(isoWeekday: number): number {
  return isoWeekday % 7
}

function hasEarlierMatchingWallMinute(candidate: Date, timeZone: string): boolean {
  const formatter = new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const candidateMinute = formatter.format(candidate)
  for (let minutes = 1; minutes <= 180; minutes += 1) {
    if (formatter.format(new Date(candidate.getTime() - minutes * 60_000)) === candidateMinute) {
      return true
    }
  }
  return false
}

function deterministicUuid(kind: string, input: DiscoveryScheduleOccurrenceIdentityInput): string {
  const digest = createHash('sha256').update([
    'aivoya/buyer-discovery-schedule-occurrence/v1',
    kind,
    input.tenantId,
    input.scheduleId,
    String(input.revision),
    input.scheduledFor.toISOString(),
  ].join('\u0000'), 'utf8').digest()
  const uuid = Buffer.from(digest.subarray(0, 16))
  uuid[6] = (uuid[6]! & 0x0f) | 0x50
  uuid[8] = (uuid[8]! & 0x3f) | 0x80
  const value = uuid.toString('hex')
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`
}

function assertValidDate(value: Date, label: string): void {
  if (Number.isNaN(value.getTime())) throw new RangeError(`${label} must be a valid Date`)
}
