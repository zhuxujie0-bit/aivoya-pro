import { Inject, Injectable } from '@nestjs/common'
import {
  AgentRunReadStore,
  type Prisma,
  type TenantTransactionContext,
  withTenantTransaction,
} from '@aivoya/database'
import type { AgentRunListQuery } from '@aivoya/contracts'

import type { AuthContext } from '../auth/auth-context.js'

export const AGENT_RUN_READ_TRANSACTION_RUNNER = Symbol('AGENT_RUN_READ_TRANSACTION_RUNNER')

export type AgentRunReadTransactionRunner = <T>(
  context: TenantTransactionContext,
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>

@Injectable()
export class AgentRunReadsService {
  constructor(
    @Inject(AgentRunReadStore) private readonly store: AgentRunReadStore,
    @Inject(AGENT_RUN_READ_TRANSACTION_RUNNER)
    private readonly runTransaction: AgentRunReadTransactionRunner = withTenantTransaction,
  ) {}

  summary(auth: AuthContext, requestId: string) {
    return this.runTransaction(this.context(auth, requestId), (tx) =>
      this.store.summary(tx, auth.tenantId))
  }

  async list(auth: AuthContext, requestId: string, query: AgentRunListQuery) {
    const items = await this.runTransaction(this.context(auth, requestId), (tx) =>
      this.store.recent(tx, auth.tenantId, query))
    return { items }
  }

  private context(auth: AuthContext, requestId: string): TenantTransactionContext {
    return { tenantId: auth.tenantId, actorId: auth.actorId, requestId }
  }
}
