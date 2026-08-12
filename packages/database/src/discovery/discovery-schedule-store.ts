import {
  buyerDiscoveryScheduleDefinitionSchema,
  buyerDiscoveryScheduleRequestTemplateSchema,
  type BuyerDiscoveryScheduleCreate,
  type BuyerDiscoveryScheduleDefinition,
  type BuyerDiscoveryScheduleRequestTemplate,
} from '@aivoya/contracts'
import { z } from 'zod'

import { Prisma, type BuyerDiscoverySchedule } from '../generated/prisma/client.js'
import { canonicalValueHash } from '../idempotency/canonical-request.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'
import {
  discoveryScheduleOccurrenceIdentities,
  nextDiscoveryScheduleOccurrence,
} from './discovery-schedule-time.js'

export type DiscoveryScheduleStatus = 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'COMPLETED'
export type DiscoveryScheduleKind = 'ONCE' | 'DAILY' | 'WEEKLY'
export type DiscoveryScheduleOccurrenceOutcome = 'ADMITTED' | 'SKIPPED_CAPACITY' | 'SKIPPED_RATE_LIMIT'

export type DiscoveryScheduleStoreErrorCode =
  | 'DISCOVERY_SCHEDULE_INVALID_INPUT'
  | 'DISCOVERY_SCHEDULE_SCOPE_MISMATCH'
  | 'DISCOVERY_SCHEDULE_PAST_ONCE'
  | 'DISCOVERY_SCHEDULE_CONFLICT'
  | 'DISCOVERY_SCHEDULE_NOT_FOUND'
  | 'DISCOVERY_SCHEDULE_NOT_RESUMABLE'
  | 'DISCOVERY_SCHEDULE_LEASE_LOST'
  | 'DISCOVERY_SCHEDULE_UNSUPPORTED_POLICY_FAILURE'
  | 'DISCOVERY_SCHEDULE_UNAVAILABLE'
  | 'REQUESTER_INACTIVE'

export class DiscoveryScheduleStoreError extends Error {
  constructor(readonly code: DiscoveryScheduleStoreErrorCode) {
    super(code)
    this.name = 'DiscoveryScheduleStoreError'
  }
}

export type DiscoveryScheduleRecord = Readonly<{
  id: string
  tenantId: string
  createdById: string
  status: DiscoveryScheduleStatus
  scheduleKind: DiscoveryScheduleKind
  definition: BuyerDiscoveryScheduleDefinition
  definitionFingerprint: string
  requestTemplate: BuyerDiscoveryScheduleRequestTemplate
  requestTemplateFingerprint: string
  maxAttempts: number
  nextOccurrenceAt: Date | null
  lastOccurrenceAt: Date | null
  revision: number
  pauseCode: string | null
  leaseOwner: string | null
  leaseToken: string | null
  leaseUntil: Date | null
  createdAt: Date
  updatedAt: Date
}>

export type DiscoveryScheduleClaim = Readonly<{
  scheduleId: string
  tenantId: string
  createdById: string
  revision: number
  scheduledFor: Date
  leaseOwner: string
  leaseToken: string
  leaseUntil: Date
  scheduleKind: DiscoveryScheduleKind
  definition: BuyerDiscoveryScheduleDefinition
  definitionFingerprint: string
  requestTemplate: BuyerDiscoveryScheduleRequestTemplate
  requestTemplateFingerprint: string
  maxAttempts: number
}>

export type DiscoveryScheduleOccurrenceIdentities = Readonly<{
  occurrenceId: string
  discoveryRequestId: string
  jobId: string
}>

export type DiscoverySchedulePolicyFailureCode =
  | 'DISCOVERY_QUOTA_EXCEEDED'
  | 'DISCOVERY_RATE_LIMITED'
  | 'DISCOVERY_FEATURE_DISABLED'
  | 'DISCOVERY_QUOTA_NOT_CONFIGURED'
  | 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED'
  | 'REQUESTER_INACTIVE'

type ScheduleIdentity = Readonly<{ tenantId: string; scheduleId: string }>

const timeIndependentOnceDefinitionSchema = z.object({
  kind: z.literal('ONCE'),
  runAt: z.string().datetime({ offset: true }).regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u,
  ),
}).strict()

