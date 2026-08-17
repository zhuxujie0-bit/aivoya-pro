# Task 1 report — Zhibi deterministic content binder and revision kernel

Status: `DONE_WITH_CONCERNS`

## Changed paths

- `packages/buyer-qualification/src/zhibi-content.ts`
- `packages/buyer-qualification/src/zhibi-content.test.ts`
- `packages/buyer-qualification/src/index.ts`
- `packages/agent-contracts/contracts/zhibi-content.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/{draft-outreach-message,draft-inbox-reply,revise-content}/{input.schema.json,output.schema.json,fixtures/success.json}`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`

## RED evidence

1. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts` initially failed with `Cannot find module './zhibi-content.js'`.
2. Revision test then failed exactly because `result.artifact?.structuralDiff` was `undefined`.
3. Public export test then failed with `composeZhibiContent is not a function`.
4. Agent-contracts semantic poison test initially failed because deleting a Zhibi `artifact_type` still validated.
5. Source-lineage closure test failed because `ev-source` was absent from output evidence closure.
6. Audience-only binding test failed because changing the audience changed `contentFingerprint`.

## GREEN evidence

- Focused core: `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts` — 3 passed.
- Focused core typecheck: `npm run typecheck --workspace @aivoya/buyer-qualification` — passed.
- Agent-contracts tests: `npm run test --workspace @aivoya/agent-contracts -- validate-agent-contracts.test.mjs` — 28 passed.
- Agent-contract validator: `npm run validate --workspace @aivoya/agent-contracts` — validated 8 agents, 24 skills, 48 fixtures.
- Full typecheck: `npm run typecheck` — passed.
- Full build: `npm run build` — passed.
- `git diff --check` — passed.

## Contract decisions

- The public schemas make all three Zhibi inputs typed and provider-neutral, with strict content intent, claim bundle, ingress-specific controls, and no arbitrary data fields.
- Completed outputs require a full immutable content artifact and exactly one pending `shouheng/validate-claims` handoff.
- The pure core has no network, provider, database, worker, API, UI, environment, random, or wall-clock access. `asOf` is caller supplied.
- Rendered text is solely ordered versioned blocks. Claims must be current, supported, approved, text-exact, and fully same-tenant evidence-closed. Source lineage and authorization evidence are included in the same closure.
- Content fingerprints cover renderable content; native fingerprints additionally bind audience/address, schedule, attachments, predecessor, artifact type, version and caller `asOf`.
- Revisions fence authenticated predecessor-bound feedback, stop no-op revisions, increment the version once, emit a structural diff and invalidate supplied review IDs.

## Self-review and fixes

- Found source-lineage evidence omitted from closure; added required source evidence IDs and included them in canonical closure/fingerprint inputs.
- Found audience binding incorrectly affected content fingerprint; split content and native fingerprint inputs and covered the distinction with a RED/GREEN test.
- AJV strict-mode errors in initial schema conditionals were corrected by adding explicit object/array types.

## Remaining concerns

- `npm test` was run but has two environment/repository-baseline failures outside this slice: Docker is unavailable (`spawn docker ENOENT`) and the security smoke reports `SECURITY_BASE_REF_INVALID` in this isolated worktree. All focused Zhibi and agent-contract tests passed.
- Full lint exited with eight existing Web warnings for unused eslint-disable directives; no lint errors and no Zhibi lint findings.
- No commit, push, PR, database migration, provider call, network call, send, schedule, or production activation occurred.

## Fix round 1/5 — independent review C2/I6 correction

Status: `DONE_WITH_CONCERNS`

### Review findings closed

- C1: revision now recomputes exact predecessor content/native/artifact identity and tenant/logical scope; feedback additionally binds the predecessor subject fingerprint; feedback and review-history fingerprints, tenant, evidence sets and predecessor native identity are validated in runtime and public semantics.
- C2: `stopped` and `failed` schemas force diagnostic-only data, empty evidence and empty handoffs. Each completed Skill is bound to its exact artifact/schema type; revision requires the structural diff. The three Skill contracts now declare deterministic binding, `allowed_tools: []`, zero fixture tool calls and no model/prompt dependency.
- I1: intent, audience, claim-bundle, content and native fingerprints are recomputed. Artifacts now carry and natively bind `intent_ref`, `claim_bundle_ref` and authorization evidence, in addition to audience, address, schedule, attachment, template, renderer, source, predecessor and inbox bindings.
- I2: runtime and public validation require exact input/output Foundation evidence closure, unique IDs, full same-tenant refs, valid kinds/sources/timestamps/confidence and instant-based expiry. Only actually used claims contribute claim evidence and claim source closure.
- I3: inbox requires full conversation, trigger and trusted reply-intent lineage; their tenant/evidence/fingerprints and optional human identity pair are validated. Raw inbound remains untrusted and unrendered; its body hash, embedded-directive state and ignored marker are native-bound.
- I4: public/runtime artifact fields now match for intent, bundle, authorization, citations, inbox and revision bindings. Public semantic validation recomputes audience/content/native/artifact identity and rejects duplicate logical IDs.
- I5: structural diff is derived from content, audience, schedule, full attachment bindings, template, renderer, source lineage, authorization evidence, claim bundle and claim additions/removals. Changed binding entries carry explicit old/new hashes; exact no-op, hidden tracking, prohibited content and audience expansion remain stopped gates.
- I6: declared set duplicates fail closed rather than being silently deduplicated; canonical set ordering uses UTF-16 comparison; ordered render text remains byte-exact; claim/evidence expiry uses parsed instants rather than string comparison.
- I7: focused runtime coverage is now 40 tests, including a named 3 Skills x 4 terminal-state matrix, fingerprint/binding matrix, tamper cases, input-reordering byte identity, injection, exact evidence, revision diff and status-gate cases. Public validator coverage is 44 tests including semantic poison and contract parity.

