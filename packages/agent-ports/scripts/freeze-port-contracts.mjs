#!/usr/bin/env node
/**
 * Regenerates src/ports/port-contracts.frozen.json from the live port definitions.
 *
 * Run it deliberately, never as part of a test or build. The whole value of the frozen record is
 * that it does not move on its own: if a field contract changed, the freeze test fails, a human
 * decides whether the change is intended, and only then is this script run and its diff committed.
 * Auto-regenerating would turn the guard into a rubber stamp.
 *
 *   npm run freeze --workspace @aivoya/agent-ports
 */
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONTRACTED_PORTS, computePortContractFingerprint } from '../dist/index.js'

/**
 * Where each port's field names and types came from, in the goal's provenance order:
 * recorded > official-doc > owner-existing > inferred. `inferred` may not be the sole basis for a
 * port passing its gate, so a port carrying it must not be in CONTRACTED_PORTS at all.
 */
const FIELD_TRUTH_SOURCES = {
  'lead.read': 'owner-existing',
  'outreach.send': 'official-doc',
  'product.read-evidence': 'owner-existing',
}

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = path.join(packageRoot, 'src', 'ports', 'port-contracts.frozen.json')

const ports = [...CONTRACTED_PORTS]
  .sort((left, right) => (left.portId < right.portId ? -1 : left.portId > right.portId ? 1 : 0))
  .map((port) => {
    const fieldTruthSource = FIELD_TRUTH_SOURCES[port.portId]
    if (!fieldTruthSource) {
      throw new Error(`no field truth source recorded for ${port.portId}; refusing to freeze it`)
    }
    if (fieldTruthSource === 'inferred') {
      throw new Error(`${port.portId} is still inferred and must not be frozen`)
    }
    return {
      portId: port.portId,
      requestVersion: port.requestVersion,
      responseVersion: port.responseVersion,
      fieldTruthSource,
      contractFingerprint: computePortContractFingerprint(port),
    }
  })

await writeFile(target, `${JSON.stringify({ schemaVersion: 1, ports }, null, 2)}\n`, 'utf8')
process.stdout.write(`froze ${ports.length} port contracts -> ${path.relative(packageRoot, target)}\n`)
for (const port of ports) {
  process.stdout.write(`  ${port.portId}  ${port.fieldTruthSource}  ${port.contractFingerprint}\n`)
}
