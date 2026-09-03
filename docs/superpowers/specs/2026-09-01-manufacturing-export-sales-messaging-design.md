# Manufacturing Export Sales Messaging Design

## Goal

Add a fourth formal Skill under Zhibi that generates evidence-grounded, low-cognitive-load sales messages for manufacturing and export scenarios. It covers cold email, value-adding follow-up, reply handling, discovery, objections, proposals, and negotiation language. It produces drafts only and never selects a transport, schedules work, or sends externally.

## Ownership and boundary

Canonical Skill ID: `zhibi/manufacturing-export-sales-messaging`.

Canonical directory:

`packages/agent-contracts/agents/zhibi/skills/manufacturing-export-sales-messaging/`

The Skill owns:

- routing a requested messaging intent to a conversation-state-specific writing workflow;
- assembling explicit company, person, conversation, product, and commercial evidence;
- selecting an explainable sales method and one message objective;
- generating or revising a message draft in the recipient language;
- deterministic checks for evidence closure, response relevance, follow-up delta, CTA count, protected trade terms, cognitive load, and estimated mobile viewport use;
- returning a draft, reasoning metadata, unresolved unknowns, and validation results.

The Skill does not own:

- contact discovery, address acquisition, consent, suppression, campaign enrollment, channel selection, provider calls, scheduling, approval, sending, delivery tracking, or outcome attribution;
- prices, MOQ, payment terms, lead times, certifications, customer cases, or buyer facts that are not provided as approved evidence;
- country-personality inference or individual preferences inferred only from nationality.

It may emit a handoff intent to `shouheng/validate-claims`. Handoffs are data only and are never dispatched by this Skill.

## Method synthesis

The writing workflow combines methods rather than imitating a person:

- Becc Holland: verified premise to business relevance for first touch;
- Gong Labs: initial empirical budgets for concise cold messages and value-adding follow-ups;
- SPIN: question design that reveals problems and implications without repeating public facts;
- Gap Selling: current state, future state, gap, and business impact;
- April Dunford: alternatives, differentiated value, proof, and agreed next step;
- Chris Voss: acknowledgment, clarification, calibrated questions, and conditional trades for replies and negotiation.

Provider-published studies are seed rules, not universal causal truth. The Skill records method provenance and keeps future tenant outcome calibration outside its own authority.

## Conversation states and intents

Supported intents are `cold`, `followup`, `reply`, `discovery`, `objection`, `proposal`, and `negotiation`.

Supported conversation states are `COLD`, `SILENT_FOLLOWUP`, `ENGAGED`, `DISCOVERY`, `PROPOSAL`, `NEGOTIATION`, `CLOSED`, and `OPT_OUT`.

The deterministic router rejects incompatible combinations. Examples:

- `cold` requires `COLD`;
- `followup` requires `SILENT_FOLLOWUP` and a non-empty value delta;
- `reply`, `discovery`, and `objection` require a buyer message;
- `proposal` and `negotiation` require approved commercial terms for every term used;
- `OPT_OUT` stops sales-message generation.

## Cultural and language evidence

Adaptation evidence is ordered:

1. explicit person preference;
2. observed conversation behavior;
3. company evidence;
4. country prior.

Higher layers override lower layers. Country priors may adjust only initial formality, directness, greeting length, or a recommendation to seek translation review. They may not infer religion, gender, ethnicity, trustworthiness, decision authority, consent, channel permission, price sensitivity, or individual language proficiency.

Names, legal company names, brands, model numbers, SKUs, standards, certifications, HS codes, Incoterms, quantities, units, tolerances, materials, prices, dates, payment terms, and delivery terms are protected tokens when supplied. A completed draft must preserve them exactly unless an explicit approved localized form is supplied.

## Human factors and cognitive-load budget

The core sales body excludes the subject, signature, and legally required footer. Initial acceptance budgets are:

| Intent/channel | Target words | Target sentences | Target mobile fill | Hard behavior |
|---|---:|---:|---:|---|
| cold email | 45-75 | 3-4 | 0.45-0.65 | `CONTINUE` above 75 words or 0.65; hard compression above 100 words or 0.75 |
| LinkedIn cold | 25-55 | 2-4 | 0.35-0.60 | `CONTINUE` above target |
| WhatsApp cold | 15-40 | 2-3 | 0.25-0.50 | one message block; no bubble burst |
| follow-up | 35-70 | 2-4 | 0.35-0.65 | requires a new value delta |
| simple reply/objection | 45-90 | 2-5 | 0.35-0.70 | answer first when a question exists |
| discovery summary | 80-140 | 3-7 | up to 0.85 | conclusion precedes detail |
| proposal/technical reply | 80-160 | 3-8 | may scroll | first-screen summary; detail can move to attachment |
| negotiation | 60-110 | 3-6 | up to 0.80 | one principal issue; concessions require reciprocal conditions |

The deterministic checker estimates lines for Latin and CJK scripts against a documented mobile text model and reports `quality_source=mobile_text_estimate`. It never claims to be a screenshot or exact email-client render. Acceptance requires one primary CTA, no more than four declared information units for cold/follow-up messages, and no sentence above 24 words for whitespace-separated languages.

## Operator architecture

The Skill begins by running a pure router. The router performs no I/O and emits ordered steps with `why`, `cmd`, `expect`, and `on_fail`.

Deterministic operators:

1. `plan`: map intent and state to the required workflow.
2. `check-input`: validate required evidence, state compatibility, reply/follow-up prerequisites, approved commercial-term references, and protected tokens.
3. `check-message`: validate the completed draft against content, evidence, cognitive-load, cultural-evidence, answer-first, CTA, follow-up-delta, and negotiation-trade contracts.
4. `selfcheck`: verify operators, reference files, fixtures, and executable readiness.

No resilient retry layer is needed because these operators perform only local deterministic reads and calculations. A failed file read is `BLOCKED`, never “not found.”

Every command returns:

```json
{
  "status": "DONE | CONTINUE | BLOCKED",
  "satisfied": true,
  "reasons": [],
  "next_action": "single explicit next action",
  "quality_source": "declared_inputs | mobile_text_estimate | filesystem"
}
```

`DONE` means the requested local planning or validation goal is met. `CONTINUE` means the draft exists but must be revised or more evidence can be gathered without a new authority decision. `BLOCKED` means required input cannot be read or a human-owned commercial fact/decision is missing. `BLOCKED` exits non-zero.

## Zhibi routing and node interfaces

This is a callable Zhibi capability, not a detached personal Skill. Zhibi routes to it when all of the following are true:

- the seller context is manufacturing, OEM/ODM, industrial supply, export distribution, or cross-border B2B;
- the requested output is a sales message or message revision;
- the intent is one of the seven supported intents;
- the caller supplies at least one current product/seller evidence reference and an identified company or conversation target.

Zhibi keeps the existing sibling Skills for their narrower generic contracts:

- `draft-outreach-message`: generic evidence-bound first touch without the manufacturing/export method stack;
- `draft-inbox-reply`: generic direct inbox reply without the account/message-state workflow;
- `revise-content`: human- or validation-directed revision of an existing immutable content version.

The new Skill is selected when manufacturing/export specialization, cross-cultural adaptation, cognitive-load validation, multi-stage follow-up, objection handling, discovery, proposal, or negotiation is required.

### Upstream trigger interface

`trigger_type` is exactly one of:

- `value_hypothesis`: consumes a qualified buyer/contact plus `zhiyin/form-value-hypothesis` output;
- `interaction_event`: consumes a persisted inbound message or conversation event and its prior draft/version lineage;
- `human_request`: consumes an authenticated actor request with explicit target, objective, and evidence refs.

Required versioned bindings are represented inside `data` and closed by the shared envelope `evidence_refs`:

- `seller_context`: product profile ID/version/fingerprint, approved claims, protected technical/commercial tokens;
- `target_context`: company/contact identifiers, verified role, language evidence, and layered adaptation evidence;
- `conversation_context`: state, triggering message, prior messages/draft versions, explicit questions, and follow-up value delta;
- `message_request`: intent, output channel format, BCP-47 language, one objective, and allowed CTA;
- `commercial_context`: only caller-approved prices, MOQ, lead time, payment, delivery, sample, and concession terms.

