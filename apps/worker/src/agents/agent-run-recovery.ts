import type { AgentRunPipeline } from './agent-run-pipeline.js'

export type RecoverableAgentRun = Readonly<{
  run: Parameters<AgentRunPipeline['resume']>[0]
  terminal: Parameters<AgentRunPipeline['resume']>[1]
}>

export interface RecoverableAgentRunSource {
  listRecoverable(limit: number): Promise<readonly RecoverableAgentRun[]>
  markRecoveryFailed(item: RecoverableAgentRun): Promise<void>
}

export class AgentRunRecoveryCoordinator {
  constructor(private readonly dependencies: Readonly<{
    source: RecoverableAgentRunSource
    pipeline: Pick<AgentRunPipeline, 'resume'>
    batchSize: number
    intervalMs: number
    onError: (runId: string) => void
  }>) {}

  async tick(): Promise<{ recovered: number; failed: number }> {
    const runs = await this.dependencies.source.listRecoverable(this.dependencies.batchSize)
    let recovered = 0
    let failed = 0
    for (const item of runs) {
      try {
        await this.dependencies.pipeline.resume(item.run, item.terminal)
        recovered += 1
      } catch {
        failed += 1
        try { await this.dependencies.source.markRecoveryFailed(item) } catch { /* lease expires safely */ }
        this.dependencies.onError(item.run.id)
      }
    }
    return { recovered, failed }
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try { await this.tick() } catch { /* the next tick retries the tenant scan */ }
      await delay(this.dependencies.intervalMs, signal)
    }
  }
}

async function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return
  await new Promise<void>((resolve) => {
    const timer = setTimeout(finish, milliseconds)
    signal.addEventListener('abort', finish, { once: true })
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
  })
}