const timeIndependentScheduleCreateBaseSchema = z.object({
  id: z.string().uuid(),
  tenantId: z.string().uuid(),
  createdById: z.string().uuid(),
  definition: z.unknown(),
  requestTemplate: buyerDiscoveryScheduleRequestTemplateSchema,
  maxAttempts: z.number().int().min(1).max(20),
}).strict()

type RawClaim = Readonly<{
  scheduleId: string
  tenantId: string
  createdById: string
  revision: number
  scheduledFor: Date
  leaseOwner: string
  leaseToken: string
  leaseUntil: Date
  scheduleKind: DiscoveryScheduleKind
  definition: Prisma.JsonValue
  definitionFingerprint: string
  requestTemplate: Prisma.JsonValue
  requestTemplateFingerprint: string
  maxAttempts: number
}>

export class DiscoveryScheduleStore {
  async create(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: BuyerDiscoveryScheduleCreate,
    now: Date,
  ): Promise<{ created: boolean; schedule: DiscoveryScheduleRecord }> {
    try {
      assertValidDate(now)
      const parsed = parseScheduleCreate(input)
      if (context.tenantId !== parsed.tenantId || context.actorId !== parsed.createdById) {
        throw failure('DISCOVERY_SCHEDULE_SCOPE_MISMATCH')
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scheduleLockKey(parsed)}, ${0n}))`
      const existing = await tx.buyerDiscoverySchedule.findFirst({
        where: { tenantId: parsed.tenantId, id: parsed.id },
      })
      await this.requireActiveRequester(tx, parsed.tenantId, parsed.createdById)
      const definitionFingerprint = canonicalValueHash(parsed.definition)
      const requestTemplateFingerprint = canonicalValueHash(parsed.requestTemplate)
      if (existing) {
        const schedule = hydrateSchedule(existing)
        if (schedule.createdById !== parsed.createdById
          || schedule.scheduleKind !== parsed.definition.kind
          || schedule.definitionFingerprint !== definitionFingerprint
          || schedule.requestTemplateFingerprint !== requestTemplateFingerprint
          || schedule.maxAttempts !== parsed.maxAttempts) {
          throw failure('DISCOVERY_SCHEDULE_CONFLICT')
        }
        return { created: false, schedule }
      }

      if (parsed.definition.kind === 'ONCE'
        && new Date(parsed.definition.runAt).getTime() <= now.getTime()) {
        throw failure('DISCOVERY_SCHEDULE_PAST_ONCE')
      }

      const nextOccurrenceAt = parsed.definition.kind === 'ONCE'
        ? new Date(parsed.definition.runAt)
        : nextDiscoveryScheduleOccurrence(parsed.definition, now)
      if (!nextOccurrenceAt) throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
      const created = await tx.buyerDiscoverySchedule.create({
        data: {
          id: parsed.id,
          tenantId: parsed.tenantId,
          createdById: parsed.createdById,
          status: 'ACTIVE',
          scheduleKind: parsed.definition.kind,
          definition: parsed.definition as Prisma.InputJsonValue,
          definitionFingerprint,
          requestTemplate: parsed.requestTemplate as Prisma.InputJsonValue,
          requestTemplateFingerprint,
          maxAttempts: parsed.maxAttempts,
          nextOccurrenceAt,
          revision: 0,
        },
      })
      return { created: true, schedule: hydrateSchedule(created) }
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async findById(tx: Prisma.TransactionClient, input: ScheduleIdentity): Promise<DiscoveryScheduleRecord | null> {
    try {
      assertIdentity(input)
      const row = await tx.buyerDiscoverySchedule.findFirst({
        where: { tenantId: input.tenantId, id: input.scheduleId },
      })
      return row ? hydrateSchedule(row) : null
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async claimDue(tx: Prisma.TransactionClient, input: Readonly<{
    tenantId: string
    owner: string
    now: Date
    leaseMs: number
    limit: number
  }>): Promise<DiscoveryScheduleClaim[]> {
    try {
      if (!isUuid(input.tenantId)
        || typeof input.owner !== 'string' || input.owner.length < 1 || input.owner.length > 120
        || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 100
        || !Number.isSafeInteger(input.leaseMs) || input.leaseMs <= 0) {
        throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
      }
      assertValidDate(input.now)
      const leaseUntil = new Date(input.now.getTime() + input.leaseMs)
      assertValidDate(leaseUntil)
      const rows = await tx.$queryRaw<RawClaim[]>(Prisma.sql`
        WITH candidates AS (
          SELECT id
          FROM buyer_discovery_schedules
          WHERE tenant_id = ${input.tenantId}::uuid
            AND status = 'ACTIVE'
            AND next_occurrence_at <= ${input.now}
            AND (lease_until IS NULL OR lease_until <= ${input.now})
          ORDER BY next_occurrence_at, created_at, id
          FOR UPDATE SKIP LOCKED
          LIMIT ${input.limit}
        )
        UPDATE buyer_discovery_schedules AS schedule
        SET lease_owner = ${input.owner},
            lease_token = gen_random_uuid(),
            lease_until = ${leaseUntil},
            updated_at = ${input.now}
        FROM candidates
        WHERE schedule.id = candidates.id
          AND schedule.tenant_id = ${input.tenantId}::uuid
        RETURNING schedule.id AS "scheduleId",
          schedule.tenant_id AS "tenantId",
          schedule.created_by_id AS "createdById",
          schedule.revision,
          schedule.next_occurrence_at AS "scheduledFor",
          schedule.lease_owner AS "leaseOwner",
          schedule.lease_token AS "leaseToken",
          schedule.lease_until AS "leaseUntil",
          schedule.schedule_kind AS "scheduleKind",
          schedule.definition,
          schedule.definition_fingerprint AS "definitionFingerprint",
          schedule.request_template AS "requestTemplate",
          schedule.request_template_fingerprint AS "requestTemplateFingerprint",
          schedule.max_attempts AS "maxAttempts"
      `)
      return rows.map(hydrateClaim)
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async assertActiveRequester(tx: Prisma.TransactionClient, claim: DiscoveryScheduleClaim): Promise<void> {
    try {
      assertClaim(claim)
      await this.requireActiveRequester(tx, claim.tenantId, claim.createdById)
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async recordAdmitted(
    tx: Prisma.TransactionClient,
    claim: DiscoveryScheduleClaim,
    identities: DiscoveryScheduleOccurrenceIdentities,
    now: Date,
  ): Promise<void> {
    try {
      assertClaim(claim)
      assertValidDate(now)
      const expectedIdentities = discoveryScheduleOccurrenceIdentities({
        tenantId: claim.tenantId,
        scheduleId: claim.scheduleId,
        revision: claim.revision,
        scheduledFor: claim.scheduledFor,
      })
      if (identities.occurrenceId !== expectedIdentities.occurrenceId
        || identities.discoveryRequestId !== expectedIdentities.discoveryRequestId
        || identities.jobId !== expectedIdentities.jobId) {
        throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
      }
      await this.advanceClaim(tx, claim, now)
      await tx.buyerDiscoveryScheduleOccurrence.create({
        data: {
          id: identities.occurrenceId,
          tenantId: claim.tenantId,
          scheduleId: claim.scheduleId,
          revision: claim.revision,
          scheduledFor: claim.scheduledFor,
          outcome: 'ADMITTED',
          admittedDiscoveryRequestId: identities.discoveryRequestId,
          admittedBackgroundJobId: identities.jobId,
          definitionFingerprint: claim.definitionFingerprint,
          requestTemplateFingerprint: claim.requestTemplateFingerprint,
          createdAt: now,
        },
      })
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async settlePolicyFailure(
    tx: Prisma.TransactionClient,
    claim: DiscoveryScheduleClaim,
    code: DiscoverySchedulePolicyFailureCode,
    now: Date,
  ): Promise<'SKIPPED' | 'PAUSED'> {
    try {
      assertClaim(claim)
      assertValidDate(now)
      const pauseCode = policyPauseCode(code)
      if (pauseCode) {
        await this.assertCurrentLease(tx, claim)
        const changed = await tx.buyerDiscoverySchedule.updateMany({
          where: fencedClaimWhere(claim),
          data: {
            status: 'PAUSED', pauseCode,
            leaseOwner: null, leaseToken: null, leaseUntil: null,
            updatedAt: now,
          },
        })
        if (changed.count !== 1) throw failure('DISCOVERY_SCHEDULE_LEASE_LOST')
        return 'PAUSED'
      }

      const outcome = policySkipOutcome(code)
      if (!outcome) throw failure('DISCOVERY_SCHEDULE_UNSUPPORTED_POLICY_FAILURE')
      await this.advanceClaim(tx, claim, now)
      await tx.buyerDiscoveryScheduleOccurrence.create({
        data: {
          id: discoveryScheduleOccurrenceIdentities({
            tenantId: claim.tenantId,
            scheduleId: claim.scheduleId,
            revision: claim.revision,
            scheduledFor: claim.scheduledFor,
          }).occurrenceId,
          tenantId: claim.tenantId,
          scheduleId: claim.scheduleId,
          revision: claim.revision,
          scheduledFor: claim.scheduledFor,
          outcome,
          definitionFingerprint: claim.definitionFingerprint,
          requestTemplateFingerprint: claim.requestTemplateFingerprint,
          createdAt: now,
        },
      })
      return 'SKIPPED'
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async pause(tx: Prisma.TransactionClient, input: ScheduleIdentity): Promise<DiscoveryScheduleRecord> {
    try {
      const schedule = await this.requireSchedule(tx, input)
      if (schedule.status === 'DISABLED' || schedule.status === 'COMPLETED') {
        throw failure('DISCOVERY_SCHEDULE_NOT_RESUMABLE')
      }
      const changed = await tx.buyerDiscoverySchedule.updateMany({
        where: { tenantId: input.tenantId, id: input.scheduleId, status: { in: ['ACTIVE', 'PAUSED'] } },
        data: {
          status: 'PAUSED', pauseCode: 'MANUAL',
          leaseOwner: null, leaseToken: null, leaseUntil: null,
        },
      })
      if (changed.count !== 1) throw failure('DISCOVERY_SCHEDULE_CONFLICT')
      return this.requireSchedule(tx, input)
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async resume(
    tx: Prisma.TransactionClient,
    input: ScheduleIdentity,
    now: Date,
  ): Promise<DiscoveryScheduleRecord> {
    try {
      assertValidDate(now)
      assertIdentity(input)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${scheduleIdentityLockKey(input)}, ${0n}))`
      const schedule = await this.requireSchedule(tx, input)
      if (schedule.status === 'DISABLED' || schedule.status === 'COMPLETED') {
        throw failure('DISCOVERY_SCHEDULE_NOT_RESUMABLE')
      }
      await this.requireActiveRequester(tx, schedule.tenantId, schedule.createdById)
      if (schedule.status === 'ACTIVE') return schedule
      const nextOccurrenceAt = schedule.scheduleKind === 'ONCE'
        ? new Date((schedule.definition as Extract<BuyerDiscoveryScheduleDefinition, { kind: 'ONCE' }>).runAt)
        : nextDiscoveryScheduleOccurrence(schedule.definition, now)
      if (!nextOccurrenceAt) throw failure('DISCOVERY_SCHEDULE_NOT_RESUMABLE')
      const changed = await tx.buyerDiscoverySchedule.updateMany({
        where: { tenantId: input.tenantId, id: input.scheduleId, status: 'PAUSED' },
        data: {
          status: 'ACTIVE', pauseCode: null, nextOccurrenceAt,
          leaseOwner: null, leaseToken: null, leaseUntil: null,
          updatedAt: now,
        },
      })
      if (changed.count !== 1) throw failure('DISCOVERY_SCHEDULE_CONFLICT')
      return this.requireSchedule(tx, input)
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  async disable(tx: Prisma.TransactionClient, input: ScheduleIdentity): Promise<DiscoveryScheduleRecord> {
    try {
      const schedule = await this.requireSchedule(tx, input)
      if (schedule.status === 'DISABLED') return schedule
      const changed = await tx.buyerDiscoverySchedule.updateMany({
        where: { tenantId: input.tenantId, id: input.scheduleId, status: { not: 'DISABLED' } },
        data: {
          status: 'DISABLED', pauseCode: null, nextOccurrenceAt: null,
          leaseOwner: null, leaseToken: null, leaseUntil: null,
        },
      })
      if (changed.count !== 1) throw failure('DISCOVERY_SCHEDULE_CONFLICT')
      return this.requireSchedule(tx, input)
    } catch (error: unknown) {
      throw sanitize(error)
    }
  }

