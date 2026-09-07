# ImportYeti Durable Company Profile Design

**Date:** 2026-09-01
**Status:** Proposed for implementation
**Scope:** Legacy Web customer-search detail flow in `apps/web`; no Agent-runtime activation

## Objective

Use the complete successful ImportYeti company-profile response without repeatedly paying for the same company. Aivoya will persist one sanitized provider response per tenant and company slug, derive a frontend-safe complete profile from that durable record, and render every available company-profile fact in the customer drawer. Yokohama Off Highway Tires America is the acceptance example.

The existing lazy behavior remains: opening a company without a cached profile may make one paid company-profile request. Opening the same company again, including after a Web server restart, reads PostgreSQL and makes no ImportYeti call. A paid refresh is always explicit.

## Current Problem

`GET /api/v1/companies/:slug/trade-detail` currently fetches the ImportYeti company endpoint and immediately reduces its response to eleven summary properties. The implementation:

- keeps the result only in an in-process `Map`;
- loses the cached result when Vite/Web restarts;
- discards identity, aliases, addresses, contact data, websites, HS-code trees, carrier/country facts, trading-partner facts, and unrecognized future fields;
- truncates the supplier table to six rows; and
- can therefore spend another credit to recover information it already received.

The browser must continue to receive normalized, frontend-safe contracts rather than the unfiltered upstream response. The ImportYeti key, request headers, URLs containing credentials, and provider error internals must never be stored or returned.

## Provider Boundary

The design covers the successful response from `GET /v1.0/company/{company}`. ImportYeti documents this as a one-credit company-profile endpoint with a `data` object containing company identity, shipment volume, contacts, HS codes, and trading partners. Fields are optional and vary by company.

Individual bills of lading come from `GET /v1.0/company/{company}/bols`. They are a separate paid dataset and are not fetched by this feature. The drawer may show informational text explaining that separation, but it provides no BOL action.

References:

- <https://docs.importyeti.com/docs/reference/v1.0-company-company>
- <https://data.importyeti.com/>

## Data Model

Add a legacy Web PostgreSQL model and generated migration for a durable provider snapshot. It is not part of the canonical Agent runtime database.

`ImportYetiCompanyProfile` fields:

- `id`: generated stable row identifier;
- `tenantId`: required tenant boundary;
- `slug`: normalized lowercase ImportYeti company slug;
- `profileDataJson`: complete sanitized successful provider `data` object, preserving array order and unknown fields;
- `schemaVersion`: Aivoya normalizer version used when the row was written;
- `requestId`: safe provider request identifier when present;
- `requestCost`: provider-reported cost when present;
- `executionTime`: provider-reported execution duration when present;
- `fetchedAt`: observation time;
- `createdAt` and `updatedAt`.

Constraints and indexes:

- unique `(tenantId, slug)`;
- index `(tenantId, fetchedAt)`;
- every repository read and write requires the actor tenant;
- no cross-tenant fallback or slug-only database lookup.

The persisted profile is the successful response's `data` object after recursive sanitization. Top-level account metadata such as `creditsRemaining` is captured only through the existing provider-balance boundary and is not duplicated in the company-profile table. Sanitization removes credential-like keys such as API keys, authorization values, tokens, cookies, secrets, and request headers. Normal company contact information remains because it is business data intentionally supplied by this endpoint. The provider key is header-only and never enters the payload.

The profile has no automatic time expiry. This prevents background or restart-driven credit consumption. Freshness is shown in the UI. A user-authorized refresh replaces the snapshot atomically after a successful response; a failed refresh keeps the prior snapshot.

## Repository and Fetch Flow

Introduce a small `ImportYetiCompanyProfileRepository` boundary with:

- `getBySlug({ tenantId, slug })`;
- `upsertSuccessfulSnapshot({ tenantId, slug, payload, metadata, fetchedAt })`.

The Prisma implementation uses the Web PostgreSQL client and exact tenant/slug predicates. The in-memory implementation supports unit tests.

The detail flow is:

