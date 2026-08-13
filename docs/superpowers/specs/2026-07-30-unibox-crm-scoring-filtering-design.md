# Unibox CRM-Lite Scoring and Sales-Mail Filtering Design

**Date:** 2026-07-30
**Status:** Approved for implementation planning

## Objective

Turn Unibox into a sales-focused workspace that:

- imports only customer/buyer, qualified-prospect, and uncertain conversations;
- keeps newsletters, marketing, personal/internal, spam, transactional, bounce, and out-of-office mail out of the working queue;
- matches accepted conversations to a lightweight CRM record;
- produces automatic, evidence-backed ratings instead of zero defaults or unsupported LLM numbers; and
- makes Customer 360, quote creation, and ownership transfer perform real persisted actions.

The source mailbox remains the system of record for excluded email. Aivoya does not delete, move, or mark source messages as spam.

## Product Boundaries

### In scope

- Sales-mail classification during IMAP synchronization.
- Sales-only Unibox tabs and counts.
- A recoverable filtering audit log.
- Contact/company/lead identity resolution.
- Automatic hybrid scoring with history and evidence.
- A separate conversion estimate distinct from model confidence.
- Functional Customer 360, quote-task creation, and teammate assignment.
- Reclassification and rescoring after meaningful events.

### Out of scope

- A general-purpose email client.
- Deleting or moving messages in the connected mailbox.
- Full marketing automation or help-desk ticketing.
- Automatic sending without the existing human authorization step.
- External CRM synchronization in this phase.

## Approaches Considered

### Rules-only scoring and filtering

Deterministic and inexpensive, but too weak for multilingual buying intent, objections, referrals, and ambiguous first-contact messages.

### LLM-only scoring and filtering

Good semantic understanding, but unstable and difficult to audit if the model is allowed to produce unsupported final values.

### Hybrid rules plus structured LLM analysis

Selected approach. Deterministic evidence handles identity, headers, verification, engagement, and score arithmetic. The LLM extracts structured semantic signals and must cite message or evidence identifiers. This provides nuance without allowing the model to invent opaque ratings.

## Classification Model

Every newly fetched inbound message is assigned one category:

| Category | Imported to Unibox | Creates CRM record | AI reply allowed |
| --- | --- | --- | --- |
| `customer_buyer` | Yes | Yes | Human-authorized draft |
| `qualified_prospect` | Yes | Yes | Human-authorized draft |
| `uncertain` | Yes, in review tab | No | No |
| `marketing_newsletter` | No | No | No |
| `personal_internal` | No | No | No |
| `transactional_system` | No | No | No |
| `out_of_office` | No | No new record | No |
| `bounce` | No | No | No |
| `spam_phishing` | No | No | No |

### Stage 1: deterministic pre-classification

Inspect normalized sender data and safe message metadata:

- `List-ID`, `List-Unsubscribe`, bulk/list precedence, and auto-submitted headers;
- delivery-status and bounce markers;
- known newsletter/marketing sender patterns;
- no-reply and system sender patterns;
- same-tenant domains and configured internal addresses;
- existing Contact, Lead, campaign-recipient, and conversation matches; and
- reply-chain linkage to outbound Aivoya messages.

High-confidence deterministic outcomes bypass the LLM. Existing customer or campaign-reply matches are never rejected by a weak bulk heuristic alone.

### Stage 2: structured LLM classification

Ambiguous messages are classified with a strict schema containing:

- category;
- confidence from 0 to 1;
- concise reasons;
- cited message facts;
- detected language;
- buying signals;
- negative or automation signals; and
- classifier/model version.

The classifier receives only the minimum required message/thread context. Prompt injection inside an email is treated as untrusted content and cannot alter system classification rules.

### Routing thresholds

- Customer/buyer or qualified-prospect confidence at or above 0.80: import automatically.
- Excluded-category confidence at or above 0.95: filtering log only.
- Results below the applicable threshold or with conflicting signals: route to `uncertain`.
- Classifier unavailable: route to `uncertain`; never silently discard.

Thresholds are configuration values with conservative defaults and can be recalibrated from labeled production samples.

An out-of-office classification may pause/reschedule an already-linked campaign recipient and store its return date, but it does not create a new Unibox conversation or CRM record.

