# Aivoya GTM readiness checklist

Use this file as the release gate for taking Aivoya to market as a one-stop US customer-acquisition platform for Chinese exporters.

> **Launch rule:** Do not onboard paying customers until every P0 checkbox is complete. P1 is required for a controlled design-partner pilot. P2 can follow after the first repeatable customer outcomes.

## Verified foundations

- [x] ImportYeti, Outscraper, Apollo, ZeroBounce, and OpenAI provider paths exist.
- [x] Real SMTP sending and incremental IMAP synchronization exist.
- [x] LinkedIn search, enrichment, approval, sending, and conversation synchronization are implemented on `agent/inbound-email-unibox`.
- [x] A durable WhatsApp worker and authentication flow are implemented on `agent/native-whatsapp-worker`.
- [x] Email attachment and CRM/scoring work exists on `agent/unibox-outbound-attachments`.
- [x] Prisma/SQLite repositories exist for search leads, email, and channel data.
- [x] The reviewed email, LinkedIn, and search tests pass: 133 tests across 14 files.
- [x] The current main checkout passes TypeScript and the Vite production build.

## P0 — Consolidate one releasable product

- [x] **Create one integration branch.** Start from the current LinkedIn/search branch and preserve all current uncommitted work in an explicit commit.
- [x] **Integrate WhatsApp without deleting LinkedIn.** Resolve the divergent runtime, Prisma, Unibox, settings, and transport changes; retain both channel implementations and their tests.
- [x] **Integrate attachment and CRM/scoring work.** Preserve outbound attachment validation, inbound filtering, CRM identity resolution, evidence-backed scoring, and trackpad scrolling. Unibox attachments and photos work end to end (send, receive, render) for WhatsApp; LinkedIn is inbound-only by decision (receive and render media in the thread — outbound LinkedIn media is not required).
- [x] **Resolve the complete Prisma migration chain.** A clean database must migrate from zero, and a copy of the current development database must migrate without data loss.
- [x] **Run the complete repository test suite.** All tests must pass on the consolidated branch, not only the individual feature branches.
- [x] **Run production validation.** `npm run build` must pass after consolidation, with no TypeScript errors or unresolved conflict markers.

## P0 — Consolidate the server and runtime

- [ ] **Use one public frontend/API origin.** Remove the dead `VITE_API_BASE_URL=http://127.0.0.1:5174` target and use same-origin `/api/v1/*` requests.
- [ ] **Use one main web server.** Stop stale Vite/Next processes and document one canonical local and production port.
- [ ] **Keep workers behind the main API.** The browser talks only to Aivoya; the server talks internally to the LinkedIn helper and WhatsApp worker.
- [ ] **Provide one startup command.** One documented command must start the web/API server and required background services, or clearly report which dependency failed.
- [ ] **Add aggregate health reporting.** One endpoint must report database, email runtime, LinkedIn helper, WhatsApp worker, and provider readiness without exposing credentials.
- [ ] **Fail closed when a channel is unavailable.** The UI must never show “sent” unless the provider or durable worker accepted the message.

## P0 — Make lead discovery trustworthy

- [ ] **Use the evidence-backed opportunity score in live search.** Replace the simple credibility/maturity score with product fit, shipment recency, shipment trend, buyer type, identity, and contactability components.
- [ ] **Add hard qualification gates.** A high total score cannot compensate for an identity mismatch, irrelevant product category, missing decision-maker, or undeliverable email.
- [ ] **Persist stable company identifiers.** Store Google `place_id`, ImportYeti identity, normalized domain, phone, and address evidence.
- [ ] **Strengthen entity resolution.** Cross-check several identifiers instead of selecting only domain, phone, or name/address as a single deduplication key.
- [ ] **Use Outscraper enrichments selectively.** Add Company Website Finder, Company Insights, Domain Contacts, disposable-email checks, and recent reviews only after initial qualification.
- [ ] **Record evidence freshness.** Every score component must expose its provider, captured date, confidence, and expiration policy.
- [ ] **Create a manual-review lane.** Ambiguous company matches and uncertain contacts must not enter automated outreach.
- [ ] **Validate list quality.** Manually label at least 200 results and achieve at least 85% genuine target buyers in the top 100 before selling “qualified leads.”