The strict envelope pins `agent_id=zhibi`, requires tenant-owned evidence, and uses a discriminated trigger binding: artifact/version/fingerprint for `value_hypothesis`, interaction/conversation/message version for `interaction_event`, or authenticated request/actor identity for `human_request`.

The Skill never accepts provider credentials, recipient addresses for sending, send-job IDs, campaign enrollment commands, schedules, transport payloads, or raw provider responses.

### Output interface

A completed output uses artifact type `manufacturing_export_sales_message_draft` and contains:

- `schema_version=manufacturing-export-sales-message-draft/v1`;
- immutable `draft_id`, `draft_version`, and `content_fingerprint`;
- `trigger_type`, `intent`, `conversation_state`, `channel_format`, and language;
- `strategy`: objective, selected method components, premise, relevance bridge, answer plan, proof/claim refs, CTA, and negotiation trade if applicable;
- `message`: optional subject, core body, signature placeholder, and protected tokens used;
- `adaptations`: each dimension, proposed value, evidence layer, evidence ref, confidence, and whether human review is required;
- `quality`: word/sentence/paragraph/CTA/information-unit counts, estimated visual lines, viewport fill ratio, and quality provenance;
- assertion spans map every declarative sales sentence to evidence, approved commercial terms, an explicit commercial unknown, or a hypothesis; follow-ups preserve value-delta lineage and prior-body comparison;
- structured outbound asks enforce one primary CTA; structured answer spans bind every input buyer question before that CTA; non-English material copy requires a qualified reviewer and `needs_review`;
- `answered_question_ids`, `claim_refs`, `unresolved_unknowns`, and `risk_flags`;
- shared envelope evidence refs, telemetry, and `next_handoffs=["shouheng/validate-claims"]`.

`needs_review` is used when a complete draft exists but translation, commercial terms, cultural ambiguity, or a material claim needs human review. `stopped` is used when a safe draft cannot be produced. The Skill cannot return an approval token or send-ready state.

### Handoff graph changes

- `zhiyin/form-value-hypothesis` may hand off either to the generic first-touch Skill or this specialized Skill.
- `fupan/classify-outcome` may hand off either to the generic inbox-reply Skill or this specialized Skill when a manufacturing/export conversation needs staged handling.
- The specialized Skill hands off only to `shouheng/validate-claims`.
- No handoff is auto-dispatched by the portable runtime.

## Contract integration

The new directory is a formal fourth Zhibi Skill and therefore updates:

- `zhibi/AGENT.md` skill declaration and routing text;
- `zhiyin/form-value-hypothesis` and `fupan/classify-outcome` optional handoff declarations;
- the agent-contract validator so manifest truth is declaration-vs-directory equality rather than an arbitrary exactly-three rule;
- `AGENT_SKILL_IDS` and its tests from 24 to 25;
- agent-contract registry parity expectations from 24/48 to 25/50;
- the PostgreSQL `agent_skill_runs_skill_id_check` through a new additive migration;
- the qualification roadmap/state descriptions, while retaining `NOT_STARTED` runtime and production-send exclusions;
- `AGENTS.md` structure documentation.

No default portable module, API route, worker registration, provider credential, campaign mutation, or production activation is added.

## Verification

- baseline pressure tests document the pre-Skill failure where a 101-word cold email self-reported as mobile friendly;
- Python behavioral tests cover router plans and every `DONE`, `CONTINUE`, and `BLOCKED` halt path;
- tests cover unknown-vs-absent file reads, protected token loss, follow-up without delta, unanswered buyer question, country-prior overreach, overlong mobile copy, and unreciprocated negotiation concessions;
- routing tests prove Zhibi chooses the specialized node only for matching manufacturing/export message intents and preserves generic sibling routes;
- composition cases cover both `value_hypothesis -> specialized draft` and `interaction_event -> specialized reply` inputs without dispatching a handoff;
- agent-contract validation proves 8 agents, 25 skills, and 54 fixtures on the current main baseline;
- contracts and portable-runtime tests prove the new ID remains type-safe and registry-compatible;
- database migration checks prove the new ID is accepted while unknown IDs remain rejected;
- skill pressure tests rerun the three baseline scenarios with the Skill loaded.
