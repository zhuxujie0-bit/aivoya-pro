import { Inject, Injectable, NotFoundException } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'
import type { JobListResponse, JobView } from '@aivoya/contracts/jobs'
import { EventStore, JobStore, OutboxStore, withTenantTransaction } from '@aivoya/database'

import type { AuthContext } from '../auth/auth-context.js'

export const JOBS_NODE_CONFIG = Symbol('JOBS_NODE_CONFIG')

@Injectable()
export class JobsService {
  private readonly jobs: JobStore

  constructor(@Inject(JOBS_NODE_CONFIG) config: NodeConfig) {
    const reliable = config.reliability
    this.jobs = new JobStore(new OutboxStore({
      batchSize: reliable.outboxBatchSize,
      leaseMs: reliable.outboxLeaseMs,
      maxAttempts: reliable.outboxMaxAttempts,
      maxAgeMs: reliable.outboxMaxAgeHours * 60 * 60 * 1_000,
      maxDelayMs: reliable.outboxMaxDelayMs,
    }), new EventStore())
  }

  async get(auth: AuthContext, requestId: string, id: string): Promise<JobView> {
    try {
      return await withTenantTransaction(
        { tenantId: auth.tenantId, actorId: auth.actorId, requestId },
        (tx) => this.jobs.getView(tx, id),
      )
    } catch (error) {
      if (hasCode(error, 'P2025')) throw new NotFoundException({ code: 'JOB_NOT_FOUND' })
      throw error
    }
  }

  async list(auth: AuthContext, requestId: string, limit: number): Promise<JobListResponse> {
    return withTenantTransaction(
      { tenantId: auth.tenantId, actorId: auth.actorId, requestId },
      (tx) => this.jobs.listView(tx, auth.tenantId, limit),
    )
  }
}

function hasCode(error: unknown, expected: string): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === expected)
}
