import type { DependencyProbe } from '../runtime.js'

export function createMemoryConsolidationRuntime(input: Readonly<{
  engine: { probe(): Promise<void> }
  coordinator: { run(signal: AbortSignal): Promise<void> }
  onUnavailable: (error: { code: 'HINDSIGHT_UNAVAILABLE' }) => void
}>): DependencyProbe {
  let controller: AbortController | undefined
  let running: Promise<void> | undefined
  return {
    async start() {
      if (running) return
      try {
        await input.engine.probe()
      } catch {
        input.onUnavailable({ code: 'HINDSIGHT_UNAVAILABLE' })
        return
      }
      controller = new AbortController()
      running = input.coordinator.run(controller.signal)
      void running.catch(() => undefined)
      await Promise.resolve()
    },
    async stop() {
      controller?.abort()
      try {
        await running
      } finally {
        controller = undefined
        running = undefined
      }
    },
  }
}