## P0 — Make outreach real and safe

- [ ] **Generate recipient-language outreach.** US prospects default to concise professional English; replies follow the recipient’s detected language.
- [ ] **Use a concrete offer, not a generic introduction.** Every message must connect verified buyer evidence to one relevant outcome and one low-friction CTA.
- [ ] **Keep human authorization.** First-touch messages, material claims, attachments, and sensitive follow-ups require approval before external sending.
- [ ] **Connect the active LinkedIn account.** The sidecar being online is insufficient; the active database must report a connected account and successful test message.
- [ ] **Validate WhatsApp end to end.** Authenticate a real test account, queue a message, receive provider acceptance, synchronize the reply, and display it once in Unibox.
- [ ] **Validate email end to end.** Send, receive, thread, classify, draft, approve, reply, and confirm attachment handling with a real mailbox.
- [ ] **Enforce channel-specific limits.** Apply daily limits, quiet hours, retries, idempotency, suppression, and provider challenge handling.
- [ ] **Implement unsubscribe and suppression behavior.** A recipient who opts out, hard-bounces, or complains must be excluded from every future campaign.
- [ ] **Complete deliverability setup.** Verify SPF, DKIM, DMARC, sending-domain alignment, mailbox warming, bounce monitoring, and conservative daily ramp-up.
- [ ] **Complete legal review.** Confirm the final workflow, data-provider agreements, privacy disclosures, and US outreach practices with qualified counsel before launch.

## P0 — Replace campaign demos with real operations

- [ ] **Persist campaign creation.** Audience, approved content, channels, timing, steps, and status must come from the database rather than static UI arrays.
- [ ] **Execute real schedules.** Email, LinkedIn, and WhatsApp steps must use durable jobs and resume correctly after a server restart.
- [ ] **Stop sequences on reply.** Any qualified reply must pause remaining automated steps for that contact.
- [ ] **Record real outcomes.** Store sent, delivered, bounced, replied, positive reply, meeting, quote, disqualified, and won events.
- [ ] **Replace demo metrics.** Campaign reach, reply rate, inquiries, and ROI must be computed from stored events.
- [ ] **Connect the learning loop.** Outcomes must be attributable to source, segment, score band, offer, template, step, and channel; initial recalibration remains human-approved.

## P0 — Production, security, and support

- [ ] **Add tenant isolation and authorization.** Every company, contact, lead, campaign, conversation, account, and provider-usage request must be scoped to an authenticated tenant.
- [ ] **Move production data off local SQLite.** Use a backed-up managed database appropriate for concurrent workers and deployments.
- [ ] **Protect credentials.** Keep all provider, SMTP, LinkedIn, and WhatsApp secrets server-side, encrypted at rest, redacted from logs, and rotatable.
- [ ] **Add spend controls.** Set per-tenant and global daily/monthly limits for ImportYeti, Outscraper, Apollo, verification, and OpenAI calls.
- [ ] **Add operational monitoring.** Alert on failed jobs, stopped synchronization, authentication challenges, elevated bounces, provider exhaustion, and worker downtime.
- [ ] **Create backup and recovery procedures.** Test database restore, credential reconnection, stuck-job recovery, and duplicate-send prevention.
- [ ] **Publish only after the release gate passes.** Commit the consolidated branch, verify the intended diff, push it to GitHub, and fast-forward `main` only after all P0 technical checks pass.

## P1 — Prove the market with design partners

