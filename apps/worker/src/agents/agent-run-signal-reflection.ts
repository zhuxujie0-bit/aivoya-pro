import type { AgentRunPipeline } from './agent-run-pipeline.js'

export type AuthorizedRunSignal = Readonly<{
  eventId: string
  run: Parameters<AgentRunPipeline['reflectAuthorizedSignal']>[0]
}>

export interface AuthorizedRunSignalSource {
  listAuthorizedSignals(limit: number): Promise<readonly AuthorizedRunSignal[]>
  markSignalCompleted(item: AuthorizedRunSignal): Promise<void>
  markSignalFailed(item: AuthorizedRunSignal): Promise<void>
}

export class AgentRunSignalReflectionCoordinator {
  constructor(private readonly dependencies: Readonly<{
    source: AuthorizedRunSignalSource
    pipeline: Pick<AgentRunPipeline, 'reflectAuthorizedSignal'>
    batchSize: number
    intervalMs: number
    onError: (eventId: string, error: unknown) => void
  }>) {}

  async tick(): Promise<{ completed: number; failed: number }> {
    let completed = 0
    let failed = 0
    for (const item of await this.dependencies.source.listAuthorizedSignals(this.dependencies.batchSize)) {
      try {
        await this.dependencies.pipeline.reflectAuthorizedSignal(item.run, item.eventId)
        await this.dependencies.source.markSignalCompleted(item)
        completed += 1
      } catch (error) {
        failed += 1
        try { await this.dependencies.source.markSignalFailed(item) } catch { /* lease expiry is safe */ }
        this.dependencies.onError(item.eventId, error)
      }
    }
    return { completed, failed }
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try { await this.tick() } catch { /* retry on the next scan */ }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(finish, this.dependencies.intervalMs)
        signal.addEventListener('abort', finish, { once: true })
        function finish() { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
      })
    }
  }
}
