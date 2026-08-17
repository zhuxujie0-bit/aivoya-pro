import {
  ControlledArtifactResolver,
  type ControlledArtifactReference,
  type DatabaseClient,
} from '@aivoya/database'

import type { PortableControlledArtifactReferenceResolver } from '../processors/portable-agent.processor.js'

export class PrismaControlledArtifactReferenceResolver
implements PortableControlledArtifactReferenceResolver {
  private readonly resolver = new ControlledArtifactResolver()

  constructor(private readonly database: DatabaseClient) {}

  resolve(scope: Readonly<{
    tenantId: string
    agentId: string
    ownerAgentRunId: string
    workflowExecutionId: string
    artifactId: string
  }>): Promise<ControlledArtifactReference> {
    return this.database.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${scope.tenantId}, true)`
      await tx.$queryRaw`SELECT set_config('app.agent_id', ${scope.agentId}, true)`
      return this.resolver.resolve(tx, scope)
    })
  }
}
