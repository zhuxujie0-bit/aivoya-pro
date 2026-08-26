import type {
  CreateFindCustomersRunRequest,
  FindCustomersWorkflowContext,
} from './production-find-customers-workflow.js'
import { FindCustomersWorkflowError } from './production-find-customers-workflow.js'
import type { FindCustomersRunView } from './find-customers-run.store.js'

export const FIND_CUSTOMERS_WORKFLOW = Symbol('FIND_CUSTOMERS_WORKFLOW')

/**
 * Injection contract for the find-customers workflow so the module can bind
 * either the production implementation (enqueues to the outbox) or the
 * Unavailable stub when the worker/queue composition is disabled — exactly how
 * ContentAssetsModule binds its CONTENT_ASSET_WORKFLOW_PORT.
 */
export interface FindCustomersWorkflowPort {
  createRun(
    context: FindCustomersWorkflowContext,
    input: CreateFindCustomersRunRequest,
    options: Readonly<{ idempotencyKey: string }>,
  ): Promise<Readonly<{ view: FindCustomersRunView; replayed: boolean }>>
  getRun(context: FindCustomersWorkflowContext, jobId: string): Promise<FindCustomersRunView>
}

/** Bound when the queue composition is off; every call surfaces 503. */
export class UnavailableFindCustomersWorkflow implements FindCustomersWorkflowPort {
  createRun(): Promise<never> {
    return Promise.reject(new FindCustomersWorkflowError('FIND_CUSTOMERS_INPUT_INVALID', 503))
  }

  getRun(): Promise<never> {
    return Promise.reject(new FindCustomersWorkflowError('FIND_CUSTOMERS_RUN_NOT_FOUND', 503))
  }
}