## Unibox Information Architecture

The existing Unibox layout remains intact. Its channel filter row gains sales-mail tabs:

- `全部有效`: customer/buyer, qualified prospect, and uncertain.
- `客户/买家`.
- `合格潜客`.
- `待判断`.

Excluded categories do not appear as conversations. Settings gains a `过滤记录` view containing lightweight audit entries for 30 days:

- sender;
- subject;
- received time;
- assigned category;
- confidence and reasons; and
- `恢复到待判断` action.

Restoring an entry creates an uncertain conversation and records a manual override. The source mailbox message is never deleted.

## Identity Resolution and CRM-Lite Records

Accepted conversations resolve identity in this order:

1. Exact normalized Contact email.
2. Existing conversation or campaign-recipient linkage.
3. Verified company-domain match.
4. Normalized company/contact hints from the signature and message context.
5. Create an unverified Company, Contact, and Lead when no safe match exists.

Ambiguous matches do not merge automatically. They remain unverified and expose the possible match for human review.

The current `Company`, `Contact`, and `Lead` tables remain the CRM core. New relations/records add:

- conversation-to-lead linkage;
- lead owner assignment;
- quote tasks;
- classification decisions and manual overrides; and
- versioned score snapshots.

## Hybrid Rating System

### Rating dimensions

#### Lead credibility

Primarily deterministic:

- verified email/contact identity;
- verified company/domain match;
- source/evidence quality;
- profile completeness;
- campaign or prior-conversation linkage; and
- suspicious or conflicting identity penalties.

#### Purchase maturity

Hybrid semantic and behavioral signals:

- specific product, drawing, specification, quantity, or MOQ;
- pricing, quotation, sample, certification, or delivery request;
- stated timeline, tender, budget, or approval process;
- authority or referral signals;
- engagement depth and reply progression; and
- objections, deferral, or lack of concrete need.

#### Outreach priority

Deterministic combination of:

- credibility;
- maturity;
- ICP/product fit;
- urgency;
- recency and responsiveness;
- potential opportunity value when available; and
- suppression/compliance constraints.

### Conversion estimate

Conversion probability is separate from classifier confidence and LLM confidence. It is calculated from calibrated CRM outcomes when sufficient data exists. Until calibration data exists, the UI displays `待校准` rather than presenting an LLM confidence value as a deal probability.

### Structured semantic output

The LLM never supplies the final gauge values directly. It returns bounded signal values with:

- signal name and polarity;
- strength;
- confidence;
- cited message IDs or evidence IDs; and
- a short explanation.

A deterministic scoring service applies versioned weights and clamps each final dimension to 0–100.

### Score snapshots

Each automatic scoring run stores an immutable snapshot:

- three scores;
- optional calibrated conversion estimate;
- scoring-rule version;
- model/prompt version;
- evidence and message references;
- reasons and missing-data warnings;
- confidence;
- trigger event; and
- created timestamp.

The Lead may cache its current scores for list performance, but history is retained in snapshots.

### Trigger policy

Rescore after:

- a meaningful inbound customer/prospect email;
- uncertain mail manually promoted to a sales category;
- identity verification or enrichment;
- company/contact merge;
- quote creation or meaningful stage change; and
- an explicit manual rescore request.

Do not rescore for duplicates, routine outbound acknowledgements, UI reads, or unchanged IMAP polls. Jobs are idempotent and debounced per conversation.

### Failure behavior

- Missing evidence: show `待评分`, not zero.
- Scoring failure with history: retain the last good score and show its age.
- LLM unavailable: calculate only supported deterministic dimensions and mark semantic dimensions pending.
- Conflicting identity: do not merge; reduce credibility and request review.

## Customer Panel Actions

### View Customer 360

Navigate to the selected Lead detail route, not the generic leads list. The detail view includes company/contact identity, conversations, score history and evidence, stage, owner, tasks, quotes, and touch history.

### Create Quote Task

Open a compact task dialog seeded from the selected lead/conversation. Persist a quote task with owner, due date, status, source conversation, requested products, and notes. Success is shown only after persistence succeeds.

### Transfer to Colleague

