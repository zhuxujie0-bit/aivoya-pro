# Unibox CRM-Lite Scoring and Sales-Mail Filtering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Track every checkbox and review each task before continuing.

**Goal:** Import only sales-relevant email into Unibox, connect accepted conversations to persistent CRM-lite records, publish evidence-backed ratings, and make Customer 360, quote tasks, filtering recovery, and lead assignment functional.

**Architecture:** A classify-first inbound pipeline applies deterministic rules and a strict structured-LLM fallback before creating conversations. Accepted mail passes through safe identity resolution and queued hybrid scoring; uncertain mail creates a review-only conversation; excluded mail creates only a lightweight ingest/classification audit record. Prisma-backed APIs expose Lead 360 data, workspace membership, quote tasks, assignments, score history, category filtering, and filtered-mail recovery without redesigning the current UI.

**Tech stack:** TypeScript 5.9, React 19, Vite 7, Prisma 7 with SQLite/libSQL, Mailparser, OpenAI Responses API with strict JSON Schema, Zod 4, Vitest 4, React Testing Library, Tailwind CSS.

## Non-negotiable constraints

- Preserve the current Unibox layout, attachment flow, local scroll regions, `min-h-0`, and `data-lenis-prevent` behavior.
- Do not add, remove, move, restyle, or relabel visible UI elements. No new tabs, banners, dialogs, Settings sections, or navigation patterns are authorized in this phase.
- Frontend edits are limited to data correctness, regression tests, and wiring an existing control where the action requires no new user input or interaction pattern.
- Only `customer_buyer`, `qualified_prospect`, and `uncertain` appear in Unibox.
- `marketing_newsletter`, `personal_internal`, `transactional_system`, `out_of_office`, `bounce`, and `spam_phishing` are excluded from the working queue.
- Excluded mail creates no `Conversation`, `Message`, `Lead`, score, or AI draft.
- Uncertain mail creates no Lead, score, AI draft, or send action until a human promotes it.
- Never delete, move, flag, or mark source mailbox messages.
- Keep filtered metadata for 30 days only; recovery refetches the original mailbox UID.
- Route accepted categories at confidence `>= 0.80`, excluded categories at `>= 0.95`, and all failures/conflicts to uncertain.
- The LLM extracts cited semantic signals only. It never chooses final gauge values, routes, or conversion probability.
- Missing scores are nullable/pending, never silently rendered as zero. Conversion remains `待校准` until outcome calibration exists.
- Scope every repository/API operation to tenant/workspace and retain the current human authorization step for outbound mail.
- Use TDD: write the failing test, verify the failure, add the minimum implementation, rerun, then commit.

## Task 1: Add the durable schema and test harness

**Files:**

- Modify: `prisma/schema.prisma`, `package.json`, lockfile
- Create: `prisma/migrations/20260730154000_unibox_crm_scoring_filtering/migration.sql`
- Create: `src/server/unibox-crm-schema-migration.test.ts`

- [ ] Write a migration test that creates a legacy database, applies the migration, and asserts all new tables, columns, indexes, foreign keys, and nullable defaults.
- [ ] Add `EmailIngest`, `EmailClassificationDecision`, `EmailClassificationOverride`, `CompanyDomain`, `LeadSemanticAnalysis`, `LeadScoreSnapshot`, `LeadScoreJob`, `WorkspaceMember`, `AssignmentHistory`, and `QuoteTask`.
- [ ] Add classification/linkage fields to `Conversation`; ownership and current-score cache fields to `Lead`; verification fields to `Contact`/`Company` without breaking legacy rows.
- [ ] Add a tenant-scoped unique ingest identity for mailbox account + UID validity + UID, and indexes for category, retention, lead, job state, and owner lookups.
- [ ] Install React Testing Library, `user-event`, and `jsdom`; generate Prisma; run the migration test and existing schema tests.
- [ ] Commit: `feat: add Unibox CRM filtering schema`.

