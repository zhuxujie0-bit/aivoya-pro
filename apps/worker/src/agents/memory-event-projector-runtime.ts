import type { DependencyProbe } from '../runtime.js'

export function createMemoryEventProjectorRuntime(coordinator: {
  run(signal: AbortSignal): Promise<void>
}): DependencyProbe {
  let controller: AbortController | undefined
  let running: Promise<void> | undefined
  return {
    start() {
      if (running) return Promise.resolve()
      controller = new AbortController()
      running = coordinator.run(controller.signal)
      void running.catch(() => undefined)
      return Promise.resolve()
    },
    async stop() {
      controller?.abort()
      await running
      controller = undefined
      running = undefined
    },
  }
}
