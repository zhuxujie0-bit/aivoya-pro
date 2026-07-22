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
  let running = false

  async function stopStarted() {
    const errors: unknown[] = []

    for (let index = started.length - 1; index >= 0; index -= 1) {
      const probe = started[index]!
      try {
        await probe.stop()
        started.splice(index, 1)
      } catch (error) {
        errors.push(error)
      }
    }

    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, 'Worker runtime shutdown failed')
  }

  return {
    async start() {
      if (running) return
      if (started.length > 0) await stopStarted()

      try {
        for (const probe of probes) {
          await probe.start()
          started.push(probe)
        }
        running = true
      } catch (error) {
        running = false
        try {
          await stopStarted()
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'Worker runtime startup failed')
        }
        throw error
      }
    },
    async stop() {
      running = false
      await stopStarted()
    },
  }
}
