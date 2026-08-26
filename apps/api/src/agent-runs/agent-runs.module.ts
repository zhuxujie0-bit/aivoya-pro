import { type DynamicModule, Module } from '@nestjs/common'
import type { NodeConfig } from '@aivoya/config'

import { AuthModule } from '../auth/auth.module.js'
import { FindCustomersController } from './find-customers.controller.js'
import {
  FIND_CUSTOMERS_WORKFLOW,
  type FindCustomersWorkflowPort,
  UnavailableFindCustomersWorkflow,
} from './find-customers-workflow.port.js'
import { ProductionFindCustomersWorkflow } from './production-find-customers-workflow.js'

/**
 * AgentRunsModule — bundles the find-customers controller + the workflow port
 * binding (production enqueue-to-outbox implementation, or the Unavailable stub).
 * Imported by AppModule (that import line is the Integrate agent's shared edit),
 * gated the same way ContentAssetsModule is (only when the queue composition is
 * enabled). Analogous to ContentAssetsModule.register.
 */
@Module({})
export class AgentRunsModule {
  static register(config: NodeConfig): DynamicModule {
    return AgentRunsModule.withWorkflow(new ProductionFindCustomersWorkflow(config))
  }

  static unavailable(): DynamicModule {
    return AgentRunsModule.withWorkflow(new UnavailableFindCustomersWorkflow())
  }

  private static withWorkflow(workflow: FindCustomersWorkflowPort): DynamicModule {
    return {
      module: AgentRunsModule,
      imports: [AuthModule],
      controllers: [FindCustomersController],
      providers: [{ provide: FIND_CUSTOMERS_WORKFLOW, useValue: workflow }],
      exports: [FIND_CUSTOMERS_WORKFLOW],
    }
  }
}
