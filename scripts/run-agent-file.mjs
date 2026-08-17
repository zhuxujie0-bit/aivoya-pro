// Static conformance composition for the shared portable file CLI.
//
// This harness is the only composition that injects modules into a
// conformance registry. It is not production registration: the shared
// portable CLI default registry remains empty and fails closed, no worker,
// API, UI, provider, or dispatcher is constructed, and no dynamic import,
// case-provided path, or environment-based module resolution is used.
import { pathToFileURL } from 'node:url'

import {
  PortableAgentModuleRegistry,
  runPortableAgentCli,
} from '@aivoya/agent-portable-runtime'
import { createLieyingPortableModule, createXiweiPortableModule } from '@aivoya/buyer-qualification'

export function createConformanceRegistry() {
  return new PortableAgentModuleRegistry([createXiweiPortableModule(), createLieyingPortableModule()])
}

async function main() {
  process.exitCode = await runPortableAgentCli(process.argv.slice(2), {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  }, { moduleRegistry: createConformanceRegistry() })
}

const entrypoint = process.argv[1]
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  void main()
}
