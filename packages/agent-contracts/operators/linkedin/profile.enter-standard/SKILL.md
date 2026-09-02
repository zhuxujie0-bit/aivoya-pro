---
schema_version: 1
name: profile.enter-standard
operator_id: profile.enter-standard@1
label_zh: 打开联系人资料
description: Open one authorized LinkedIn profile from the search result card and read only the public top card identity into evidence.
family: linkedin
version: 1.0.0
security_class: NAVIGATE_READONLY
side_effect: none
requires_human_approval: false
allowed_tools:
  - page.navigate_readonly
  - page.read_top_card
input_schema: input.schema.json
output_schema: output.schema.json
requires:
  page_type: [SEARCH_RESULTS, PROFILE]
  anchor: PROFILE_LINK
ensures:
  page_type: PROFILE
  anchors:
    - PROFILE_SECTION
    - CONTACT_INFO_TRIGGER
    - ACTIVITY_LINK
    - COMPANY_LINK
    - PAGE_DOCUMENT
    - SCROLL_CONTAINER
    - SAVED_RESULTS_CONTEXT
handoffs: []
---

# profile.enter-standard@1

## Contract

`requires` is the page state this operator must start from; `ensures` is the
page state a successful run is guaranteed to leave behind. The first entry of
`ensures.anchors` is the canonical anchor of the resulting page — a caller that
must name one anchor without re-reading the DOM uses that one.

`handoffs` is intentionally empty. Agent skills declare composability by hand
because their ordering is a business decision. Operator composability is a
*mechanical* fact derived from page state, so it is computed by `canFollow`
from `requires`/`ensures` instead of being maintained twice.

`requires.page_type` includes `PROFILE` as well as `SEARCH_RESULTS`: the
operator is re-entrant, and the blocked-recovery path re-runs it against the
current contact's canonical profile page.

## Procedure

1. Resolve the target profile URL from the authoritative task. The URL must
   already be present in `pageState.allowedTargets`; the operator never widens
   the target set.
2. If the browser is not already on the canonical target, navigate read-only
   and wait for the URL postcondition. No click, no form, no write action.
3. Read the public top card only: full name, headline, location, follower and
   connection counts, avatar presence.
4. Emit one evidence row per observed identity field, bound to the target
   profile URL as both `subjectKey` and `sourceUrl`.

## Stop or Review

Fail closed with `INVALID_PAGE_STATE` when the incoming page state does not
satisfy `requires` — before any navigation is attempted. Fail closed with
`TARGET_NOT_ALLOWED` when the requested profile is not an authorized task
target. A field that the page does not display is reported as `UNKNOWN` or
`NOT_PUBLIC` evidence at sample level; it is never downgraded to `false`.

## Output

A single operator envelope carrying the top-card result, per-field evidence,
and the `before`/`after` page snapshots. On success `after` must satisfy
`ensures`; on a blocked run `after` must stay inside `requires`, because a
blocked operator does not move the page.
