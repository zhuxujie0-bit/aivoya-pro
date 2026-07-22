import { idempotencyKeySchema } from '@aivoya/contracts'
import { Prisma } from '../generated/prisma/client.js'
import {
  withTenantTransaction,
  type TenantTransactionContext,
} from '../tenant-transaction.js'
import { canonicalRequestHash, sha256 } from './canonical-request.js'
import {
  IdempotencyInProgressError,
  IdempotencyKeyRequiredError,
  IdempotencyKeyReusedError,
} from './idempotency-errors.js'

const MAX_RESPONSE_BYTES = 65_536

export type CommandResponse<T> = {
  statusCode: number
  body: T
  headers?: { location?: string; etag?: string }
}

export type IdempotentCommandInput = {
  context: TenantTransactionContext
  scope: string
  idempotencyKey: string | undefined
  method: string
  routeTemplate: string
  contentType: string
  body: unknown
}

export type IdempotentCommandResult<T> = CommandResponse<T> & {
  replayed: boolean
  originalRequestId: string
}

type TransactionRunner = <T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>

type StoredRequest = {
  actorId: string
  requestHash: string
  state: 'IN_PROGRESS' | 'COMPLETED'
  statusCode: number | null
  responseBody: Prisma.JsonValue | null
  responseHeaders: Prisma.JsonValue | null
  originalRequestId: string
}

class NonReplayableCommandResponse extends Error {
  constructor(readonly response: CommandResponse<unknown>) {
    super('Server error responses are not stored for idempotent replay')
  }
}

export class IdempotentCommandService {
  constructor(private readonly runTransaction: TransactionRunner = withTenantTransaction) {}

  async execute<T>(
    input: IdempotentCommandInput,
    handler: (tx: Prisma.TransactionClient) => Promise<CommandResponse<T>>,
  ): Promise<IdempotentCommandResult<T>> {
    const parsedKey = idempotencyKeySchema.safeParse(input.idempotencyKey)
    if (!parsedKey.success) throw new IdempotencyKeyRequiredError()

    const keyHash = sha256(parsedKey.data)
    const requestHash = canonicalRequestHash(input)

    try {
      return await this.runTransaction(input.context, async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`
        const inserted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          INSERT INTO idempotency_requests
            (id, tenant_id, scope, idempotency_key_hash, actor_id, request_hash, state,
             original_request_id, created_at, expires_at)
          VALUES
            (gen_random_uuid(), ${input.context.tenantId}::uuid, ${input.scope}, ${keyHash},
             ${input.context.actorId}::uuid, ${requestHash}, 'IN_PROGRESS',
             ${input.context.requestId}, now(), now() + interval '7 days')
          ON CONFLICT (tenant_id, scope, idempotency_key_hash) DO NOTHING
          RETURNING id
        `)

        if (inserted.length === 0) {
          const stored = await tx.idempotencyRequest.findFirstOrThrow({
            where: {
              tenantId: input.context.tenantId,
              scope: input.scope,
              idempotencyKeyHash: keyHash,
            },
          }) as StoredRequest
          if (stored.actorId !== input.context.actorId || stored.requestHash !== requestHash) {
            throw new IdempotencyKeyReusedError()
          }
          if (stored.state !== 'COMPLETED' || stored.statusCode === null) {
            throw new IdempotencyInProgressError()
          }
          return {
            statusCode: stored.statusCode,
            body: stored.responseBody as T,
            ...(stored.responseHeaders === null
              ? {}
              : { headers: stored.responseHeaders as NonNullable<CommandResponse<T>['headers']> }),
            replayed: true,
            originalRequestId: stored.originalRequestId,
          }
        }

        const response = await handler(tx)
        if (response.statusCode >= 500) throw new NonReplayableCommandResponse(response)
        const encodedBody = JSON.stringify(response.body)
        if (encodedBody === undefined || Buffer.byteLength(encodedBody, 'utf8') > MAX_RESPONSE_BYTES) {
          throw new RangeError('Idempotent response exceeds 64 KiB')
        }

        await tx.idempotencyRequest.update({
          where: { id: inserted[0]!.id },
          data: {
            state: 'COMPLETED',
            statusCode: response.statusCode,
            responseBody: response.body === null
              ? Prisma.JsonNull
              : response.body as Prisma.InputJsonValue,
            ...(response.headers === undefined
              ? {}
              : { responseHeaders: response.headers as Prisma.InputJsonValue }),
            completedAt: new Date(),
          },
        })
        return {
          ...response,
          replayed: false,
          originalRequestId: input.context.requestId,
        }
      })
    } catch (error: unknown) {
      if (error instanceof NonReplayableCommandResponse) {
        return {
          ...error.response as CommandResponse<T>,
          replayed: false,
          originalRequestId: input.context.requestId,
        }
      }
      if (hasPostgresErrorCode(error, '55P03')) throw new IdempotencyInProgressError()
      throw error
    }
  }
}

function hasPostgresErrorCode(error: unknown, expected: string): boolean {
  const seen = new Set<unknown>()
  const candidates: unknown[] = [error]
  while (candidates.length > 0) {
    const candidate = candidates.pop()
    if (candidate === null || typeof candidate !== 'object' || seen.has(candidate)) continue
    seen.add(candidate)
    const record = candidate as Record<string, unknown>
    if (record.code === expected) return true
    candidates.push(record.cause, record.driverAdapterError, record.meta)
  }
  return false
}
