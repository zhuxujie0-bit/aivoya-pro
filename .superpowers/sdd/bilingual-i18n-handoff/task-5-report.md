# Task 5 report: Leads bilingual UI

## Status and scope

Completed the Leads area bilingual rollout on `feat/bilingual-complete-20260908`.

Changed the non-test Leads UI under `apps/web/src/components/pages/leads/`, the route page `apps/web/src/pages/Leads.tsx`, and the Leads-owned catalog `apps/web/src/i18n/catalogs/leads.ts`. The catalog contains 308 message entries with exact existing Chinese rendering and natural English copy. No test, shared provider, shared catalog, or other product-area files were changed.

Three adjacent client helpers received additive presentation-provenance support:

- `leads-data.ts` records only helper-inserted display fallbacks in a `WeakMap` keyed by the returned `Lead` object.
- `task3-leads-adapter.ts` records only adapter-inserted lead and company-drawer display fallbacks in `WeakMap` sidecars.
- `lead-page-client.ts` tags the client-authored malformed-response fallback so the UI can distinguish it from an API-provided message.

These helpers retain their existing returned object shapes, serialized values, exports, enum values, filter inputs, and action payloads. This scope extension was approved by the parent as UI-only provenance support.

## Behavior and data preservation

- All app-owned Leads labels, buttons, placeholders, menus, filters, table headings, dialogs, toasts, validation messages, status labels, accessibility text, tooltips, counts, and empty states now use `leads.*` messages.
- Known stage and source display mappings use `Object.hasOwn` before translation. Unknown API values remain unchanged and cannot resolve inherited object properties such as `constructor` or `__proto__`.
- Singular and plural English count forms are explicit where needed.
- Locale changes update presentation without refetching Leads data: callbacks and effects use a current `tRef`, while the source objects remain stable.
- Manual-customer validation state stores stable local message descriptors. API and exception text stays source-owned and is rendered unchanged.
- The CSV template header and sample row are unchanged byte-for-byte and marked with `originalText`; only the surrounding UI and app-authored download filename are localized.
- User/API/business data remains unchanged, including names, companies, emails, phone values, products, evidence claims, AI insights, contact details, campaign names, member names, and source messages.
- Country presentation localizes only the adapter-generated label for raw `United States`. Other country values remain unchanged because the adapter's derived `countryIso` is not trustworthy provenance.
- Missing-versus-empty behavior is preserved. Contact-title presentation metadata mirrors `sourceTitle == null`, so `null` and `undefined` take the original fallback while an explicit empty string stays empty. Shipment-date metadata mirrors the original optional-chain nullish fallback.
- Normal UI paths retain the original object references through fetch state, selection, filtering, drawer selection, merge, and upsert operations, so `WeakMap` metadata remains available. A later adapter fetch reconstructs and retags new objects. The sidecar does not affect cloning, serialization, deep equality, filters, or mutations.
- Intentional Han in fixed sample/business/evidence data and legacy helper defaults is marked with `originalText`; fixed UI copy is not hidden behind that marker.
- The reused Search-owned `CompanyDrawer` receives localized presentation overlays using its existing `search.*` keys. This avoids changing the shared component/catalog while preserving its source business data and fallback precedence.

## Verification

All JavaScript commands used the required Node 24 wrapper:

`AIVOYA_NODE24_BIN=/Users/winstonsu/.nvm/versions/node/v24.20.0/bin scripts/use-node24`.

- `npm run typecheck --workspace @aivoya/web` — passed, exit 0. The corrected clean typecheck baseline still holds; there were no baseline failures to compare.
- Targeted ESLint over all changed Leads source files and the new catalog — passed, exit 0. After the final company-drawer presentation adjustment, the touched `Leads.tsx`, `task3-leads-adapter.ts`, `LeadDrawer.tsx`, `LeadsTable.tsx`, and `leads.ts` files were checked again and passed.
- `npm exec --workspace @aivoya/web -- vitest run src/i18n/ src/components/pages/leads/ src/pages/Leads --passWithNoTests` — passed: 10 test files, 52 tests, exit 0 (3.18 seconds).
- `node .superpowers/sdd/bilingual-i18n-handoff/catalog-audit.mjs --root .` — passed: 1,638 total catalog keys, 308 Leads keys, 0 issues.
- `node .superpowers/sdd/bilingual-i18n-handoff/scan-original.mjs --root . --no-baseline 2>&1 | rg 'components/pages/leads|pages/Leads\\.tsx' || true` — produced no scoped output, so the Leads area has no unmarked Han literals. Other unfinished rollout areas may still make the unfiltered repository scan nonzero.
- `git diff --check` — passed, exit 0.

No tests were added or edited. The parent will run the final broad branch review and regression suite after all areas land.

## Review notes

No blocking concerns remain. The final branch review should keep the shared-component boundary in view: the Leads page intentionally supplies Search-owned presentation messages to the reused `CompanyDrawer`, and the helper sidecars depend on the current reference-preserving UI flow documented above.
