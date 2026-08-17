// Static Yida/Feishu conformance composition for the shared portable file CLI.
//
// This is not production registration: the shared CLI's default registry
// remains empty, the only transport mode in this module is deterministic fake,
// and no worker, provider, API, credential, or dispatcher is constructed.
import { pathToFileURL } from 'node:url'

import {
  PortableAgentModuleRegistry,
  runPortableAgentCli,
} from '@aivoya/agent-portable-runtime'
import { createYidaPortableModule } from '@aivoya/buyer-qualification'

export function createYidaConformanceRegistry() {
  return new PortableAgentModuleRegistry([createYidaPortableModule()])
}

async function main() {
  process.exitCode = await runPortableAgentCli(process.argv.slice(2), {
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  }, { moduleRegistry: createYidaConformanceRegistry() })
}

const entrypoint = process.argv[1]
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  void main()
}
