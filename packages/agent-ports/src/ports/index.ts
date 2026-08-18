import type { PortContractSummary } from '../port-contract.js'
import { contentGeneratePort } from './content-generate.port.js'
import { leadReadPort } from './lead-read.port.js'
import { outreachSendPort } from './outreach-send.port.js'
import { productReadEvidencePort } from './product-read-evidence.port.js'

export * from './content-generate.port.js'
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

/**
 * Defined and usable, but NOT frozen: `contentGeneratePort` is deliberately absent from the list
 * above.
 *
 * Its field truth source is still `inferred`. The request and response shapes were derived from the
 * Agent's stated DoD rather than from a recorded generation, a vendor document, or an existing
 * Owner adapter — and the goal's provenance ladder puts `inferred` below all three, with the rule
 * that it may not be the sole basis for a port passing its gate. `freeze-port-contracts.mjs`
 * enforces exactly that and refuses to freeze it.
 *
 * That is the freeze gate working, not a gap to route around. It becomes freezable once a real
 * generation is recorded and the recorded fields are compared against these, at which point the
 * source becomes `recorded` and it joins the list.
 */
export const UNFROZEN_PORTS: readonly PortContractSummary[] = [contentGeneratePort]