1. Validate and normalize the slug.
2. Read the durable tenant-scoped snapshot.
3. If found, normalize it with the current schema version and return `cacheState: "durable_hit"`; do not call ImportYeti and record no provider credit.
4. If absent, join an in-process single-flight promise keyed by tenant and slug so simultaneous drawer requests in the current Web process share one provider call.
5. Call ImportYeti once, parse a successful JSON response, sanitize it, and verify that `data` is a plain object.
6. Persist the entire sanitized response before returning it.
7. Derive the frontend contract from the persisted snapshot and return `cacheState: "miss"` with fetch metadata.

The existing in-memory normalized cache is removed or reduced to a read-through optimization that can never bypass the durable repository. Multi-instance distributed request coalescing is outside this local Web-runtime slice; the unique database row prevents duplicate storage, while production multi-instance activation requires a distributed claim/lease before relying on exactly-once paid execution.

An explicit refresh route uses `POST /api/v1/companies/:slug/trade-detail/refresh` with an idempotency key. It never runs from a React effect. The route returns a spend confirmation error unless the request includes `confirmPaidRefresh: true`. The drawer includes a refresh control with a confirmation that states the one-credit company-profile cost. The normal GET never treats age as permission to refetch.

## Frontend-Safe Contract

The API retains the current flat `CompanyTradeDetailDto` summary properties for backward compatibility and adds a provider-specific but sanitized `profile` section; it never returns the raw stored JSON property directly. The profile preserves every useful fact through typed sections plus a generic safe fallback:

- `identity`: title, aliases, country/country code;
- `contacts`: primary and alternate addresses, websites, phone numbers, captured contact information and observation dates;
- `shipmentSummary`: first/most-recent shipment, total shipments, active duration, recent/prior monthly TEU, trend and recency;
- `hsCodes`: complete recursive hierarchy with code, description, total shipments, 12-month shipments, weight and TEU;
- `suppliers`: every supplied supplier/trading-partner row in provider order, with all scalar facts preserved;
- `tradingPartners`: complete provider trading-partner structures when distinct from the supplier table;
- `logistics`: carrier and country breakdowns and other structured logistics facts;
- `additionalFields`: recursively sanitized fields not consumed by the known sections, keyed by their provider field name so schema additions are not silently lost;
- `provenance`: slug, fetched time, request cost, cache state and normalizer schema version.

Known fields are removed from `additionalFields` only after they have been represented losslessly in a typed section. Unknown objects and arrays retain their order and scalar values. The API omits account-level `creditsRemaining` from the company profile; the existing provider-balance endpoint remains the correct UI boundary for that value.

No derived metric may replace an explicit provider fact. Aivoya-derived values such as trend, active years, months since last shipment, or China shipment share are labeled as derived. `UNKNOWN` remains distinct from zero and false.

## Drawer UI

Replace the compact ImportYeti card with an expandable full-profile area that follows the existing bilingual visual language:

1. **贸易概览** — first and latest shipment, total shipments, recent and prior monthly TEU, activity duration, and derived trend/recency.
2. **公司与联系方式** — aliases, addresses, websites, phones and captured contact observations.
3. **商品与 HS Codes** — recursive, collapsible HS-code hierarchy. Each row shows shipments, 12-month shipments, weight, TEU and description when present.
4. **供应商与贸易伙伴** — the full list with no six-row truncation. The section starts collapsed after a reasonable initial viewport and supports “show all”; zero shipments is rendered as `0`, not hidden.
5. **物流与国家分布** — carrier/country and other logistics breakdowns.
6. **其他 ImportYeti 字段** — a readable key/value tree for safe fields that are not recognized by the current typed renderer.
7. **数据来源** — fetched timestamp, cache status, normalizer version and request cost. It clearly says that reopening cached data spends zero credits.

The UI does not render provider JSON as an undifferentiated code dump. Large arrays and trees are collapsed by default, but every value remains reachable. Empty sections are omitted. Missing values are shown as unknown only where a label would otherwise be misleading.

The existing automatic drawer fetch remains for a company with a slug. It reads the durable cache when available. The drawer may explain that shipment-level BOL records are a separate paid dataset, but this implementation includes no BOL-fetch button or BOL API call. Adding a durable, paginated BOL workflow requires a separate approved design.

