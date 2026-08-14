import type {
  ControlledArtifactReference,
  PortableAgentExecutionStore,
  PortableClaimedExecution,
  PortableClaimedExecutionOutcome,
} from '@aivoya/database'

import type { AgentRunPipeline } from '../agents/agent-run-pipeline.js'
import type {
  PortableOwnerBridge,
  ProvenBusinessOutcome,
} from '../agents/portable-owner-bridge.js'

type RunHandle = Parameters<AgentRunPipeline['complete']>[0]

export interface PortableControlledArtifactReferenceResolver {
  resolve(scope: Readonly<{
    tenantId: string
    agentId: string
    ownerAgentRunId: string
    workflowExecutionId: string
    artifactId: string
  }>): Promise<ControlledArtifactReference>
}

export class PortableOwnerCompletionPendingError extends Error {
  readonly code = 'PORTABLE_OWNER_COMPLETION_PENDING'

  constructor(readonly cause: unknown) {
    super('PORTABLE_OWNER_COMPLETION_PENDING')
    this.name = 'PortableOwnerCompletionPendingError'
  }
}

export class PortableAgentProcessor<TDomain = unknown> {
  constructor(private readonly dependencies: Readonly<{
    core: Pick<PortableAgentExecutionStore<TDomain>, 'executeClaimed'>
    resolver: PortableControlledArtifactReferenceResolver
    bridge: Pick<PortableOwnerBridge, 'complete'>
  }>) {}

  async execute(
    execution: PortableClaimedExecution,
    ownerRun: RunHandle,
    proof: Readonly<{ provenOutcome?: ProvenBusinessOutcome }> = {},
  ): Promise<PortableClaimedExecutionOutcome<TDomain>> {
    const outcome = await this.dependencies.core.executeClaimed(execution)
    try {
      const reference = await this.dependencies.resolver.resolve({
        tenantId: ownerRun.tenantId,
        agentId: ownerRun.agentId,
        ownerAgentRunId: ownerRun.id,
        workflowExecutionId: outcome.workflowExecutionId,
        artifactId: outcome.primaryArtifactId,
      })
      await this.dependencies.bridge.complete(ownerRun, {
        status: outcome.status,
        reference,
        ...(proof.provenOutcome ? { provenOutcome: proof.provenOutcome } : {}),
        ...(outcome.safeError ? { error: outcome.safeError } : {}),
      })
    } catch (error) {
      throw new PortableOwnerCompletionPendingError(error)
    }
    return outcome
  }
}