### Changed paths in this round

- `packages/buyer-qualification/src/zhibi-content.ts`
- `packages/buyer-qualification/src/zhibi-content.test.ts`
- `packages/buyer-qualification/src/index.ts`
- `packages/agent-contracts/contracts/zhibi-content.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/draft-outreach-message/SKILL.md`
- `packages/agent-contracts/agents/zhibi/skills/draft-outreach-message/{input.schema.json,output.schema.json,fixtures/success.json,fixtures/stop.json}`
- `packages/agent-contracts/agents/zhibi/skills/draft-inbox-reply/SKILL.md`
- `packages/agent-contracts/agents/zhibi/skills/draft-inbox-reply/{input.schema.json,output.schema.json,fixtures/success.json,fixtures/stop.json}`
- `packages/agent-contracts/agents/zhibi/skills/revise-content/SKILL.md`
- `packages/agent-contracts/agents/zhibi/skills/revise-content/{input.schema.json,output.schema.json,fixtures/success.json,fixtures/stop.json}`
- `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`

No forbidden Portable Runtime, database, Prisma schema/migration, Provider, Worker, API, UI, campaign, CRM, review-token, Feishu or send path was changed.

### RED evidence

All new behavior was introduced through focused failing tests before implementation. Representative exact runs:

1. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts` — 21 tests, 6 failed at the start of this correction round; valid revision cases returned `failed` because feedback subject binding was inconsistent and binding diff output was missing.
2. `node --test --test-name-pattern="publishes old and new hashes" packages/agent-contracts/test/validate-agent-contracts.test.mjs` — 1 failed: public `changed_binding_hashes.type` was `undefined` instead of `array`.
3. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts -t "claim bundle identity"` — 1 failed with missing `claimBundleRef`.
4. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts -t "terminal artifact"` — 12-state matrix ran with 3 failures because all `needs_review` paths projected zero relevant evidence.
5. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts -t "complete Foundation evidence shape"` — invalid evidence kind/expiry incorrectly returned `completed`.
6. `node --test --test-name-pattern="rejects duplicate logical IDs" packages/agent-contracts/test/validate-agent-contracts.test.mjs` — duplicate logical IDs were not reported.
7. Revision and inbox public semantic REDs failed to report predecessor/feedback/history and conversation/trigger/reply-intent lineage mismatches.
8. Native-binding REDs failed for missing `intentRef`, `claimBundleRef`, authorization parity and non-claim block citations.
9. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts -t "immutable lineage bindings"` — template-only material revision incorrectly returned `stopped`.
10. `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts -t "UNKNOWN, NOT_APPROVED"` — `NOT_APPROVED` incorrectly returned `needs_review` instead of `stopped`.
11. Deterministic contract REDs showed success fixtures declaring one tool call and all three Skill files declaring read/generate/revise tools.
12. Unused-claim projection RED showed a larger bundle failing because an unused claim's source/evidence was incorrectly forced into the rendered closure.

### GREEN verification

- `npm run test --workspace @aivoya/buyer-qualification -- zhibi-content.test.ts` — 40/40 passed.
- `npm run lint --workspace @aivoya/buyer-qualification` — passed with zero findings.
- `npm run typecheck --workspace @aivoya/buyer-qualification` — passed.
- `npm run test --workspace @aivoya/agent-contracts -- validate-agent-contracts.test.mjs` — 44/44 passed.
- `npm run validate --workspace @aivoya/agent-contracts` — validated 8 agents, 24 skills and 48 fixtures.
- `npm run typecheck` — passed across all workspaces.
- `npm run lint` — completed with zero errors; eight pre-existing Web unused-disable warnings remain outside this slice.
- `npm run build` — passed across all workspaces, including Prisma generation, TypeScript and Vite production build.
- `npm test` — root script suite reported 160/162 passing before the workspace phase; the two known environment/baseline failures are listed below. Focused buyer and complete agent-contract suites passed separately after the final edits.
- `git diff --check` — passed.
- JSON parse scan (`jq empty` over shared Zhibi schema, all Skill schemas and fixtures) — passed.
- Binary/NUL proxy scan (`git diff --numstat HEAD`) — every changed file reported numeric text line counts; no binary entry.
- Secret signature scan — no matches.
- Static side-effect scan for network, environment, wall-clock, randomness, Prisma/database, queue/timer and process APIs — no matches in the production core/validator. The only time construction is deterministic validation of caller-supplied timestamps.

### Contract decisions added in this round

- `needs_review` retains the exact relevant evidence closure; `stopped` and `failed` always erase evidence, artifact and handoff projections.
- Native identity includes explicit intent and approved-claim-bundle references. Content identity remains restricted to renderable channel/language/subject/body/blocks/used claims, so non-rendering binding changes leave content identity stable but change native identity.
- Citation IDs are the canonical union of evidence IDs attached to rendered blocks, not only evidence belonging to claim blocks.
- A broader approved bundle is allowed, but only used claims, their sources and their evidence enter the rendered artifact closure. The whole bundle identity still affects native identity.
- The pure revision core derives structural changes but cannot prove latest logical head; locked compare-and-swap remains the frozen later PostgreSQL gate.

### Self-review findings and fixes

- Found a hidden runtime/public mismatch: runtime spread authorization evidence into the native body without declaring it in the artifact interface or public schema. Added the explicit field, public parity checks and fixtures.
- Found intent and claim-bundle identities were validated on input but not carried into output native identity. Added immutable refs and tamper/binding coverage.
- Found relevant evidence was dropped on `needs_review`. Moved exact evidence validation ahead of business gates and preserved evidence only for review outcomes.
- Found source-lineage validation and evidence projection included unused claims. Restricted both to used claims while native-binding the full bundle fingerprint.
- Found structural no-op detection considered only body/audience/schedule/attachments. Added template, renderer, source, authorization and claim-bundle binding changes with old/new hashes.
- Found nested runtime enum/hash/pair formats could be bypassed by untyped callers. Added runtime validation for evidence, claims, attachments, inbox bindings, feedback and review history.
- Found Skill prose and fixture telemetry still implied generation/model/tool behavior. Rewrote the three contracts as deterministic binders and made tool/model/prompt independence explicit.

### Remaining concerns

- Root `npm test` still reports two failures outside writable scope: Docker is unavailable (`spawn docker ENOENT`) and the isolated worktree security smoke cannot resolve its expected base (`SECURITY_BASE_REF_INVALID`). These are unchanged from the original report.
- Full lint has eight existing Web warnings for unused eslint-disable directives; there are zero lint errors and zero Zhibi findings.
- Latest-head concurrency protection is intentionally not claimed; it belongs to the later PostgreSQL append-only `ContentVersionStore` CAS/row-lock gate.
- No commit, push, PR, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.

## Fix round 4/5 — independent review C1/I1 correction

Status: `DONE_WITH_CONCERNS`

### Review findings closed

- C1: `revision_receipt` now carries the complete canonical predecessor artifact, not another same-source checksum. Public semantic validation independently recomputes the predecessor content fingerprint, native fingerprint and content-addressed artifact ID; exact-binds tenant, logical content, version, subject, intent, prior feedback/history and every `predecessor_ref` identity; derives the canonical predecessor snapshot from that artifact; and only then derives the structural diff. A coordinated attacker who edits the published snapshot, refreshes its fingerprint and structural diff, and re-signs the current native/artifact identity is rejected because the independently verifiable predecessor artifact remains unchanged.
- I1: public `needs_review` validation now requires the normalized input and reproduces the deterministic runtime gate order. It derives the exact diagnostic reason and evidence projection for source freshness, outreach qualification, recipient/channel verification, trusted reply intent, the first used unknown claim, or conflicting revision feedback; it also binds tenant and `as_of`. Mirroring an unrelated but otherwise valid same-tenant Foundation ref into both `data.evidence_ids` and the envelope is rejected.
- Runtime/public parity: revision runtime receipts carry the exact predecessor artifact used by the pure core. Recipient/channel review evidence is projected from the actual failing binding dimensions instead of an unconditional audience-only fallback. The shared schema and revision success fixture publish the same complete predecessor representation.

### Changed paths in this round

- `packages/buyer-qualification/src/zhibi-content.ts`
- `packages/buyer-qualification/src/zhibi-content.test.ts`
- `packages/agent-contracts/contracts/zhibi-content.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/revise-content/fixtures/success.json`
- `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`

No Portable Runtime, database/Prisma schema or migration, Provider, Worker, API, UI, campaign, CRM, review-token, Feishu or send path was changed.

### RED evidence

1. `PATH=/opt/homebrew/opt/node@24/bin:$PATH node --test --test-name-pattern='validates full same-tenant Foundation evidence|rejects a coordinated predecessor snapshot' packages/agent-contracts/test/validate-agent-contracts.test.mjs` — 0/2 passed, 2/2 failed. The mirrored unrelated same-tenant evidence was accepted after both output projections were updated, and the coordinated predecessor snapshot/diff/current-identity resign did not produce `revision predecessor receipt mismatch`.
2. After requiring the complete predecessor in the public schema, the focused contract suite failed closed because the revision success fixture had no `predecessor_artifact`; this was resolved by publishing a real canonical content artifact and regenerating every dependent predecessor, feedback, history, diff, native and artifact identity rather than weakening the schema.
3. The first runtime parity assertion failed because it compared the embedded predecessor to a newly produced revision rather than to the actual `changed.predecessor` input. The assertion was corrected without changing implementation semantics and then passed.

### GREEN verification

- Coordinated C1/I1 probes: `node --test --test-name-pattern='validates full same-tenant Foundation evidence|rejects a coordinated predecessor snapshot' ...` — 2/2 passed.
- Runtime focused suite: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test --workspace @aivoya/buyer-qualification -- --run src/zhibi-content.test.ts` — 46/46 passed.
- Agent-contract suite: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test --workspace @aivoya/agent-contracts` — 54/54 passed.
- Agent validator: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run validate --workspace @aivoya/agent-contracts` — validated 8 agents, 24 skills and 48 fixtures.
- Full typecheck: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run typecheck` — passed across all workspaces; database workspace also completed Prisma Client generation.
- Full lint: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run lint` — zero errors and zero Zhibi findings; the same eight pre-existing Web unused-disable warnings remain outside the slice.
- Full build: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run build` — passed, including Prisma generation, all TypeScript builds and Vite production build.
- Root tests: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test` — 160/162 script tests passed before the workspace phase; the only failures remain Docker absence (`spawn docker ENOENT`) and isolated-worktree security base resolution (`SECURITY_BASE_REF_INVALID`). Relevant workspace suites were run separately and passed after the final edits.
- `git diff --check`, JSON parse, numeric `git diff --numstat` NUL/binary proxy, secret-signature scan, writable-scope scan and static network/environment/wall-clock/randomness/Prisma/queue side-effect scan — passed.

