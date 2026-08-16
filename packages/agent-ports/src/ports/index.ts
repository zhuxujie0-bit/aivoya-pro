import type { PortContractSummary } from '../port-contract.js'
import { leadReadPort } from './lead-read.port.js'
import { outreachSendPort } from './outreach-send.port.js'
import { productReadEvidencePort } from './product-read-evidence.port.js'

export * from './lead-read.port.js'
export * from './outreach-send.port.js'
export * from './product-read-evidence.port.js'

/**
 * Every port whose field contract is frozen.
 *
 * `port-contracts.frozen.json` must stay in exact step with this list — `contract-freeze.test.ts`
 * asserts both directions and re-derives every fingerprint, so a port cannot be added, removed, or
 * quietly reshaped without the freeze record moving with it. Regenerate the record with
 * `npm run freeze --workspace @aivoya/agent-ports` and commit the diff; an unexplained diff there
 * is exactly the signal it exists to produce.
 *
 * A port belongs here only once its field truth source is `recorded`, `official-doc`, or
 * `owner-existing`. Anything still `inferred` is not frozen and stays out of this list.
 */
export const CONTRACTED_PORTS: readonly PortContractSummary[] = [
  leadReadPort,
  outreachSendPort,
  productReadEvidencePort,
]
