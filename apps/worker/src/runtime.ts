export interface DependencyProbe {
  start(): Promise<void>
  stop(): Promise<void>
}

export interface WorkerRuntime {
  start(): Promise<void>
  stop(): Promise<void>
}

export function createWorkerRuntime(probes: readonly DependencyProbe[]): WorkerRuntime {
  const started: DependencyProbe[] = []

  async function stopStarted() {
    for (const probe of started.splice(0).reverse()) await probe.stop()
  }

  return {
    async start() {
      try {
        for (const probe of probes) {
          await probe.start()
          started.push(probe)
        }
      } catch (error) {
        await stopStarted()
        throw error
      }
    },
    async stop() {
      await stopStarted()
    },
  }
}