## Task 2: Normalize safe classification metadata and deterministic rules

**Files:**

- Modify: `src/server/email/inbound-email.ts` and its tests
- Create: `src/server/email/sales-mail-types.ts`
- Create: `src/server/email/sales-mail-rules.ts` and `.test.ts`

- [ ] First test parsing of normalized sender, subject, message IDs, reply references, and an explicit allow-list of `List-ID`, `List-Unsubscribe`, `Precedence`, `Auto-Submitted`, delivery-status, and campaign headers.
- [ ] Define the nine categories and a typed rule result containing category, confidence, reason codes, evidence references, and rule version.
- [ ] Test rule precedence: bounce, spam/phishing, OOO, internal, protected sales linkage, newsletter, transactional, campaign reply, then semantic fallback.
- [ ] Ensure an existing contact/campaign/thread match cannot be excluded by a weak bulk heuristic alone.
- [ ] Run focused parser/rule tests and commit: `feat: add deterministic sales mail rules`.

## Task 3: Add strict semantic classification and deterministic routing

**Files:**

- Create: `src/server/ai/sales-mail-ai.ts` and `.test.ts`
- Create: `src/server/email/sales-mail-router.ts` and `.test.ts`

- [ ] Write schema-contract tests for category, confidence, reasons, language, buying signals, automation signals, classifier version, and cited evidence IDs.
- [ ] Treat email content as untrusted data; reject citations outside the supplied evidence allow-list and malformed/out-of-range output.
- [ ] Test prompt injection, multilingual buyer intent, newsletters disguised as replies, ambiguous personal mail, timeout, and malformed JSON.
- [ ] Test exact boundaries `0.799`, `0.800`, `0.949`, and `0.950`; the deterministic router—not the model—applies thresholds.
- [ ] Route model unavailability, conflicts, and low confidence to `uncertain`.
- [ ] Commit: `feat: classify ambiguous sales mail safely`.

## Task 4: Persist decisions before conversations and support recovery

**Files:**

- Create: `src/server/email/email-classification-repository.ts`
- Create: `src/server/email/email-classification-prisma-repository.ts` and `.test.ts`
- Modify: inbound repository and tests

- [ ] Test idempotent ingest reservation by mailbox identity/UID and durable duplicate handling even when no `Message` exists.
- [ ] Persist one immutable decision per classification attempt plus manual overrides; store only sender, subject, timestamps, UID locator, category, confidence, reason/evidence codes, and versions for excluded mail.
- [ ] Prove excluded decisions create no conversation/message/lead and expire after 30 days.
- [ ] Implement restore as a queued exact-UID refetch followed by a manual `uncertain` override; do not store or reconstruct filtered bodies.
- [ ] Replace message-only dedupe checks with `findProcessed` semantics.
- [ ] Commit: `feat: persist recoverable email filtering decisions`.

## Task 5: Resolve CRM identities without unsafe merges

**Files:**

- Create: `src/server/crm/email-identity-resolution.ts` and `.test.ts`
- Create: `src/server/crm/crm-prisma-repository.ts` and `.test.ts`
- Modify: inbound repository linkage

- [ ] Test resolution order: exact normalized Contact email, existing conversation/campaign linkage, verified company domain, then new unverified Company/Contact/Lead.
- [ ] Treat duplicate exact-email matches, public email domains, conflicting domains, and multiple candidates as ambiguity—not `findFirst` winners.
- [ ] Persist `Conversation.leadId` only after a unique scoped match; expose possible matches for human review without merging.
- [ ] Create domain verification records and avoid inferring verified identity from an email signature alone.
- [ ] Commit: `feat: link accepted email to CRM leads safely`.

## Task 6: Extract cited buying signals and compute versioned hybrid scores

**Files:**

- Create: `src/server/ai/lead-semantic-analysis.ts` and `.test.ts`
- Create: `src/server/crm/lead-scoring.ts` and `.test.ts`
- Create: `src/server/crm/lead-score-prisma-repository.ts` and `.test.ts`

