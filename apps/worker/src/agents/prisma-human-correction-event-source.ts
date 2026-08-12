import { getPrismaClient, type DatabaseClient } from '@aivoya/database'

import { CORE_AGENTS } from './agent-catalog.js'
import type { HumanCorrectionEventSource } from './memory-event-projector-coordinator.js'

export class PrismaHumanCorrectionEventSource implements HumanCorrectionEventSource {
  constructor(private readonly database: DatabaseClient = getPrismaClient()) {}

  listHumanCorrections(tenantId: string, limit: number) {
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.agent_id', ${CORE_AGENTS.xiwei.id}, true)`
      const events = await tx.$queryRaw<Array<{
        eventId: string
        actorId: string
        occurredAt: Date
      }>>`
        SELECT se.event_id AS "eventId",
               se.actor_id AS "actorId",
               se.occurred_at AS "occurredAt"
        FROM system_events se
        LEFT JOIN agent_memory_event_projections p
          ON p.tenant_id = se.tenant_id
         AND p.source_event_id = se.event_id
         AND p.agent_id = ${CORE_AGENTS.xiwei.id}
        WHERE se.tenant_id = ${tenantId}::uuid
          AND se.name = 'knowledge.updated'
          AND se.aggregate_type = 'knowledge_entry'
          AND se.public_payload ->> 'origin' = 'HUMAN_REVISED'
          AND se.actor_id IS NOT NULL
          AND se.expires_at > CURRENT_TIMESTAMP
          AND (p.id IS NULL OR p.status IN ('FAILED', 'PROCESSING'))
        ORDER BY se.stream_id ASC
        LIMIT ${limit}
      `
      return events.map((event) => ({
        tenantId,
        eventId: event.eventId,
        actorId: event.actorId,
        occurredAt: event.occurredAt,
      }))
    })
  }
}
