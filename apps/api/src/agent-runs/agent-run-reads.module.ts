import { Module } from '@nestjs/common'
import { AgentRunReadStore, withTenantTransaction } from '@aivoya/database'

import { AuthModule } from '../auth/auth.module.js'
import { AgentRunReadsController } from './agent-run-reads.controller.js'
import {
  AGENT_RUN_READ_TRANSACTION_RUNNER,
  AgentRunReadsService,
} from './agent-run-reads.service.js'

@Module({
  imports: [AuthModule],
  controllers: [AgentRunReadsController],
  providers: [
    AgentRunReadStore,
    AgentRunReadsService,
    { provide: AGENT_RUN_READ_TRANSACTION_RUNNER, useValue: withTenantTransaction },
  ],
  exports: [AgentRunReadsService],
})
export class AgentRunReadsModule {}
