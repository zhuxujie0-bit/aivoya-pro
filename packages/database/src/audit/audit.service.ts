import { z } from 'zod'
import type { Prisma } from '../generated/prisma/client.js'
import type { TenantTransactionContext } from '../tenant-transaction.js'

export type AppendAuditEventInput = Readonly<{
  action: string
  resourceType: string
  resourceId?: string
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE'
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  metadata?: Record<string, unknown>
}>

const contextSchema = z.object({
  tenantId: z.string().uuid(),
  actorId: z.string().uuid(),
  requestId: z.string().uuid(),
})

const appendAuditEventInputSchema = z.object({
  action: z.string().trim().min(1).max(96),
  resourceType: z.string().trim().min(1).max(96),
  resourceId: z.string().trim().min(1).max(160).optional(),
  outcome: z.enum(['SUCCESS', 'DENIED', 'FAILURE']),
  before: z.record(z.string(), z.unknown()).optional(),
  after: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

const jsonInput = (value: Record<string, unknown>): Prisma.InputJsonValue =>
  value as Prisma.InputJsonValue

/** Appends an audit row using the exact transaction that changed the resource. */
export class AuditService {
  append(
    tx: Prisma.TransactionClient,
    context: TenantTransactionContext,
    input: AppendAuditEventInput,
  ): Promise<{ id: string }> {
    const trustedContext = contextSchema.parse(context)
    const event = appendAuditEventInputSchema.parse(input)

    return tx.auditEvent.create({
      data: {
        tenantId: trustedContext.tenantId,
        actorId: trustedContext.actorId,
        requestId: trustedContext.requestId,
        action: event.action,
        resourceType: event.resourceType,
        ...(event.resourceId === undefined ? {} : { resourceId: event.resourceId }),
        outcome: event.outcome,
        ...(event.before === undefined ? {} : { before: jsonInput(event.before) }),
        ...(event.after === undefined ? {} : { after: jsonInput(event.after) }),
        ...(event.metadata === undefined ? {} : { metadata: jsonInput(event.metadata) }),
      },
      select: { id: true },
    })
  }
}