- [ ] Test strict semantic output: bounded signal strength/confidence, polarity, reason, and allow-listed message/evidence references.
- [ ] Test deterministic credibility from identity/evidence, maturity from cited semantic/behavioral signals, and priority from versioned arithmetic.
- [ ] Use the initial priority formula `0.35*credibility + 0.40*maturity + 0.10*icpFit + 0.10*urgency + 0.05*engagement - compliancePenalty`, clamped to 0–100.
- [ ] Persist immutable score snapshots, semantic analyses, missing-data warnings, model/prompt/rule versions, trigger, evidence, and an idempotent debounced score job.
- [ ] Support partial deterministic scores when AI is unavailable; retain the last good snapshot on failure and leave unsupported dimensions null/pending.
- [ ] Keep conversion probability null with state `uncalibrated` until CRM outcomes can calibrate it.
- [ ] Commit: `feat: add evidence-backed lead scoring`.

## Task 7: Orchestrate the classify-first inbound pipeline

**Files:**

- Create: `src/server/email/sales-email-processing.ts` and `.test.ts`
- Modify: inbound sync, inbound AI/draft services, runtime wiring, and their tests

- [ ] Test the complete matrix: excluded -> audit only; uncertain -> review conversation/message only; accepted -> identity, conversation/message, lead linkage, score job, then draft eligibility.
- [ ] Move classification before all conversation/message persistence and AI drafting.
- [ ] Keep OOO side effects limited to already-linked campaign scheduling; never create a new CRM record.
- [ ] Make retries idempotent across fetch, classification, persistence, scoring, and draft generation.
- [ ] Return sync counts for accepted, uncertain, excluded, duplicate, and failed messages.
- [ ] Commit: `feat: process inbound email through sales routing`.

## Task 8: Expose category, filter-log, restore, and reclassification APIs

**Files:**

- Modify: inbound API/runtime/repository and tests
- Modify: `src/lib/inbox-client.ts` and tests
- Create: `src/lib/filter-log-client.ts` and `.test.ts`

- [ ] Add tenant-scoped `GET /api/v1/conversations?category=...` with counts for accepted categories and uncertain.
- [ ] Add paginated `GET /api/v1/email-classifications/filtered` with category/query filters and no message body.
- [ ] Add `POST /api/v1/email-classifications/:ingestId/restore` and return `202` while UID refetch is pending.
- [ ] Add `PUT /api/v1/conversations/:id/sales-category`; promotion from uncertain creates/resolves the CRM identity and queues scoring, while demotion records an override safely.
- [ ] Include `salesCategory`, classification confidence, `leadId`, nullable score fields, and conversion calibration state in DTOs; never alias classifier confidence to deal probability.
- [ ] Test tenant isolation, ownership, missing/expired UID, conflicts, and stable error contracts.
- [ ] Commit: `feat: expose sales mail review APIs`.

## Task 9: Expose CRM 360, team, quote-task, assignment, and rescore APIs

**Files:**

- Create: `src/server/crm/crm-api.ts` and `.test.ts`
- Create: `src/server/crm/crm-runtime.ts` and `.test.ts`
- Create: `src/lib/crm/client.ts` and `.test.ts`
- Modify: CRM repository and `vite.config.ts`

- [ ] Add `GET /api/v1/leads/:leadId/customer-360` with scoped identity, conversations, score history/evidence, stage, owner, tasks, quotes, and touches.
- [ ] Add `GET/POST /api/v1/workspace-members`; provision persisted members instead of hard-coding a colleague.
- [ ] Add transactional `POST /api/v1/leads/:leadId/quote-tasks` and `PUT /api/v1/leads/:leadId/owner`, including assignment history.
- [ ] Add idempotent `POST /api/v1/leads/:leadId/rescore`.
- [ ] Test validation, not-found, conflict, transaction rollback, tenant leakage, and safe response DTOs.
- [ ] Commit: `feat: add CRM-lite action APIs`.