  private async requireSchedule(
    tx: Prisma.TransactionClient,
    input: ScheduleIdentity,
  ): Promise<DiscoveryScheduleRecord> {
    assertIdentity(input)
    const row = await tx.buyerDiscoverySchedule.findFirst({
      where: { tenantId: input.tenantId, id: input.scheduleId },
    })
    if (!row) throw failure('DISCOVERY_SCHEDULE_NOT_FOUND')
    return hydrateSchedule(row)
  }

  private async requireActiveRequester(
    tx: Prisma.TransactionClient,
    tenantId: string,
    createdById: string,
  ): Promise<void> {
    const membership = await tx.membership.findFirst({
      where: {
        tenantId,
        userId: createdById,
        status: 'ACTIVE',
        tenant: { status: 'ACTIVE' },
        user: { status: 'ACTIVE' },
      },
      select: { id: true },
    })
    if (!membership) throw failure('REQUESTER_INACTIVE')
  }

  private async advanceClaim(
    tx: Prisma.TransactionClient,
    claim: DiscoveryScheduleClaim,
    now: Date,
  ): Promise<void> {
    const oneTime = claim.scheduleKind === 'ONCE'
    const nextOccurrenceAt = oneTime ? null : nextDiscoveryScheduleOccurrence(claim.definition, now)
    if (!oneTime && !nextOccurrenceAt) throw failure('DISCOVERY_SCHEDULE_UNAVAILABLE')
    await this.assertCurrentLease(tx, claim)
    const changed = await tx.buyerDiscoverySchedule.updateMany({
      where: fencedClaimWhere(claim),
      data: {
        status: oneTime ? 'COMPLETED' : 'ACTIVE',
        nextOccurrenceAt,
        lastOccurrenceAt: claim.scheduledFor,
        pauseCode: null,
        leaseOwner: null,
        leaseToken: null,
        leaseUntil: null,
        updatedAt: now,
      },
    })
    if (changed.count !== 1) throw failure('DISCOVERY_SCHEDULE_LEASE_LOST')
  }

