# Search Orchestration V2 Design

## Status and purpose

This design adds a recall-first, evidence-governed search orchestration path
behind the existing Task-3 search experience. Aivoya will query every enabled
discovery source for every eligible search, compile a provider-specific request
from one canonical user intent, consolidate the resulting companies, and then
enrich contacts. It is designed to grow the candidate pool without claiming
that a contact or company has buying intent that the evidence does not support.

The initial release is shadow-only. The existing search UI, public route,
response mapping, displayed ordering, and legacy score remain unchanged.

## Goals

- Treat equivalent user wording as the same search intent. For example,
  `chicago tires` and `tire businesses located in chicago` resolve to the same
  product and geography.
- Submit provider-appropriate requests to all enabled discovery providers:
  OutScraper, ImportYeti, and Apollo Organizations.
- Preserve provider provenance, freshness, request identity, matching basis,
  failures, and usage so results are explainable and auditable.
- Maximize candidate recall while maintaining precision through staged,
  evidence-backed qualification.
- Enrich one resolved company once with Apollo People, then verify emails
  through the existing verification path.
- Preserve the existing Task-3 UI and `/api/v1/search-jobs` behavior until a
  later, explicit activation decision.

## Non-goals

- Changing the current user interface, cards, map markers, filters, drawer,
  result ordering, or displayed legacy scores.
- Changing customer-visible lead eligibility or activating V2 results.
- Calling external providers directly from the browser or exposing credentials.
- Treating an import record as proof that a company or contact is currently
  buying from Aivoya's customer.
- CRM, campaign, enrichment-reveal, or send automation changes.

## Current-state constraints

The active Task-3 route selects a single primary discovery provider, then runs
verification and contact enrichment sequentially. Its response is mapped into
the existing display model by the search UI. Separately, the repository has
canonical discovery evidence, qualification, and provider-execution facilities
that are not yet connected to that route.

The V2 path must bridge these stacks additively. It must not replace the
existing company upsert, UI mapper, or score during shadow operation.

## Chosen approach: compatibility-first shadow bridge

Three approaches were considered:

1. Replace Task-3 discovery in place. This is fastest but risks user-visible
   result, latency, and map-mapping regressions.
2. Run a shadow bridge beside Task-3 while preserving its API contract. This
   permits result-quality, coverage, cost, and provenance comparisons without
   UI changes. **This design chooses this approach.**
3. Build a separate V2 search UI. This conflicts with the requirement to leave
   UI/UX unchanged and is out of scope.

The bridge produces only durable diagnostics and comparison data until an
explicit rollout decision. Legacy output remains the response sent to the
client.

## Architecture

```text
existing query input
  -> canonical intent extraction and validation
  -> deterministic provider plan
      -> OutScraper local-business discovery
      -> ImportYeti trade-company discovery
      -> Apollo Organization discovery
  -> raw evidence + candidate drafts
  -> entity-resolution decision ledger
  -> canonical company pool
  -> Apollo People contact enrichment
  -> existing email verification
  -> shadow quality scoring and provider telemetry
  -> comparison report; legacy response remains unchanged
```

The canonical intent extractor may use an LLM only for constrained structured
extraction. Schema validation, controlled taxonomies, provider selection,
provider request generation, matching, and scoring are deterministic. The raw
user query remains an audit/display field and is never blindly reused as every
provider's query.

### Canonical intent

`SearchIntentV1` is the shared provider-neutral contract:

```ts
type SearchIntentV1 = {
  version: "v1"
  rawQuery: string
  productTerms: string[]
  businessTypes: string[]
  location?: { city?: string; region?: string; country?: string }
  buyerTypes: string[]
  contactRoles: string[]
  radiusMiles?: number
  requestedDisplayLimit: number
  sourcePolicy: "all_enabled_required"
}
```

Canonicalization removes lexical filler and locality phrasing from product
terms, resolves known geography, uses controlled product/business taxonomies,
and records validation warnings rather than inventing values. If LLM extraction
is unavailable or invalid, a deterministic parser produces the same schema
with lower extraction confidence.

### Provider plan and compilers

One intent creates explicit per-provider requests. Every enabled discovery
provider receives a request, its own request fingerprint, and a stated role.

| Provider | Discovery role | Compiler output |
| --- | --- | --- |
| OutScraper | Local business discovery and location verification | Controlled business-category variants plus city/region; no duplicated raw location text |
| ImportYeti | Trade-company discovery and trade-activity evidence | Product/trade terms; locality is a later entity-resolution or verification constraint rather than part of `product_description` |
| Apollo Organizations | B2B organization discovery | Organization keywords/categories, HQ geography, and permitted firmographic filters |
| Apollo People | Contact enrichment after company resolution | Canonical company identifiers/domains plus approved role and seniority filters |
| ZeroBounce or existing verifier | Contact reachability | Resolved candidate email only |