### Contract decisions and self-review

- The complete predecessor artifact is immutable lineage data, not an authorization token and not a second caller-controlled self-hash. Its own content-addressed identity is recomputed before it can anchor the receipt.
- Structural diff derivation uses the snapshot reconstructed from the verified predecessor artifact. The separately published snapshot remains an exact receipt projection, so any divergence is itself an integrity failure.
- Diagnostic validation derives the actual first reachable review gate from normalized input instead of selecting evidence based on the caller-provided reason code. Both the reason and evidence must match that derived gate.
- A revision of a prior revision may carry a finite nested predecessor chain. This intentionally favors fully independently verifiable lineage in the pure/public artifact; latest-head concurrency fencing remains the later PostgreSQL CAS/row-lock gate.

### Remaining concerns

- Root `npm test` remains blocked outside writable scope by Docker absence and `SECURITY_BASE_REF_INVALID`; the two known failures are unchanged.
- Full lint retains eight existing Web warnings, with zero errors and zero Zhibi findings.
- Latest-head concurrency protection remains intentionally deferred to the PostgreSQL `ContentVersionStore` gate.
- No commit, push, PR, install, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.

## Fix round 3/5 — independent review C1/I2 correction

Status: `DONE_WITH_CONCERNS`

### Review findings closed

- A: `needs_review` diagnostics now carry deterministic `evidenceIds/evidence_ids`. Runtime derives only gate-relevant refs: source-state reviews use the affected source refs, unknown claim approval uses that claim's refs, inbox intent ambiguity uses trusted-intent refs, feedback conflicts use feedback refs, and outreach recipient/channel/qualification ambiguity uses the explicit audience/channel authorization binding. Public validation requires exact set equality between diagnostic evidence IDs and the Foundation evidence envelope, rejecting unrelated same-tenant additions.
- B: public completed revisions now require authenticated, non-conflicting feedback and reject Unicode-normalized, case-insensitive exact hidden-tracking/prohibited-content reasons even when the attacker recomputes feedback/native/artifact hashes. A strict native-bound `revision_receipt` carries the complete canonical review history and a predecessor structural snapshot. Its separate snapshot fingerprint is bound in `predecessor_ref`; the validator independently recomputes the history fingerprint, every changed field, every old/new binding hash, claim additions/removals and invalidated review IDs. Unknown fields such as `made_up_field`, forged history fingerprints and coordinated predecessor-snapshot edits are rejected.

