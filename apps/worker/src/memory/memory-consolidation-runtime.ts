import type { DependencyProbe } from '../runtime.js'

export function createMemoryConsolidationRuntime(input: Readonly<{
  engine: { probe(): Promise<void> }
  coordinator: { run(signal: AbortSignal): Promise<void> }
}>): DependencyProbe {
  let controller: AbortController | undefined
  let running: Promise<void> | undefined
  return {
    async start() {
      if (running) return
      await input.engine.probe()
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