All provider calls are server-side. Discovery runs use bounded concurrency and
`Promise.allSettled`-style independent outcomes: a pending or failed
OutScraper execution must not prevent ImportYeti or Apollo Organization work.
Provider pending, retry, quota, and failure outcomes are persisted as explicit
attempts. A provider failure yields a partial shadow report, not a silent
source switch.

### Two-pass ImportYeti trade research

ImportYeti runs on every eligible search, but it has two bounded passes.

1. **Company discovery:** product/company endpoints contribute product-matched
   importing companies to the shared pool. Product terms and optional HS-code
   prefixes come from the canonical taxonomy. A supplier-country filter is
   applied only when the user or campaign profile explicitly specifies it; it
   must never be an unreported default that silently narrows coverage.
2. **Shipment-history enrichment:** after a company is resolved with sufficient
   identity confidence, retrieve its BOL history. Retrieve an individual BOL
   only if the listing omits fields needed for a high-priority decision. This
   prevents expensive record-level retrieval for raw, duplicate, or ambiguous
   candidates.

Each distinct relevant shipment is evaluated using its provider shipment/BOL
identity, shipment or arrival date, product-match strength, and importer
identity. Weight, quantity, declared value, HS code, route, and supplier facts
are optional observations. Missing fields lower confidence; they never become
zero values or inferred facts.

For each resolved company, V2 persists an evidence-backed trade-activity
snapshot containing the last relevant shipment date, distinct relevant shipment
counts in rolling 30/90/180-day windows, prior-window comparison, trend,
product-match and data-coverage confidence, optional measure trends,
distinct-supplier count, and evidence references. Trade activity is prioritized
only when relevant product evidence, company identity, recency, and sufficient
history support the conclusion. It is a company-level activity signal, never
proof that a named Apollo contact is actively buying today.

### Candidate and evidence handling

Every provider response is converted to immutable raw evidence and
provider-neutral candidate drafts before entity resolution. Each draft keeps:

- provider, operation, request/correlation ID, request fingerprint, licence,
  source URI where permitted, capture/observation/expiry times, and raw payload
  hash;
- normalized facts with evidence references;
- provider confidence, warnings, and fields unavailable from that provider.

Entity resolution is conservative:

1. Auto-merge only on strong owned identifiers: verified domain, provider
   place ID, exact address plus corroborating name, or equivalent evidence.
2. Record weaker name/address/phone similarities as asserted or possible
   duplicate groups with a matching basis; do not silently merge them.
3. Preserve all source hits and aliases on a resolved company.
4. Run Apollo People only once per resolved company identifier/domain under a
   bounded concurrency limit.

The V2 decision ledger does not modify the legacy company-upsert outcome in
shadow mode. It instead compares V2 resolution and legacy results for false
merge, missed-merge, and coverage analysis.

### Accuracy and purchase-likelihood governance

The system separates discovery from qualification and contact fit from buying
intent:

- **Discovered:** plausible candidate from one source.
- **Verified company:** strong identity, location/territory, and product or
  category relevance evidence.
- **Contact-ready:** verified company plus a suitable Apollo contact and
  deliverable contact method where available.
- **High priority:** contact-ready plus strong, fresh, relevant trade/activity
  evidence or other corroborated commercial signals.

Scores are explainable dimensions, not a single unsupported claim:

```text
identity confidence | location match | product relevance | trade activity
contact-role fit    | contact confidence | email verification | freshness
```

ImportYeti evidence may raise company-level trade activity when deterministic
product matching, recency, frequency, and target-territory rules support it.
It does not establish that a particular person is buying now. Active buying
intent remains `UNKNOWN` unless supported by explicit first-party behavior or
an approved third-party intent source.

## Compatibility contract

During every shadow phase:

- `POST /api/v1/search-jobs` retains all existing request and response keys,
  types, cache/idempotency behavior, result order, legacy scores, and result
  mapping semantics.
- `SearchLeadResult` is unchanged for client consumption. Optional V2
  diagnostics, if ever exposed, are additive and ignored by the current UI.
- Task-3 display mapping, result cards, filters, drawer, and map-marker inputs
  remain byte-equivalent for a fixed legacy response fixture.
- A V2 provider error, retry, timeout, or quota event cannot fail or delay the
  legacy search response path.
- Provider credentials remain server-only; logs and telemetry retain no secrets.

## Persistence and telemetry

The implementation will reuse canonical discovery/evidence concepts where
possible and add an append-only sidecar linked to the legacy search job. The
sidecar records provider attempts, raw-evidence identity, normalized draft
counts, resolution decisions, quality components, and comparison deltas.

Per provider attempt records include:

```text
job ID, provider ID, operation, request/correlation ID, request fingerprint,
start/end/duration, outcome, retry/poll state, HTTP/error category,
credit estimate/actual, raw rows, normalized candidates, duplicate disposition,
evidence count, and source identifiers
```

Existing aggregate `ProviderUsage` writes and API remain in place. New detailed
telemetry is append-only and internal during shadow operation.

## Feature flags and rollout

V2 is controlled by server-side flags only:

```text
SEARCH_ORCHESTRATION_V2_SHADOW
SEARCH_ORCHESTRATION_V2_ALL_ENABLED
SEARCH_ORCHESTRATION_V2_TELEMETRY
```

The flags default off. Shadow runs may be sampled and must have independent
provider budgets, cancellation, rate limits, and retry ceilings. A V2 call is
never allowed to consume an unbounded number of provider pages or query
variants.

Promotion requires an explicit later approval after agreed thresholds for
unique-company uplift, false-merge rate, location/product precision,
contact yield, verified-email rate, provider cost, latency, and error rate.

## Implementation slices and swarm ownership

The orchestrator uses high reasoning and owns contracts, architecture choices,
integration, security review, and final test verification. Workers use isolated
worktrees and branches; they do not edit shared orchestration files in parallel.

| Slice | Worker ownership | Boundaries |
| --- | --- | --- |
| Canonical intent | Worker 1 | Shared contract, parser, provider compilers, exact-phrase fixtures |
| Parallel discovery | Worker 2 | Provider registry/ports, request planning, all-settled execution, ImportYeti two-pass requests, retry/idempotency tests |
| Evidence and telemetry | Worker 3 | Shipment normalization/window metrics, evidence sidecar, duplicate-decision ledger, shadow score/telemetry, compatibility fixtures |
| Integration | Orchestrator | Legacy route bridge, Apollo People sequencing, flags, reviews, regression verification |

All slices must be reviewed against the compatibility contract before merge.

## Test strategy

### Canonical intent and compiler tests

- The two Chicago tire phrasings produce identical canonical product/location,
  provider set, provider request payloads, and semantic cache identity.
- Provider requests never contain duplicated raw locality or unsupported
  provider-specific syntax.
- Invalid LLM output falls back deterministically and is auditable.

### Orchestration tests

- All enabled discovery calls begin independently; completion ordering does not
  alter canonical output.
- OutScraper pending still allows ImportYeti and Apollo Organization execution.
- One provider failure yields a complete outcome ledger and partial shadow
  report, without duplicate calls or legacy-result impact.
- Retry/poll/idempotency keys include the provider identity.

### Evidence, entity, and accuracy tests

- Strong identifiers merge; weak name/phone/platform matches create reviewable
  possible-duplicate groups instead of false merges.
- Every computed score component links to evidence; stale, missing, conflicted,
  and unsupported claims remain `UNKNOWN` rather than false.
- Import evidence changes trade activity only when deterministic product and
  freshness rules pass; rolling-window calculations use distinct BOLs and
  never imply a contact's present buying intent.
- A supplier-country filter is absent unless explicitly requested; a detailed
  BOL lookup runs only after confident company resolution and is budgeted.
- One resolved company produces at most one bounded Apollo People enrichment
  request per configured identity strategy.

### Compatibility and regression tests

- Existing legacy API fixtures retain keys, types, order, score values, and
  display mapper outputs.
- Map-marker and drawer view-model inputs remain unchanged.
- UI snapshots for the current search list and drawer are identical with V2
  flags off and with shadow diagnostics present.
- Provider telemetry reconciles raw rows through resolved candidates while
  preserving existing aggregate usage behavior.

## Risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Higher provider cost from all-source calls | Per-provider budgets, controlled variant expansion, recorded credit usage, shadow sampling, explicit promotion thresholds |
| Slower external providers | Independent asynchronous execution; shadow work cannot delay legacy response |
| False entity merges | Strong-identifier auto-merge only; ambiguous groups retained and measured |
| LLM extraction inconsistency | Strict schema, deterministic validation/fallback, versioned prompts and fixtures |
| UI regression | Immutable legacy contract and mapper snapshot tests; no V2 UI reads in shadow mode |
| Unsupported buying-intent claim | Separate evidence-backed trade activity, contact fit, and active-intent states |

## Acceptance criteria for ending shadow mode

V2 must demonstrate, for a representative reviewed query set, that it:

1. increases or maintains unique qualified-company coverage;
2. does not exceed the agreed false-merge, wrong-location, or wrong-product
   thresholds;
3. retains provider-level provenance and deterministic audit records;
4. has acceptable cost, latency, retry, and error characteristics;
5. leaves the existing UI and response contract unchanged; and
6. is explicitly approved for customer-visible activation.
