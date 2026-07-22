import { loadNodeConfig } from '@aivoya/config'
import { createWorkerRuntime } from './runtime.js'

loadNodeConfig(process.env, 'worker')
const runtime = createWorkerRuntime([])
await runtime.start()
process.stdout.write('Aivoya worker runtime started\n')

let closing = false
async function shutdown() {
  if (closing) process.exit(1)
  closing = true
  await runtime.stop()
  process.exit(0)
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
