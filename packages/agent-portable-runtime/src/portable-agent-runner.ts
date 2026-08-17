import { type AgentId } from '@aivoya/contracts'
import { ZodError } from 'zod'

import {
  type AgentPortableRun,
} from './contracts.js'
import {
  FileCaseReader,
  PortableCaseReadError,
  type PortableCaseSnapshot,
} from './file-case-reader.js'
import { FileOutputStore } from './file-output-store.js'
import type { PortableAgentModuleRegistry } from './module-registry.js'
import {
  parsePreparedAgentExecutionForScope,
  PortablePreparedResultValidationError,
} from './prepared-execution-validation.js'

export interface PortableAgentRunRequest {
  readonly caseRoot: string
  readonly outputRoot: string
  readonly moduleRegistry: PortableAgentModuleRegistry
  readonly expectedAgentId?: AgentId
}

export class PortableAgentRunnerError extends Error {
  readonly code = 'module_execution_failed'

  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PortableAgentRunnerError'
  }
}

export class PortableModuleSelectionMismatchError extends Error {
  readonly code = 'module_selection_mismatch'

  constructor() {
    super('selected module does not match the portable case Agent')
    this.name = 'PortableModuleSelectionMismatchError'
  }
}

export class PortableAgentRunner {
  static async run(request: PortableAgentRunRequest): Promise<AgentPortableRun> {
    let snapshot: PortableCaseSnapshot
    try {
      snapshot = await FileCaseReader.open(request.caseRoot)
    } catch (error) {
      if (error instanceof PortableCaseReadError || error instanceof ZodError) throw error
      throw new PortableCaseReadError('portable case root is unavailable')
    }
    if (request.expectedAgentId && request.expectedAgentId !== snapshot.manifest.agentId) {
      throw new PortableModuleSelectionMismatchError()
    }
    const module = request.moduleRegistry.resolve(snapshot.manifest.agentId, snapshot.manifest.skillId)
    if (module.moduleVersion !== snapshot.manifest.moduleVersion) {
      throw new PortablePreparedResultValidationError('portable module version mismatch')
    }

    let moduleOutput: unknown
    try {
      moduleOutput = await module.prepare(
        structuredClone(snapshot.manifest.context),
        structuredClone(snapshot.input),
        snapshot.ports,
        Object.freeze({
          agentId: snapshot.manifest.agentId,
          skillId: snapshot.manifest.skillId,
        }),
      )
    } catch {
      throw new PortableAgentRunnerError('portable module execution failed')
    }

    const prepared = parsePreparedAgentExecutionForScope(moduleOutput, {
      tenantId: snapshot.manifest.context.tenantId,
      skillId: snapshot.manifest.skillId,
    })

    return FileOutputStore.commit({
      outputRoot: request.outputRoot,
      portableCase: snapshot.manifest,
      prepared,
    })
  }
}

export { PortablePreparedResultValidationError }
