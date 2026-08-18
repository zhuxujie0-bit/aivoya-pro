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
import { fileURLToPath, pathToFileURL } from 'node:url'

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

/**
 * Serves the Agent's evidence reads from Postgres instead of the case directory.
 *
 * Off unless AIVOYA_PORTABLE_REAL_BACKENDS=1, for the same reason the approval trust above is off
 * by default: a data source nobody reviewed should never become reachable because a variable
 * happened to be set somewhere. With the variable absent, this file composes exactly what it
 * composed before — the case's own reader serves every port, and no connection is opened.
 *
 * Only `readEvidence` is redirected. `readArtifact`, `readSource` and `readProviderFixture` still
 * come from the case, and saying so is the point: a harness that claimed "real backend" while
 * three of four methods still read files would be describing itself wrongly.
 */
async function realBackendPorts() {
  if (process.env.AIVOYA_PORTABLE_REAL_BACKENDS !== '1') return undefined

  const [{ config: loadEnv }, { Client }, backends] = await Promise.all([
    import('dotenv'),
    import('pg'),
    import('@aivoya/agent-port-backends'),
  ])
  loadEnv({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true })
  loadEnv({ path: fileURLToPath(new URL('../.env.example', import.meta.url)), quiet: true })

  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('AIVOYA_PORTABLE_REAL_BACKENDS=1 requires DATABASE_URL')

  // One connection, not a pool: `set_config('app.tenant_id', …, true)` is transaction-local, and a
  // pool may run the setting and the read on different connections. Under row-level security that
  // returns zero rows rather than an error.
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()

  const resolutions = []
  const decoratePorts = (ports, scope) => {
    const reader = backends.createKnowledgeEvidenceReader({
      tenantId: scope.tenantId,
      executor: backends.createPostgresExecutor(client),
      onResolved: (evidenceId, providerKey) => resolutions.push({ evidenceId, providerKey }),
    })
    return { ...ports, readEvidence: (evidenceId) => reader.readEvidence(evidenceId) }
  }

  return {
    decoratePorts,
    // Every read has to be able to answer who served it. Printed to stderr so the run's own JSON
    // on stdout stays exactly the shape every existing caller parses.
    async close() {
      await client.end()
      console.error(JSON.stringify({
        portBackends: { readEvidence: 'postgres-knowledge', readArtifact: 'portable-case', readSource: 'portable-case', readProviderFixture: 'portable-case' },
        resolutions,
      }))
    },
  }
}

async function main() {
  const real = await realBackendPorts()
  try {
    process.exitCode = await runPortableAgentCli(process.argv.slice(2), {
      stdout: (line) => console.log(line),
      stderr: (line) => console.error(line),
    }, {
      moduleRegistry: createConformanceRegistry(),
      ...(real ? { decoratePorts: real.decoratePorts } : {}),
    })
  } finally {
    await real?.close()
  }
}

const entrypoint = process.argv[1]
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  void main()
}