## Task 10: Preserve the Unibox UI while correcting live data behavior

**Files:**

- Modify: Inbox data/live adapters and tests
- Modify only if required for correctness: existing `Inbox`, `MessageThread`, and `CustomerPanel` tests

- [ ] Keep the current visible filters and layout unchanged; category selection remains an API capability until a separate UI change is approved.
- [ ] Enforce uncertain restrictions in API/live-data behavior without adding a banner, controls, or changing the composer UI.
- [ ] Stop mapping missing scores to numeric zero and stop mapping classifier confidence to conversion probability; use existing empty/pending rendering behavior without restyling it.
- [ ] Preserve the current DOM hierarchy and trackpad scrolling with existing local `overflow-y-auto`, `min-h-0`, and `data-lenis-prevent` regions.
- [ ] Add regression tests that snapshot/compare visible labels and controls and exercise wheel containment and the existing attachment composer.
- [ ] Commit: `fix: connect accurate Unibox data without UI changes`.

## Task 11: Connect existing CRM actions without introducing UI changes

**Files:**

- Modify only where the existing presentation supports it: `App`, `Inbox`, `MessageThread`, `CustomerPanel`, `TeamSection`, and their tests

- [ ] Keep every existing label, button, panel, route presentation, spacing, and interaction pattern unchanged.
- [ ] Where an existing action already supplies all required input, replace its mock/toast-only handler with the persisted API and report success only after commit.
- [ ] Do not invent a teammate, select the first member automatically, or add an assignee/quote dialog. Leave actions requiring missing user input unwired until a separate UI change is approved.
- [ ] Remove hard-coded production member data from the data layer without changing Team Settings presentation.
- [ ] Add regression tests for unchanged visible UI and for any safe existing-control persistence wiring.
- [ ] Commit: `fix: connect supported CRM actions without UI changes`.

## Task 12: Verify filtered-mail recovery without adding a Settings view

**Files:**

- Modify: filter-log API/client tests only

- [ ] Keep the existing Settings navigation and page unchanged; do not add `过滤记录` or any recovery control.
- [ ] Verify the metadata-only API/client supports sender, subject, received time, category, confidence, reasons, filters, pagination, and restore state for future use.
- [ ] Verify restore remains pending until UID refetch succeeds and missing/expired source UID returns a clear recoverability error.
- [ ] Verify no body, raw headers, credentials, or attachment contents reach the endpoint/client.
- [ ] Commit: `test: verify filtered email recovery contracts`.

## Task 13: Backfill safely, retain minimally, and verify end-to-end

**Files:**

- Create: `src/server/email/unibox-backfill.ts` and `.test.ts`
- Modify: email runtime/startup wiring

- [ ] Build a resumable, cursor-based backfill capped at 50 rows per batch; classify before hiding any legacy conversation and preserve valid finite legacy scores only.
- [ ] Add 30-day classification-log retention and safe orphan/job cleanup without touching source mail.
- [ ] Test restart, duplicate, partial failure, legacy null/zero score behavior, and rollback boundaries.
- [ ] Run `npm test`, `npm run build`, scoped ESLint on changed files, and `git diff --check`.
- [ ] Manually verify newsletter exclusion, customer/prospect import, uncertain backend restrictions, UID recovery, supported existing CRM actions, accurate score/conversion data, unchanged visible UI, trackpad scrolling, and attachments.
- [ ] Commit: `feat: complete Unibox CRM filtering rollout`.

## Execution checkpoints

- After Tasks 1–4: schema and classification decisions are durable, but keep the new routing behind a feature flag.
- After Tasks 5–7: run a shadow sync that records decisions without changing current Unibox visibility; review labeled samples before enabling routing.
- After Tasks 8–12: enable UI/API per workspace, preserving the old behavior as rollback until manual verification passes.
- After Task 13: enable the bounded backfill and retention job; monitor accepted/uncertain/excluded ratios, classifier failures, restore failures, and scoring-job latency.
