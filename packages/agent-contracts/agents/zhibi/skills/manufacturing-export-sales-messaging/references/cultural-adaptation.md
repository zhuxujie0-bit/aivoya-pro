# Cultural and language adaptation

Culture changes the first hypothesis, not the person's identity.

## Evidence order

| Layer | Maximum starting confidence | Examples |
|---|---:|---|
| person preference | 1.00 | “Use English”; “Call me Ana”; explicit terminology correction |
| conversation | 0.90 | actual language, formality, reply length, correction, preferred naming |
| person signal | 0.60 | public profile language or style that is observed but not an explicit preference |
| company | 0.70 | official site language, contact wording, brand style, verified working hours |
| country prior | 0.25 | current authoritative business guide |

Canonical priority is explicit person preference > current conversation > public person signal > company > country prior. Confidence caps are separate from priority; a higher numeric cap does not outrank a higher-priority evidence layer. On conflict within one layer, prefer the more explicit, recent, and conversation-proximate evidence.

The deterministic checker enforces the confidence caps above, requires each emitted adaptation to match an input evidence layer/ref/value, and rejects selection of a lower-priority layer when a higher-priority value exists for the same dimension.

English has local deterministic wording rules. The checker uses an alphanumeric allowlist: ASCII letters/digits and Latin `U+00C0–U+024F`; punctuation, combining marks, and symbols remain neutral. Any letter or number outside that allowlist—including unknown/unlisted scripts—defaults to qualified review. A non-English draft, or a script mismatch, must carry `qualified_human_review` and an actual reviewer reference; its final status is `needs_review`. Country or language heuristics never authorize a locally completed non-English material claim.

## Country-prior allowlist

Country priors may adjust only:

- initial `formal` versus `neutral` register;
- slightly more direct or indirect question framing;
- greeting length by one or two sentences;
- recommendation for translation or bilingual human review.

They may not infer religion, gender, ethnicity, politics, honesty, risk preference, decision authority, budget, price sensitivity, consent, channel permission, language proficiency, or whether silence/“yes” is agreement.

## Translation contract

Preserve exactly when provided: names, legal company names, brands, model/SKU, standards, certifications, HS codes, Incoterms, quantities, units, tolerances, materials, prices, dates, payment, and delivery terms. Use controlled short source sentences; avoid idioms, jokes, metaphors, and nested negation. Mark high-stakes technical, quotation, contract, safety, quality-claim, payment, and dispute text for qualified bilingual review.

## Sources

- U.S. Commercial Service business culture and country guides: https://www.trade.gov/business-culture
- GLOBE scale guidance and ecological-fallacy boundary: https://globeproject.com/data/GLOBE-Culture-and-Leadership-Scales-Guidelines-Aug-1-2006.pdf
- Unicode CLDR locale data: https://cldr.unicode.org/
- European Commission machine-translation cautions: https://commission.europa.eu/system/files/2021-02/discovertranslation-info-sheet-machine-translation.pdf