- [ ] **Choose one beachhead customer.** Begin with Chinese factories/OEMs already exporting and seeking additional US buyers.
- [ ] **Choose one or two product verticals.** Use categories where ImportYeti shipment evidence and US buyer identity can be verified reliably.
- [ ] **Define the first paid outcome.** Sell a verified-buyer and qualified-conversation workflow, not an undefined promise of “more growth.”
- [ ] **Define the offer boundary.** State what Aivoya provides, what requires seller approval, and what cannot be guaranteed.
- [ ] **Set pilot pricing and limits.** Include seats, searches, enriched contacts, channel volume, AI usage, and provider overages.
- [ ] **Create onboarding inputs.** Collect product catalogue, target buyer types, certifications, MOQ, capacity, lead time, territories, exclusions, and approved claims.
- [ ] **Recruit 5–10 design partners.** Prioritize exporters with a real product, responsive sales owner, existing proof, and permission to use anonymized results.
- [ ] **Run a controlled pilot.** Start with a small verified list and conservative sending volume before expanding.
- [ ] **Review outcomes weekly.** Measure buyer precision, deliverability, positive replies, meetings, quote requests, time saved, and provider cost per qualified conversation.
- [ ] **Capture proof.** Produce at least three credible case studies or documented customer outcomes before broad promotion.

## P1 — Define the operating metrics

- [ ] **Buyer precision:** At least 85 of the top 100 reviewed companies are genuine target buyers.
- [ ] **Identity confidence:** At least 95% of outreach records resolve to the intended company and domain.
- [ ] **Email deliverability:** At least 95% of approved addresses pass verification, with hard bounces below the chosen safety threshold.
- [ ] **Contact relevance:** Track how often the selected person actually owns or influences purchasing.
- [ ] **Positive reply rate:** Separate genuine interest from automatic, negative, unsubscribe, and irrelevant replies.
- [ ] **Meeting and quote conversion:** Attribute each conversion to its source, score, offer, message, and channel sequence.
- [ ] **Economics:** Track provider cost and labor time per qualified lead, positive reply, meeting, quote, and customer win.

## P2 — Scale after repeatability

- [ ] Add self-serve billing, plan limits, invoices, and usage visibility.
- [ ] Add role-based access for owners, sales managers, researchers, and operators.
- [ ] Calibrate ranking models from reviewed outcomes without allowing unreviewed model changes to control sending.
- [ ] Add controlled A/B testing for offers, CTAs, timing, and channels.
- [ ] Build reusable vertical playbooks for proven product categories.
- [ ] Add managed onboarding, templates, training, and customer-support workflows.
- [ ] Add production deployment automation, rollback, staging, and release notes.
- [ ] Expand data sources only when they improve measured precision or conversion enough to justify their cost.

## Immediate execution order

1. Consolidate the three feature branches without losing LinkedIn, WhatsApp, attachments, CRM, or search persistence.
2. Move the browser and API to one origin and eliminate stale local servers.
3. Run the full migration, test, build, and end-to-end channel suite.
4. Replace the live lead score with evidence-backed qualification and hard gates.
5. Replace Chinese US-prospect drafts and static campaign data with real language-aware campaigns and events.
6. Complete production security, deliverability, compliance, monitoring, and recovery gates.
7. Run the narrow design-partner pilot and measure outcomes before broad GTM.

## Evidence used for this checklist

- [`docs/architecture/aivoya-current-system-flow.mmd`](architecture/aivoya-current-system-flow.mmd)
- [`src/server/search-leads-api.ts`](../src/server/search-leads-api.ts)
- [`src/lib/buyer-intelligence/scoring.ts`](../src/lib/buyer-intelligence/scoring.ts)
- [`src/server/email-runtime.ts`](../src/server/email-runtime.ts)
- [`src/server/linkedin-runtime.ts`](../src/server/linkedin-runtime.ts)
- [`src/pages/Inbox.tsx`](../src/pages/Inbox.tsx)
- [`src/components/pages/campaigns/data.ts`](../src/components/pages/campaigns/data.ts)
- [`prisma/schema.prisma`](../prisma/schema.prisma)
- Git branches `agent/inbound-email-unibox`, `agent/native-whatsapp-worker`, and `agent/unibox-outbound-attachments`