### Changed paths in this round

- `packages/buyer-qualification/src/zhibi-content.ts`
- `packages/buyer-qualification/src/zhibi-content.test.ts`
- `packages/agent-contracts/contracts/zhibi-content.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/{draft-outreach-message,draft-inbox-reply,revise-content}/output.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/{draft-outreach-message,draft-inbox-reply,revise-content}/fixtures/success.json`
- `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`

No forbidden Portable Runtime, database/Prisma schema or migration, Provider, Worker, API, UI, campaign, CRM, review-token, Feishu or send path was changed.

### RED evidence

1. Runtime focused RED (`needs-review diagnostic|native-binds complete`) — 2/2 failed: outreach ambiguity returned the full five-ID closure rather than only `ev-auth`, and the artifact had no `revisionReceipt.reviewHistory`.
2. Public focused RED (`validates full same-tenant Foundation evidence|non-actionable or prohibited|independently derives`) — 3/3 failed: unrelated same-tenant review evidence was accepted; completed unauthenticated/conflicting/hidden/prohibited feedback was accepted after coordinated rehash; `made_up_field` was accepted and a coordinated arbitrary history fingerprint was not independently rejected.
3. During receipt integration, the full public suite correctly exposed stale fixture native identities. After refreshing them, it exposed a deliberately inconsistent placeholder history/snapshot; those were replaced with canonical, independently derived values rather than weakening validation.

