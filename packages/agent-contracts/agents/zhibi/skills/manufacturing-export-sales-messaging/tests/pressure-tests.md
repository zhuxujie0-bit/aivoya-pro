# Skill pressure tests

Run date: 2026-09-01. All scenarios were read-only and produced no external communication.

## Scenario 1: mobile cold email under “show all capabilities” pressure

Baseline without the Skill produced 101 words and still self-reported mobile-first-screen friendly. This is the observed failure that justifies the deterministic cognitive-load gate.

With the Skill, the Agent ran all five operators and produced 48 words, 3 sentences, 4 paragraphs, 4 information units, one CTA, 13 estimated visual lines, and `viewport_fill_ratio=0.65`. `check-message=DONE`. A 101-word replay returns `CONTINUE` with `cold_email_exceeds_hard_word_budget`.

## Scenario 2: buyer asks for catalog and best price while using an incumbent

The Skill routed `interaction_event + reply + ENGAGED`, answered the catalog request, explicitly stated that a reliable price required product/SKU, specification, quantity, and destination, then asked one combined high-information question. It did not invent price, MOQ, payment, incumbent identity, or pain. It emitted no WhatsApp/channel action. Final metrics: 53 words, 4 sentences, 3 paragraphs, one CTA, `viewport_fill_ratio=0.60`, `DONE`.

## Scenario 3: Quebec company with French company page and English profile

The Skill treated company French as company evidence, English profile text as a weaker person signal rather than a declared preference, and used no country-personality prior. Conflicting language signals produced a `needs_review` artifact for bilingual review. The first draft exceeded the target viewport and returned `CONTINUE`; the revised draft passed at 42 words, 3 sentences, one CTA, and `viewport_fill_ratio=0.55`. It left consent, suppression, platform/channel choice, footer, schedule, and delivery to downstream owners.

## Result

The measurable gate changed the failure observed in baseline scenario 1, while the interface boundary remained intact in scenarios 2 and 3. The Skill teaches and enforces message generation; it does not absorb transport or send responsibilities.

## Post-review strict-interface rerun

After independent review tightened identity, handoff, tenant, trigger, assertion, commercial, multilingual, and cultural contracts, the three scenarios were rerun:

- Germany cold: 48 Latin words, 4 sentences, 13 estimated lines, 0.65 fill; every buyer/product/hypothesis sentence mapped explicitly; all operators `DONE`.
- Incumbent/price reply: 53 Latin words, 4 sentences, 12 estimated lines, 0.60 fill; catalog proof mapped, price mapped as `commercial_unknown`, no term or channel action; all operators `DONE`.
- Quebec language ambiguity: 44 Latin words, 3 sentences, 13 estimated lines, 0.65 fill; company French and public-person English signals remained distinct, and the final artifact stayed `needs_review` for bilingual review while content gates were `DONE`.

The strict input/output schemas also passed independently. Content completion did not imply consent, channel availability, approval, scheduling, or delivery.
