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
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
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

/**
 * The public half of the key the Zhibi fixtures signed their template approvals
 * with. Its private half is derivable from a string committed to this repository,
 * so it is worth exactly nothing as a trust root and must never reach production.
 *
 * It is built only when AIVOYA_PORTABLE_FIXTURE_APPROVALS=1, and the default — no
 * variable, no trusted key, every approval refused — is what this harness does
 * unless someone deliberately asks otherwise. Without it Zhibi stops on every
 * case with TEMPLATE_NOT_APPROVED, which reads like a defect in the fixtures and
 * is not: the fixtures carry real signed approvals and no key here trusts them.
 */
function fixtureApprovalTrust() {
  if (process.env.AIVOYA_PORTABLE_FIXTURE_APPROVALS !== '1') return undefined
  const seed = createHash('sha256').update('zhibi-portable-fixture-approval-key').digest()
  const privateKey = createPrivateKey({
    key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    format: 'der',
    type: 'pkcs8',
  })
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString()
  return { approvalPublicKeys: new Map([['zhibi-fixture-review-key', publicKey]]) }
}

export function createConformanceRegistry() {
  const approvalTrust = fixtureApprovalTrust()
  return new PortableAgentModuleRegistry([
    createXiweiPortableModule(),
    createGuanlanPortableModule(),
    createLieyingPortableModule(),
    createZhiyinPortableModule(),
    createZhibiPortableModule(approvalTrust ? { approvalTrust } : undefined),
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