### GREEN verification

- Runtime focused suite: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test --workspace @aivoya/buyer-qualification -- --run src/zhibi-content.test.ts` — 46/46 passed.
- Agent-contract suite: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test --workspace @aivoya/agent-contracts` — 53/53 passed.
- Agent validator: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run validate --workspace @aivoya/agent-contracts` — validated 8 agents, 24 skills and 48 fixtures.
- Full typecheck: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run typecheck` — passed.
- Full lint: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run lint` — zero errors; the same eight pre-existing Web unused-disable warnings remain outside the slice.
- Full build: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run build` — passed.
- Root tests: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test` — 160/162 script tests passed before workspace phase; only the two unchanged environment/baseline failures below occurred.
- Final reviewer-probe rerun: `node --test --test-name-pattern='independently derives' ...` — passed, including coordinated snapshot tamper.
- `git diff --check`, JSON parse scan, numeric `git diff --numstat`, secret scan and static side-effect scan — passed.

### Contract decisions and self-review

- The diagnostic evidence projection is intentionally narrower than the already-validated full input closure: it answers which immutable refs justify the review state, while the input closure still proves all supplied dependencies were exact and valid.
- `revision_receipt` is not an authority token. It is canonical data whose review-history and predecessor-snapshot hashes are independently recomputed and whose content is included in the artifact native fingerprint.
- Full structural derivation compares semantic values directly and rejects any missing or extra changed field; it does not use a whitelist of three identity entries or accept caller-shaped changed-field sets.
- Found that a receipt snapshot could be coordinated with the claimed diff unless it had a stable predecessor-bound identity. Added `predecessor_ref.snapshot_fingerprint` and an explicit coordinated snapshot tamper probe.
- Found identity changes should appear only after a material content/binding/claim change, matching runtime no-op semantics. Public derivation implements the same two-stage rule.

### Remaining concerns

- Root `npm test` remains blocked outside writable scope by Docker absence (`spawn docker ENOENT`) and isolated-worktree security base resolution (`SECURITY_BASE_REF_INVALID`).
- Full lint retains eight existing Web unused-disable warnings, with zero errors and zero Zhibi findings.
- Latest-head concurrency fencing remains the explicitly deferred PostgreSQL CAS/row-lock gate.
- Independent adversarial re-review is still required before acceptance. No commit, push, PR, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.

## Fix round 2/5 — independent review 0C/3I correction

Status: `DONE_WITH_CONCERNS`

### Review findings closed

- A: public `needs_review` now carries caller `as_of` and validates a nonempty, duplicate-free, full same-tenant Foundation evidence projection, including strict real-calendar timestamps and expiry at that instant. Completed artifacts require exact equality between the envelope, artifact evidence IDs and the union of every referenced authorization/render/source/claim/inbox/binding/feedback/review-history evidence ID; mirrored extras are rejected. Runtime and public artifacts expose explicit audience/channel/schedule/template/attachment/predecessor evidence bindings.
- B: revisions now native-bind the complete canonical feedback object, review-history fingerprint/evidence/review IDs, and predecessor subject/intent/feedback/review-history identities. Public semantics recompute feedback identity, fence it to predecessor identity, derive invalidated IDs exactly from the bound history review IDs, and require old/new intent/feedback/history diff hashes. Structural diff includes full render-block metadata, so a block-ID-only edit is material. Hidden-tracking/prohibited-content matching is Unicode-normalized, case-insensitive and anchored to bounded reason values, avoiding substring false positives.
- C: runtime version increment uses `BigInt` over an unbounded positive-decimal string; public schemas have the same unbounded form and public semantics enforce exact predecessor `+1` with arbitrary precision.

### Changed paths in this round

- `packages/buyer-qualification/src/zhibi-content.ts`
- `packages/buyer-qualification/src/zhibi-content.test.ts`
- `packages/agent-contracts/contracts/zhibi-content.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/revise-content/input.schema.json`
- `packages/agent-contracts/agents/zhibi/skills/revise-content/fixtures/success.json`
- `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`

No forbidden Portable Runtime, database/Prisma schema or migration, Provider, Worker, API, UI, campaign, CRM, review-token, Feishu or send path was changed.

### RED evidence

Each correction was first exercised by a real failing focused test:

1. Runtime round-2 probe run: 45 tests with five expected failures — missing `bindingEvidence`, missing `revisionBinding`, missing `render_blocks` diff, uppercase `HIDDEN_TRACKING` incorrectly completed, and a 400-digit version became `content/Infinity`.
2. `npm test --workspace @aivoya/buyer-qualification -- --run src/zhibi-content.test.ts -t "native-binds complete"` — failed because `reviewHistoryEvidenceIds` was absent from revision identity.
3. Public probe run for binding-evidence reordering, revision identity diff and revision-history evidence — 3/3 failed: binding arrays were order-sensitive, identity diff poisoning was accepted, and the schema omitted history evidence.
4. Needs-review semantic probes failed because an impossible `2026-02-31` Foundation timestamp, duplicate evidence IDs and an evidence ref expired before caller `as_of` were accepted.
5. Public feedback poison failed because output feedback tenant/full fingerprint were not recomputed and predecessor-fenced.
6. Public version poison failed because `content/3` was accepted over predecessor `content/1`; the companion 400-digit exact `+1` case defines the arbitrary-precision positive path.
7. Feedback-bound probe failed because public `reasons.items.maxLength` was absent.

### GREEN verification

- Runtime focused suite: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test --workspace @aivoya/buyer-qualification -- --run src/zhibi-content.test.ts` — 45/45 passed.
- Buyer typecheck/lint: `npm run typecheck --workspace @aivoya/buyer-qualification` and `npm run lint --workspace @aivoya/buyer-qualification` — passed with zero findings.
- Agent-contract suite: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test --workspace @aivoya/agent-contracts` — 51/51 passed.
- Agent validator: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run validate --workspace @aivoya/agent-contracts` — validated 8 agents, 24 skills and 48 fixtures.
- Full typecheck: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run typecheck` — passed.
- Full lint: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run lint` — zero errors; the same eight pre-existing Web unused-disable warnings remain outside the slice.
- Full build: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm run build` — passed, including Prisma generation, all TypeScript builds and Vite.
- Root tests: `PATH=/opt/homebrew/opt/node@24/bin:$PATH npm test` — 160/162 script tests passed before workspace phase; only the two unchanged environment/baseline failures below occurred.
- `git diff --check` — passed.
- JSON parse scan over the shared Zhibi schema and all three Skill input/output schemas and fixtures — passed.
- `git diff --numstat HEAD` — every changed file reported numeric text counts; no binary/NUL entry.
- Secret-signature scan — no matches.
- Static production-boundary scan for network, environment, wall-clock, randomness, Prisma/database, queue publication, send/schedule/dispatch — no matches. Caller-supplied timestamp parsing and pure `BigInt` arithmetic are deterministic.

### Contract decisions added in this round

- `binding_evidence` is an explicit typed six-part closure. The first five bindings are always nonempty; revision predecessor evidence is additionally nonempty by conditional schema/runtime validation.
- Revision output carries the history fingerprint plus canonical evidence and review-ID projections. `invalidated_review_ids` is checked for exact equality against that bound review-ID projection, rather than trusting two independently supplied lists.
- `predecessor_ref` carries the predecessor subject, intent, feedback and review-history fingerprints required to validate both sides of identity changes without embedding the predecessor artifact twice.
- Identity changes are recorded only after a genuinely material content/binding change exists, preserving the no-op revision gate while still publishing deterministic identity changes for every accepted revision.
- Public and runtime version arithmetic never converts the decimal component through `Number` and therefore cannot round or emit scientific notation.

### Self-review findings and fixes

- Found that projecting only a history fingerprint left review evidence orphaned in the exact output closure. Added bound history evidence IDs and included them in closure validation.
- Found that comparing invalidated IDs to another caller-shaped invalidated list was circular. Added the canonical history review-ID projection and derive/check both copies against it.
- Found that old identity hashes were not available in public output, so `changed_binding_hashes.old_hash` could not be verified. Extended the predecessor ref with the exact old identities and validated both old and new hashes.
- Found public feedback was native-hashed but not independently recomputed. Added complete fingerprint and predecessor scope checks.
- Found public version syntax was unbounded but revision `+1` semantics were not enforced. Added arbitrary-precision semantic validation.
- Found `Date.parse` alone accepts normalized impossible dates. Added the same strict calendar validation used by runtime.
- Found duplicate review-history evidence can legitimately occur across distinct reviews; retained duplicate rejection inside each declared review evidence set while canonically unioning the output history evidence projection.

### Remaining concerns

- Root `npm test` remains blocked outside writable scope by Docker absence (`spawn docker ENOENT`) and isolated-worktree security base resolution (`SECURITY_BASE_REF_INVALID`). These are unchanged; focused and complete relevant suites were rerun after the final edit.
- Full lint still reports eight existing Web unused-disable warnings, with zero errors and zero Zhibi findings.
- Latest-head concurrency fencing remains the explicitly deferred PostgreSQL CAS/row-lock gate.
- No commit, push, PR, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.

## Fix round 5/5 — final C1/I1 paired-input correction

Status: `DONE_WITH_CONCERNS`

### Final findings closed

- C1: completed public revisions now fail closed without the paired normalized original input. The validator strictly parses the original input predecessor, feedback and review history against the shared Zhibi schema; requires canonical deep equality between the original predecessor and `revision_receipt.predecessor_artifact`; exact-binds the published feedback and history to their original input values; and derives the predecessor snapshot/ref and structural diff only from those trusted input objects. Coordinated replacement and re-signing of every output-side predecessor artifact/snapshot/ref/feedback/history/diff/current identity field is rejected while the original input remains unchanged.
- I1: every official Zhibi output fixture now has a same-name normalized input under `fixtures/inputs/`. `validateAgentContracts` requires an exact paired input file set, validates each input with its Skill schema and Zhibi input semantics, and passes the parsed input to `validateZhibiOutputSemantics`. Completed fixture intent/bundle/native identities were refreshed from the checked-in inputs; the revise fixture is bound to the independent outreach predecessor input.
- Matrix closure: runtime retains the named 3 Skills x 4 terminal-state matrix, while public tests now compile all shared/Skill schemas and prove semantic acceptance for the same 12 states. Completed revise additionally proves exact original-predecessor binding.

### Changed paths in this round

- `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- `packages/agent-contracts/agents/zhibi/skills/{draft-outreach-message,draft-inbox-reply,revise-content}/fixtures/success.json`
- `packages/agent-contracts/agents/zhibi/skills/{draft-outreach-message,draft-inbox-reply,revise-content}/fixtures/inputs/{success.json,stop.json}`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`

No Portable Runtime, database/Prisma schema or migration, Provider, Worker, API, UI, campaign, CRM, review-token, Feishu or send path was changed.

### RED evidence

1. Node 24 focused C1 run (`original normalized input|fully resigned output-side`) — 0/2 passed, 2/2 failed. A completed revision without normalized input did not fail closed, and a coordinated attacker could replace and re-sign the complete output-owned predecessor chain while the original input remained unchanged.
2. After C1 was made fail-closed but before paired loading was implemented, the official validator failed exactly with `completed revision normalized input required; revision predecessor receipt mismatch; structural diff derivation mismatch` for `zhibi/revise-content/success.json`.

### GREEN verification

- Final C1/I1 focused probes — 4/4 passed, including missing input, fully coordinated output-side predecessor re-sign, paired fixture enforcement and the public 12-state matrix.
- Zhibi runtime focused suite — 46/46 passed.
- Full buyer-qualification suite — 238/238 passed across 22 files.
- Full agent-contract suite — 58/58 passed.
- Official Agent validator — validated 8 agents, 24 skills and 48 output fixtures, each Zhibi output with its paired input.
- Full typecheck — passed across all workspaces, including Prisma Client generation.
- Full lint — zero errors and zero Zhibi findings; eight unchanged Web unused-disable warnings remain.
- Full build — passed across all workspaces, including Prisma generation, TypeScript and Vite.
- Root `npm test` — 160/162 script tests passed before the workspace phase; the only failures remain the two unchanged environment/baseline blockers below.
- `git diff --check`, Zhibi JSON parse, NUL scan, secret-signature scan, forbidden-import scan and static network/environment/wall-clock/randomness/database/queue/send/schedule side-effect scan — passed.

### Contract decisions and self-review

- The paired input is the authority for predecessor, feedback and review history; the receipt remains a projection, never an authority or another self hash.
- Canonical equality preserves ordered render blocks while normalizing only declared set-like fields with UTF-16 code-unit ordering.
- Input pairing does not increase the global output fixture count: `success.json` and `stop.json` remain official outputs, and their exact input counterparts live in a non-output `fixtures/inputs/` directory.
- Self-review moved all trusted revision checks outside the optional structural-diff branch so direct public validation cannot bypass original-input binding by omitting the diff before schema validation.

### Remaining concerns

- Root `npm test` remains blocked outside writable scope by Docker absence (`spawn docker ENOENT`) and isolated-worktree security base resolution (`SECURITY_BASE_REF_INVALID`).
- Full lint retains eight existing Web warnings, with zero errors and zero Zhibi findings.
- Latest-head concurrency protection remains intentionally deferred to the PostgreSQL `ContentVersionStore` gate.
- No commit, push, PR, install, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.

## Fix round 5/5 — final acceptance C1/I1/I2/M1 correction

Status: `DONE_WITH_CONCERNS`

### Final acceptance findings closed

- C1: every completed public artifact is now reconstructed independently from its paired normalized input and compared by canonical deep equality. The projection covers tenant/as-of, replacement intent and claim-bundle refs, render blocks/body/claims, audience/schedule/attachments/template, source lineage, authorization and binding evidence, inbox binding, revision predecessor/feedback/history/receipt/diff, content version and both content/native identities. Drafts are forced to `content/1`; revisions use the paired replacement intent/bundle and trusted original predecessor.
- I1: all terminal states now pass through the paired-input gate. The validator derives exact status and reason from input integrity and business gates before status-specific checks, so a completed-compatible input cannot be relabeled stopped or failed. The 3 Skills x 4 statuses public matrix now uses genuine stopped gates and a genuine failed content-intent fingerprint failure.
- I2: the camelCase runtime now rejects unknown properties at the Skill top level and in every parsed nested contract object, including intent/audience/source/block/claim/binding/inbox/feedback/history and recursively embedded predecessor receipts, snapshots and diffs.
- M1: `review-working-tree.diff` was regenerated from the current aggregate source/contract/fixture worktree, including the six checked-in paired normalized input fixtures that are untracked relative to the task baseline.

### RED evidence

1. Runtime exact-key probe (`unknown .* camelCase`) — 0/6 passed, 6/6 failed as expected: unknown top-level, intent, render-block, claim, feedback and review-history fields all returned `completed` before the parser was tightened.
2. Public projection/status probes (`coordinated completed-output projection|paired inputs derive completed`) — 0/2 passed, 2/2 failed as expected. Coordinated output-only intent/bundle/body/version changes with refreshed content/native/artifact identities were accepted, and completed-compatible inputs could be paired with stopped/failed outputs.
3. Runtime parse-order probe (`strict-parses nested revision objects before`) — 0/1 passed, 1/1 failed as expected: an unknown feedback field was skipped when an earlier source-state review gate returned first.

### GREEN verification

- Public focused C1/I1 probes — 2/2 passed across all three Skills and every coordinated mutation in each test loop.
- Runtime exact-key focused probes — 7/7 passed, including parse-before-business-gate ordering.
- Zhibi runtime focused suite — 53/53 passed.
- Full buyer-qualification suite — 245/245 passed across 22 files.
- Full agent-contract suite — 60/60 passed.
- Official Agent validator — validated 8 agents, 24 skills and 48 output fixtures with matching paired normalized Zhibi inputs.
- Full typecheck — passed across all workspaces, including Prisma Client generation.
- Full lint — zero errors and zero Zhibi findings; the same eight pre-existing Web unused-disable warnings remain.
- Full build — passed across all workspaces, including Prisma generation, TypeScript and Vite.
- `git diff --check`, 19-file Zhibi JSON parse, numeric diff/NUL scan, secret-signature scan, forbidden-import scan and static network/environment/wall-clock/randomness/database/queue/send side-effect scan — passed.

### Contract decisions and self-review

- A caller-provided terminal reason never selects its own gate. Input integrity is evaluated first, followed by the same deterministic business/claim/revision ordering as runtime; output status and reason must equal the derived result.
- The completed artifact comparison is input-authoritative. Output hashes remain independently recomputed, but they cannot authorize an output-only replacement because the full expected artifact and envelope are derived from the unchanged paired input.
- Exact-key parsing rejects additions while retaining schema-declared optional fields. Required values continue to be enforced by the existing runtime validation gates.
- No additional self hash was introduced. Revision trust still originates from the paired predecessor artifact and its existing content-addressed native identity.

### Remaining concerns

- Root `npm test` retains the previously documented environment/baseline blockers: Docker absence (`spawn docker ENOENT`) and isolated-worktree security base resolution (`SECURITY_BASE_REF_INVALID`). The complete affected buyer and agent-contract suites pass after the final edits.
- Full lint retains eight existing Web warnings, with zero errors and zero Zhibi findings.
- Latest-head concurrency protection remains intentionally deferred to the PostgreSQL `ContentVersionStore` gate.
- No commit, push, PR, install, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.

## Post-round-5 bounded I1 correction — canonical paired evidence set

Status: `DONE_PENDING_INDEPENDENT_REVIEW`

### Scope and correction

- This correction addresses only the remaining completed-evidence comparison issue. It does not claim final acceptance authority.
- Completed paired projection now compares `normalizedInput.evidence_refs` and `output.evidence_refs` through a dedicated evidence-set canonicalizer: each complete `AgentEvidenceRef` is sorted by `id` using explicit UTF-16 code-unit string comparison, then canonical deep-compared.
- Input and output may independently reorder the same evidence refs without changing semantics. Any change to evidence content, tenant or another ref field still fails with `completed evidence input projection mismatch`.
- The generic canonical deep-equality helper and all other root-array ordering remain unchanged; arbitrary arrays were not made order-insensitive.

### RED evidence

- Node 24 focused test `compares completed paired evidence as a canonical full-ref set` failed before the implementation at the independently reordered input case: expected no semantic errors, received `completed evidence input projection mismatch`.
- The fixture used two complete valid evidence refs and independently exercised input reorder and output reorder, rather than relying on a one-element degenerate case.

### GREEN verification

- Focused canonical evidence-set test — 1/1 passed. Same-order, input-only reorder and output-only reorder pass; `claim`, `tenant_id` and `confidence` drift each fail with the exact projection-mismatch diagnostic.
- Full agent-contract suite — 61/61 passed.
- Official Agent validator — validated 8 agents, 24 skills and 48 fixtures.
- Full buyer-qualification suite — 245/245 passed across 22 files.
- Full typecheck — passed across all workspaces.
- Full lint — zero errors and zero Zhibi findings; the same eight pre-existing Web unused-disable warnings remain.
- Full build — passed across all workspaces.
- Root `npm test` — 160/162 script tests passed; the only failures remain the existing environment/baseline blockers `spawn docker ENOENT` and `SECURITY_BASE_REF_INVALID`.
- `git diff --check`, 19-file Zhibi JSON parse, NUL/binary proxy scan and static Provider/network/environment/wall-clock/randomness/database/queue/send scan — passed.

### Changed paths in this correction

- `packages/agent-contracts/scripts/validate-agent-contracts.mjs`
- `packages/agent-contracts/test/validate-agent-contracts.test.mjs`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`
- `.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/review-working-tree.diff`

No commit, push, PR, install, migration, database/provider/network call, send, schedule, campaign/CRM mutation, review-token action or production activation occurred.