## Error and Safety Behavior

- A malformed successful provider payload is rejected and not cached.
- Provider 401, 403, 404 and transient failures preserve the existing typed error categories.
- Provider error bodies are not persisted.
- A cache hit remains usable when ImportYeti is unavailable or the account has no credits.
- A failed paid refresh does not overwrite a valid cached profile.
- The route never returns the ImportYeti key, authorization headers, cookies, account balance, or unsanitized error prose.
- React rendering treats provider strings as text; no HTML injection path is introduced.
- Tenant isolation is enforced in repository signatures, Prisma predicates and tests.
- Public/production display remains subject to the ImportYeti commercial agreement and licensed display/retention rights.

## Migration and Compatibility

Create the migration through Prisma tooling; do not hand-edit an applied migration. Migration commands use the migrator URL per `AGENTS.md`. The new table is additive and does not rewrite existing Company, SearchJob, Lead, or evidence rows.

Existing in-memory cached details are not recoverable after deployment because their discarded provider fields were never persisted. The first post-change open of Yokohama therefore makes one authorized one-credit request, persists the complete response, and becomes the durable acceptance fixture. Existing normalized API clients remain compatible because the response retains the current flat summary fields and adds the complete profile sections alongside them.

## Testing Strategy

Implementation follows TDD.

Server and repository tests must prove:

- the first miss performs one provider call, stores the sanitized complete response and returns every known and unknown fact;
- a second request from a newly constructed runtime/repository context reads PostgreSQL and performs zero provider calls;
- simultaneous requests in one process share one paid call;
- tenant B cannot read tenant A's cached slug;
- credential-like fields are removed while ordinary company email and phone data remain;
- malformed or failed responses are not cached;
- all suppliers and recursive HS-code children survive normalization in order;
- explicit zero and false values survive;
- a failed refresh preserves the existing snapshot;
- normal GET never refreshes due to age;
- provider usage records are created only for paid misses or explicit paid refreshes; durable and idempotency hits create no usage row.

UI tests must prove:

- all structured sections render when populated;
- complete suppliers and nested HS codes are reachable;
- unknown safe fields appear in the additional-fields section;
- zero values render visibly;
- cache/freshness/cost messaging is accurate;
- no BOL or refresh request runs merely by opening or expanding a section.

Verification includes focused tests, Web repository integration tests against PostgreSQL, migration validation, changed-file lint, Web typecheck, production build, `git diff --check`, and repository-wide tests with pre-existing failures reported honestly.

## Yokohama Acceptance Run

After implementation and automated verification:

1. Record the current ImportYeti balance without using a paid refresh probe.
2. Confirm no durable Yokohama profile row exists.
3. Open Yokohama once or call its normal detail route once, authorizing exactly one company-profile credit.
4. Verify the response reports a miss, the durable row exists, and all safe provider fields are represented by typed or additional-field sections.
5. Restart/reconstruct the Web runtime.
6. Load Yokohama again and prove a durable hit with no ImportYeti HTTP call and no additional usage credit.
7. Visually verify the complete drawer at `http://127.0.0.1:5173`.

No new discovery search and no BOL endpoint call are part of this acceptance run.

## Non-Goals

- Activating ImportYeti in the canonical Agent worker or qualification runtime.
- Automatically retrieving bills of lading.
- Using provider aggregates as canonical shipment facts without shipment-level provenance.
- Changing lead scores, qualification decisions, campaigns, CRM state or outreach behavior.
- Publishing ImportYeti data publicly before confirming contractual display and retention rights.
- Distributed exactly-once credit claims across multiple production Web instances.

## Success Criteria

- One authorized Yokohama profile call captures and durably retains the complete sanitized company-profile response.
- Every safe field is visible through a structured section or the additional-fields renderer.
- Reopening Yokohama after a server restart spends zero ImportYeti credits.
- No raw credentials, account balance or unsanitized upstream errors reach the browser or database.
- Tenant isolation, explicit paid refresh semantics, backward compatibility and existing search behavior remain intact.