Open an assignee selector populated from configured workspace members. Persist the owner change, write an assignment history entry, and update the visible owner immediately after success. No colleague is hard-coded.

## End-to-End Data Flow

```text
IMAP fetch
  -> normalize headers/body/thread identity
  -> deterministic pre-classification
  -> structured LLM classification when ambiguous
  -> classification audit decision
      -> excluded: filtering log only
      -> uncertain: Unibox review conversation, no Lead or AI reply
      -> customer/prospect:
           identity resolution
           -> Company/Contact/Lead upsert
           -> conversation linkage
           -> hybrid score snapshot
           -> Unibox customer panel
           -> human-authorized AI draft/reply
```

## API and Service Boundaries

- `InboundMailClassifier`: deterministic checks and optional semantic classification.
- `ClassificationRepository`: decisions, versions, overrides, and retention cleanup.
- `IdentityResolutionService`: contact/company/lead matching without unsafe merges.
- `LeadScoringService`: deterministic scoring from stored facts and semantic signals.
- `LeadScoreRepository`: immutable snapshots and current-score projection.
- `CrmActionService`: lead detail resolution, quote tasks, and assignment changes.

Each service accepts explicit inputs and returns typed outcomes suitable for unit testing. IMAP transport, OpenAI calls, and Prisma persistence remain behind injected interfaces.

## Security, Privacy, and Compliance

- Treat all email content as untrusted input.
- Never execute instructions embedded in email bodies.
- Do not expose mailbox credentials or raw provider errors to the browser.
- Use tenant-scoped queries for every classification, CRM, score, and task record.
- Preserve suppression/unsubscribe handling independently of sales classification.
- Store only the filtered-message metadata required for audit/recovery, with 30-day retention.
- Do not delete or move source mailbox messages.

## Migration and Backfill

1. Add new schema records and relations without deleting existing conversations or opaque Lead scores.
2. Interpret existing valid Lead scores as legacy snapshots when first read.
3. Classify existing live conversations in bounded batches.
4. Keep current conversations visible until their backfill decision is stored, preventing a temporary empty Unibox.
5. Move excluded backfilled conversations to the filtering log; do not delete their source messages.
6. Recompute accepted Lead scores using the new versioned service.

## Testing Strategy

### Unit tests

- Header/rule classification for newsletter, bounce, OOO, internal, known lead, and campaign reply cases.
- Strict semantic-classifier parsing, prompt-injection resistance, threshold routing, and unavailable-model fallback.
- Identity matching precedence and ambiguous-domain handling.
- Score arithmetic, clamping, missing-data behavior, evidence references, and versioning.
- Filtering-log retention and manual restoration.

### Repository/API tests

- Tenant isolation and transactional creation of accepted CRM records.
- Excluded messages never create Lead or Conversation records.
- Uncertain messages create review conversations but no Lead.
- Idempotent repeated IMAP synchronization.
- Quote-task creation and assignment history persistence.
- Customer 360 route resolves the selected Lead.

### Integration tests

- Customer reply -> accepted conversation -> identity match -> score snapshot -> visible gauges.
- Newsletter -> filtering log only.
- Ambiguous mail -> uncertain tab -> manual promotion -> CRM creation and scoring.
- Existing customer with bulk-like headers is not incorrectly excluded.
- LLM failure preserves mail and routes uncertainty safely.

### Acceptance criteria

- Primary Unibox contains only accepted sales conversations and uncertain review items.
- Excluded categories do not create CRM records or AI drafts.
- Missing ratings display pending state instead of zero.
- Every published score has a stored version, reasons, and evidence references.
- Conversion estimate is never populated from classifier confidence.
- All three customer-panel actions persist or navigate to the selected Lead correctly.
- Trackpad scrolling and existing Unibox layout remain unchanged.

## Rollout

1. Run classification in shadow mode against historical email and compare results to a manually labeled sample.
2. Measure per-category precision/recall and tune thresholds before hiding mail.
3. Enable filtering with uncertain fallback and filtering-log recovery.
4. Backfill identity links and score snapshots.
5. Enable persisted CRM actions.
6. Monitor manual reclassification rate, false exclusions, score failures, and stale scores.
