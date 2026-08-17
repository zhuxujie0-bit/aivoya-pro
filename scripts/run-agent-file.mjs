// Static conformance composition for the shared portable file CLI — all eight Agents.
//
// This harness is the only composition that injects modules into a conformance
// registry. It is not production registration: the shared portable CLI default
// registry remains empty and fails closed, no worker, API, UI, provider, or
// dispatcher is constructed, and no dynamic import, case-provided path, or
// environment-based module resolution is used.
//
// It used to register exactly one Agent, and which one depended on the branch —
// Xiwei on one, Yida on another. That is why merging the branches collided here,
// and why `--module <anything else>` came back with exit 3 and module_missing:
// the module was not missing, it had never been composed. Registering all eight
// removes the collision and makes the CLI answer for every Agent that exists.
import { pathToFileURL } from 'node:url'

import {
  PortableAgentModuleRegistry,
  runPortableAgentCli,
} from '@aivoya/agent-portable-runtime'
import {
  createFupanPortableModule,
  createGuanlanPortableModule,
  createLieyingPortableModule,
  createShouhengPortableModule,
  createXiweiPortableModule,
  createYidaPortableModule,
  createZhibiPortableModule,
  createZhiyinPortableModule,
} from '@aivoya/buyer-qualification'

export function createConformanceRegistry() {
  return new PortableAgentModuleRegistry([
    createXiweiPortableModule(),
    createGuanlanPortableModule(),
    createLieyingPortableModule(),
    createZhiyinPortableModule(),
    createZhibiPortableModule(),
    createShouhengPortableModule(),
    createYidaPortableModule(),
    createFupanPortableModule(),
  ])
}

/** Kept so existing callers keep resolving; it now carries every Agent. */
export const createXiweiConformanceRegistry = createConformanceRegistry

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
