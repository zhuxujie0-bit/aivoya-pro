import type { AgentRunPipeline } from './agent-run-pipeline.js'

export type RecoverablePortableOwnerCompletion = Readonly<{
  run: Parameters<AgentRunPipeline['resume']>[0]
  terminal: Parameters<AgentRunPipeline['resume']>[1]
}>

export interface PortableOwnerRecoverySource {
  listRecoverable(limit: number): Promise<readonly RecoverablePortableOwnerCompletion[]>
  markRecoveryFailed(item: RecoverablePortableOwnerCompletion): Promise<void>
}

export class PortableOwnerRecoveryCoordinator {
  constructor(private readonly dependencies: Readonly<{
    source: PortableOwnerRecoverySource
    pipeline: Pick<AgentRunPipeline, 'resume'>
    batchSize: number
    onError(runId: string): void
  }>) {}

  async tick(): Promise<{ recovered: number, failed: number }> {
    const items = await this.dependencies.source.listRecoverable(this.dependencies.batchSize)
    let recovered = 0
    let failed = 0
    for (const item of items) {
      try {
        await this.dependencies.pipeline.resume(item.run, item.terminal)
        recovered += 1
      } catch {
        failed += 1
        try { await this.dependencies.source.markRecoveryFailed(item) } catch { /* lease expires */ }
        this.dependencies.onError(item.run.id)
      }
    }
    return { recovered, failed }
  }
}
