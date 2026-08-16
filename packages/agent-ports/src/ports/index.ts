import type { PortContractSummary } from '../port-contract.js'

/**
 * Every port whose field contract is frozen.
 *
 * `port-contracts.frozen.json` must stay in exact step with this list — `contract-freeze.test.ts`
 * asserts both directions and re-derives every fingerprint, so a port cannot be added, removed, or
 * quietly reshaped without the freeze record moving with it.
 *
 * A port belongs here only once its field truth source is `recorded`, `official-doc`, or
 * `owner-existing`. Anything still `inferred` is not frozen and stays out of this list.
 */
export const CONTRACTED_PORTS: readonly PortContractSummary[] = []