  private async assertCurrentLease(
    tx: Prisma.TransactionClient,
    claim: DiscoveryScheduleClaim,
  ): Promise<void> {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id
      FROM buyer_discovery_schedules
      WHERE tenant_id = ${claim.tenantId}::uuid
        AND id = ${claim.scheduleId}::uuid
        AND status = 'ACTIVE'
        AND revision = ${claim.revision}
        AND next_occurrence_at = ${claim.scheduledFor}
        AND lease_owner = ${claim.leaseOwner}
        AND lease_token = ${claim.leaseToken}::uuid
        AND lease_until = ${claim.leaseUntil}
      FOR UPDATE
    `)
    if (rows.length !== 1) throw failure('DISCOVERY_SCHEDULE_LEASE_LOST')
    const [lease] = await tx.$queryRaw<Array<{ active: boolean }>>(Prisma.sql`
      SELECT ${claim.leaseUntil} > clock_timestamp() AS active
    `)
    if (lease?.active !== true) throw failure('DISCOVERY_SCHEDULE_LEASE_LOST')
  }
}

function fencedClaimWhere(claim: DiscoveryScheduleClaim) {
  return {
    tenantId: claim.tenantId,
    id: claim.scheduleId,
    status: 'ACTIVE' as const,
    revision: claim.revision,
    nextOccurrenceAt: { equals: claim.scheduledFor },
    leaseOwner: claim.leaseOwner,
    leaseToken: claim.leaseToken,
    leaseUntil: { equals: claim.leaseUntil },
  }
}

function hydrateSchedule(row: BuyerDiscoverySchedule): DiscoveryScheduleRecord {
  return {
    ...row,
    status: row.status as DiscoveryScheduleStatus,
    scheduleKind: row.scheduleKind as DiscoveryScheduleKind,
    definition: parseStoredDefinition(row.definition),
    requestTemplate: parseStoredRequestTemplate(row.requestTemplate),
  }
}

function hydrateClaim(row: RawClaim): DiscoveryScheduleClaim {
  assertValidDate(row.scheduledFor)
  assertValidDate(row.leaseUntil)
  if (!isUuid(row.scheduleId) || !isUuid(row.tenantId) || !isUuid(row.createdById)
    || !isUuid(row.leaseToken) || typeof row.leaseOwner !== 'string' || row.leaseOwner.length < 1) {
    throw failure('DISCOVERY_SCHEDULE_UNAVAILABLE')
  }
  return {
    ...row,
    definition: parseStoredDefinition(row.definition),
    requestTemplate: parseStoredRequestTemplate(row.requestTemplate),
  }
}

function parseScheduleCreate(input: BuyerDiscoveryScheduleCreate): BuyerDiscoveryScheduleCreate {
  const base = timeIndependentScheduleCreateBaseSchema.safeParse(input)
  if (!base.success) throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
  const definition = isPlainRecord(base.data.definition) && base.data.definition.kind === 'ONCE'
    ? timeIndependentOnceDefinitionSchema.safeParse(base.data.definition)
    : buyerDiscoveryScheduleDefinitionSchema.safeParse(base.data.definition)
  if (!definition.success || base.data.tenantId !== base.data.requestTemplate.tenantId) {
    throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
  }
  return { ...base.data, definition: definition.data }
}

function parseStoredDefinition(value: Prisma.JsonValue): BuyerDiscoveryScheduleDefinition {
  if (isPlainRecord(value)
    && value.kind === 'ONCE'
    && typeof value.runAt === 'string'
    && Object.keys(value).sort().join(',') === 'kind,runAt'
    && /(?:Z|[+-]\d{2}:\d{2})$/u.test(value.runAt)
    && Number.isFinite(new Date(value.runAt).getTime())) {
    return { kind: 'ONCE', runAt: value.runAt }
  }
  const parsed = buyerDiscoveryScheduleDefinitionSchema.safeParse(value)
  if (!parsed.success) throw failure('DISCOVERY_SCHEDULE_UNAVAILABLE')
  return parsed.data
}

function parseStoredRequestTemplate(value: Prisma.JsonValue): BuyerDiscoveryScheduleRequestTemplate {
  const parsed = buyerDiscoveryScheduleRequestTemplateSchema.safeParse(value)
  if (!parsed.success) throw failure('DISCOVERY_SCHEDULE_UNAVAILABLE')
  return parsed.data
}

function assertIdentity(input: ScheduleIdentity): void {
  if (!isUuid(input.tenantId) || !isUuid(input.scheduleId)) {
    throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
  }
}

function assertClaim(claim: DiscoveryScheduleClaim): void {
  if (!isUuid(claim.tenantId) || !isUuid(claim.scheduleId) || !isUuid(claim.createdById)
    || !isUuid(claim.leaseToken) || typeof claim.leaseOwner !== 'string' || claim.leaseOwner.length < 1
    || !Number.isSafeInteger(claim.revision) || claim.revision < 0) {
    throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
  }
  assertValidDate(claim.scheduledFor)
  assertValidDate(claim.leaseUntil)
}

function assertValidDate(value: Date): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw failure('DISCOVERY_SCHEDULE_INVALID_INPUT')
  }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
}

function isPlainRecord(value: unknown): value is Record<string, Prisma.JsonValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function scheduleLockKey(input: BuyerDiscoveryScheduleCreate): string {
  return `buyer-discovery-schedule:${input.tenantId}:${input.id}`
}

function scheduleIdentityLockKey(input: ScheduleIdentity): string {
  return `buyer-discovery-schedule:${input.tenantId}:${input.scheduleId}`
}

function policyPauseCode(code: DiscoverySchedulePolicyFailureCode): string | null {
  switch (code) {
    case 'DISCOVERY_FEATURE_DISABLED': return 'FEATURE_DISABLED'
    case 'DISCOVERY_QUOTA_NOT_CONFIGURED':
    case 'DISCOVERY_RATE_LIMIT_NOT_CONFIGURED': return 'ADMISSION_NOT_CONFIGURED'
    case 'REQUESTER_INACTIVE': return 'REQUESTER_INACTIVE'
    default: return null
  }
}

function policySkipOutcome(code: DiscoverySchedulePolicyFailureCode): DiscoveryScheduleOccurrenceOutcome | null {
  switch (code) {
    case 'DISCOVERY_QUOTA_EXCEEDED': return 'SKIPPED_CAPACITY'
    case 'DISCOVERY_RATE_LIMITED': return 'SKIPPED_RATE_LIMIT'
    default: return null
  }
}

function failure(code: DiscoveryScheduleStoreErrorCode): DiscoveryScheduleStoreError {
  return new DiscoveryScheduleStoreError(code)
}

function sanitize(error: unknown): DiscoveryScheduleStoreError {
  return error instanceof DiscoveryScheduleStoreError
    ? error
    : failure('DISCOVERY_SCHEDULE_UNAVAILABLE')
}
