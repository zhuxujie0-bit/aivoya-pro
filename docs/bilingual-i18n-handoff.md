# Bilingual (中文 / English) UI handoff

The bilingual UI rollout covers all 13 application areas on `feat/bilingual-complete-20260908`. Chinese remains the default and preserves the original app-authored copy; users can switch to natural English with the in-app language control. The 13-area implementation and consolidated review corrections are complete. The verification record below distinguishes the full-tree checks taken before the correction wave from checks of the amended files, and records the established failures and browser limitations.

## Runtime and catalog structure

- `apps/web/src/i18n/LanguageProvider.tsx` owns the active `zh | en` locale, persists it under `aivoya_locale`, updates `<html lang>` and the browser title, and exposes `t`, `number`, `date`, and `percent` formatters. Its provider-free fallback renders Chinese so isolated component tests retain their prior default.
- `apps/web/src/i18n/LanguageToggle.tsx` is available in the authenticated shell and signed-out auth UI, so a first-time user can select English before logging in.
- `apps/web/src/i18n/catalog.ts` eagerly merges every `catalogs/*.ts` default export. Catalogs remain independent and namespaced; adding an area catalog does not require editing a shared key union or catalog index.
- `translate()` interpolates `{placeholder}` variables. An unknown key falls back to its Chinese entry when available and then to the key itself.
- `DisplayTextContent`, `OriginalContent`, and the structured values in `display-text.ts` let mixed messages translate app-owned fragments while preserving source fragments byte-for-byte.

The completed area split is:

| Namespace | UI scope |
| --- | --- |
| `dashboard.*` | `components/pages/dashboard/**`, `pages/Dashboard.tsx` |
| `products.*` | `components/pages/products/**`, `pages/Products.tsx`, `pages/ProductDetail.tsx` |
| `content.*` | `components/pages/content/**`, `pages/Content.tsx` |
| `search.*` | `components/pages/search/**`, `pages/Search.tsx` |
| `leads.*` | `components/pages/leads/**`, `pages/Leads.tsx` |
| `campaigns.*` | `components/pages/campaigns/**`, `pages/Campaigns.tsx`, `pages/CampaignDetail.tsx` |
| `inbox.*` | `components/pages/inbox/**`, `pages/Inbox.tsx` |
| `analytics.*` | `components/pages/analytics/**`, `pages/Analytics.tsx` |
| `agents.*` | `components/pages/agents/**`, `pages/Agents.tsx` |
| `settings.*` | `components/pages/settings/**`, `pages/Settings.tsx` |
| `shared.*` | `components/shared/**` |
| `layout.*` | `components/layout/CommandPalette.tsx`, `components/layout/CreditBalanceBox.tsx` |
| `auth.*` | `pages/Login.tsx`, `pages/Register.tsx`, `pages/PageStub.tsx` |

`core.*` continues to own the app-shell copy in `AppLayout.tsx` and the language control.
The latest-main integration also adds `pricing.*` for pricing and credit presentation,
`admin.*` for the standalone operator console, and invitation acceptance under `auth.*`.

## Adding or changing interface copy

Use `useLanguage()` at render time and keep catalog keys static:

```tsx
import { useLanguage } from '@/i18n/LanguageProvider'

const { t } = useLanguage()
return <Button aria-label={t('inbox.send')}>{t('inbox.send')}</Button>
```

Define both locales in the owning area catalog:

```ts
import { defineMessages } from '../types'

export default defineMessages({
  zh: { 'inbox.send': '发送' },
  en: { 'inbox.send': 'Send' },
})
```

Follow these rules:

1. Keep each Chinese value exactly equal to the original app-owned UI, including punctuation, spacing, ellipses, and interpolation placeholders. Keep the same placeholder names in English.
2. Translate labels, headings, buttons, placeholders, tooltips, empty/loading states, locally authored errors and toasts, accessibility text, and known enum display labels. Use separate singular/plural keys or count-neutral English where `1` would otherwise be ungrammatical.
3. Preserve person and company names, customer messages, email bodies, uploaded or generated content, product data, API/provider messages, evidence text, filenames, and other user/source values byte-for-byte. Do not translate an incoming prop merely because it equals known Chinese copy.
4. Keep enum values, IDs, filters, routes, request payloads, generation/send parameters, and exported business values unchanged. Translate their presentation through a separate, guarded mapping. For unchecked API values, use `Object.hasOwn(map, value)` before calling `t`; unknown values retain their original public label.
5. Distinguish local fallback copy from API errors with explicit metadata or a tagged descriptor. Never infer provenance from `Error.message` contents or translate arbitrary error strings as catalog keys.
6. Derive translated labels at render time. Keep fetched records and effect dependencies stable so a locale change does not refetch data, reset inputs or selections, restart polling, or alter a workflow.

### Source-data and helper provenance

`originalText(value)` is an identity function for intentional source/data literals and legacy exported defaults whose public value must remain unchanged. It documents provenance for the guard without changing the value or its type. Use it only when the literal itself is source data or a preserved business value and the visible app-owned presentation is handled separately. It must not hide untranslated UI copy.

Some local `.ts` adapters and data helpers return view models that mix source values with app-authored labels, units, or fallbacks. Preserve the helper's existing exported result and business behavior. Add explicit UI-only provenance beside it, such as stable presentation metadata, a `WeakMap`, or a tagged local-message descriptor, and localize at the known render boundary. Preserve original nullish versus empty-string behavior. A clean TSX scan does not prove these helper-owned labels are complete, so inspect display-producing helpers whenever a component receives mixed data.

Default props require the same provenance rule: translate the component's own omitted-value default, while rendering every explicitly supplied prop unchanged, even when its value happens to equal the default Chinese text.

## Interface-copy guard

Run the durable guard from the repository root through the required Node 24 wrapper:

```sh
scripts/use-node24 npm run check:i18n --workspace @aivoya/web
```

When Node 24 is installed only through nvm and the wrapper cannot locate it, provide the explicit override:

```sh
AIVOYA_NODE24_BIN=/Users/winstonsu/.nvm/versions/node/v24.20.0/bin scripts/use-node24 npm run check:i18n --workspace @aivoya/web
```

The guard:

- scans non-test `.tsx` files under `apps/web/src/pages`, `components/layout`, `components/pages`, and `components/shared` for unmarked Han interface copy;
- ignores comments, imports/exports, type-only literals, and test/spec files;
- permits intentional source/data literals only when they are explicitly wrapped by `originalText`;
- validates literal `defineMessages({ zh, en })` catalog shapes, locale parity, matching placeholders, duplicate keys, and filename namespaces;
- checks every static `t('namespace.key')` call in non-test web TypeScript/TSX against the merged catalog; and
- reports file, line, and column without any migration-baseline exemptions.

The pull-request smoke workflow runs the guard. A failure should be fixed by translating app copy, correcting the catalog, or adding accurate source provenance; do not add a baseline exemption.

## Verification record

The pre-rollout baseline was captured with Node 24.20.0 and npm 11.19.0:

- `npm run typecheck --workspace @aivoya/web` passed with no diagnostics. The former handoff claim of roughly 87 type errors was stale and did not reproduce.
- Root lint was already nonzero: Web had 14 errors and 9 warnings, Worker had 4 errors, and Desktop had 1 error. Area reports identify any scoped baseline lint findings that remained unchanged.
- The root script-test phase passed 323 of 324 tests. Its existing `current repository security smoke and exact package script` test failed at `scripts/verify-phase-one-security.test.mjs:754` with `SECURITY_BINARY_FILE`, caused by the unchanged tracked binary `apps/worker/src/content-assets/fixed/fixtures/factory-tour.mp4`. That failure stopped the root command before workspace suites.
- Workspace tests were therefore run separately for the baseline. The five recorded frontend failures were two cases in `apps/web/src/components/layout/AppLayout.test.tsx` and three cases in `apps/web/src/components/pages/search/task3-real-data-workflow.test.ts`. All other UI tests passed in that baseline; separately recorded web server/database failures are outside this UI rollout.

The completed rollout was checked coherently after all 13 areas landed, before the consolidated review corrections:

- Interface-copy guard: passed with 2,961 bilingual keys. Guard, PR-workflow, and shared-workspace contract fixtures passed 21/21; the final Node 24 workflow refinement passed its 2/2 contract checks.
- Web typecheck: passed with no diagnostics.
- Combined frontend Vitest (`src/i18n/`, `src/components/`, `src/pages/`): 68 files and 426 tests passed; two files and five tests failed, exactly matching the established frontend baseline above.
- Production Web build: passed Prisma generation, TypeScript, and Vite; 3,154 modules, 2,800.50 kB output. The only advisory was stale Browserslist data.
- Root script tests: 339/340 passed. The unchanged `SECURITY_BINARY_FILE` fixture failure stopped the command before workspace tests; the implicated binary blob is identical to baseline.
- Root lint: Web had 12 errors / 10 warnings; Worker had 4 errors and Desktop had 1 error. All errors matched baseline, but the Campaigns `loadCampaigns` dependency warning was new. That warning was corrected in the consolidated fix wave; earlier attribution of it to baseline was incorrect.

The consolidated review identified and corrected source-display substitutions, unchecked translation maps, locale-dependent exported data, missing helper presentation, two rendered Chinese whitespace differences, short score-chip wording, empty-message handling, a stale-locale toast, and deferred English wording. The correction wave preserves the original business values and original adapter precedence:

- Dashboard funnel labels/definitions and channel names now render supplied strings directly, even for known keys. Fixed Agent product names use guarded local metadata; API summaries and unknown kinds remain raw.
- Content canonical badge and English-language conversion descriptors live in a `WeakMap` next to `mapCanonicalAsset`. Only the originating conversion branches are tagged. Cover enrichment, optimistic folder changes, and failed-move rollback explicitly copy the sidecar; successful API results are mapped afresh. Untagged caller text is unchanged, including text identical to a local label. All dynamic Content label maps use own-property checks.
- Search profile units, missing values, locally generated source/import tags, and signal-date labels have producer-owned descriptors in `task3-profile-presentation.ts`. `ResultList` and the shared `CompanyDrawer` render the projection, so both Search and Leads receive it. The first adapter records whether it inserted the location fallback. Profile objects, products, evidence, mixed descriptions/outreach text, links, effects, and exported helper results remain unchanged; trade-detail fallbacks retain their original precedence.
- Leads CSV data cells use raw row fields. Selected score chips retain the original short Chinese labels. Existing role-filter groups and raw identifiers are unchanged; a mixed source/fallback group retains its source label.
- Analytics distinguishes missing API messages from explicitly empty strings. Campaigns uses a stable loading callback and a translator ref synchronized in a layout effect, so a request completing after a locale change uses the current translation without another fetch.
- Campaign authorization and Settings team copy preserve compiler-collapsed Chinese spaces. Singular dashboard counts retain the same Chinese output. Deferred Product, Content, and Search English wording and the English alias separator were polished without changing source values.

Checks of the correction wave (all JavaScript commands used Node 24.20.0 / npm 11.19.0 through `scripts/use-node24`, with the explicit nvm override shown above):

- `npm run check:i18n --workspace @aivoya/web`: passed, **2,985 bilingual keys** (+24 from the full-tree snapshot), no untranslated Han in the guard's scope.
- `npm run typecheck --workspace @aivoya/web`: passed.
- Focused Vitest over i18n, dashboard, Content, Search, Leads, Campaigns, Analytics components and the affected route scopes: 38 files / 242 tests passed; only the three established Search adapter failures remained. The final Campaigns-only rerun passed 2/2 tests.
- 377 source-level execution assertions checked baseline/current adapter and canonical-asset serialization, Chinese employee-size boundaries and indexed tag/date output, identical untagged caller values, the reused Leads producer, Content clone provenance, inherited map keys, raw dashboard JSX labels, Analytics missing/empty messages, a deferred Campaigns request across an actual translator layout-effect update, and compiler-decoded baseline JSX whitespace. These are functional/source checks, not browser checks.
- ESLint of every amended Web source/catalog file and the new profile helper: six errors / one warning, all established baseline findings (two Content effect-state errors, two dashboard Fast Refresh errors, two Campaigns effect-state errors, one CompanyDrawer dependency warning). The new Campaigns dependency warning is absent. No lint suppression was added.
- `git diff --check`: passed. Application tests, backend sources, identifiers, and request payloads were not edited. The accidentally tracked session report was removed from the branch's tracked tree while retaining its ignored local copy.

After all eight source correction groups were committed through `7f4a2b87`, the parent completed these coherent checks against the corrected tree:

- Combined frontend Vitest (`src/i18n/`, `src/components/`, `src/pages/`): 70 files / 431 tests total; 68 files / 426 tests passed, and exactly the same two files / five established baseline tests failed (two AppLayout cases and three Search adapter cases). No new frontend failure.
- Production Web build: passed Prisma generation, TypeScript, and Vite; 3,155 modules, 2,805.91 kB output (746.65 kB gzip).
- Full Web lint: 12 errors / 9 warnings, all a subset of the established baseline findings. The newly introduced Campaigns dependency warning is gone.

The root-script result remains the earlier unchanged-script snapshot: 339/340 passed with the established `SECURITY_BINARY_FILE` failure. Root/backend suites were not rerun after the UI corrections. No browser or visual verification was performed; these checks do not establish pixel parity, overflow behavior, or interactive download behavior.

### Search preset follow-up

A subsequent browser preview exposed five missed app-authored search prompts: the default query and four suggestion chips. They now use `search.query*` catalog entries. Explicit preset metadata controls their display; typing, choosing history, or restoring a server query clears that metadata. The original exported query/template values and search request values remain unchanged. Text supplied by a user stays raw even when it exactly matches a preset.

Verification of this follow-up used Node 24: the interface-copy guard passed with **2,990 keys**, Web typecheck and scoped ESLint passed, and all 18 focused SearchHero/data/i18n tests passed. All five Chinese catalog entries were compared directly with the original exported values. Browser checks confirmed the English default and four chips, exact Chinese values, selected presets updating across both languages, and custom input remaining unchanged across toggles, including user text identical to a preset. These browser checks cover the search input interaction; they do not constitute a full application visual audit.

### Screenshot fixes and latest-main integration (2026-09-08)

The CSV template and dashboard unavailable-message screenshots exposed two further
presentation boundaries. CSV headers and the built-in example now use the active
locale in both the dialog and downloaded file. Example company/person/domain/email
values remain unchanged; uploaded CSV contents are never translated. Four regression
tests capture the generated CSV and exercise the real import parser/repository for
both languages and raw uploaded Chinese data.

The Dashboard API now adds the stable `dashboard_analytics_unavailable` error code
while preserving its original status and Chinese message. The client records explicit
local-message provenance and the hook translates it during rendering. Untagged API
messages, including identical or empty strings, remain raw. Locale changes do not
refetch analytics. The focused dashboard/API/client run passed 32 tests.

Latest main was integrated first through `4736f9f6` (merge commit `4fa48e57`) and then
through **`5c43d71af0b3ed18d7b1ff8888d47405c69f8f43`** after the billing-suite update
landed during verification. The integration preserves the incoming product-overview
collapse and upload-confirmation scrolling, session plan names and operator routing,
read-only member billing, team invitations/reset/revocation, purchase/upgrade intent
requests, operator approval/rejection, and digital-avatar credit checks.

New upstream UI is bilingual: Pricing, AdminBilling, AdminLogin,
AdminConsoleLayout, AcceptInvite, CreditPurchaseDialog, and the added team/billing
controls. Standalone auth/admin surfaces include a language toggle. Fixed catalog
IDs use guarded presentation helpers; API tenant/plan names, notes, passwords,
permission IDs, prices, filenames, and request payloads retain their source values.
The billing-intent client tags only its own fallback Error, preserving its public
message and raw network errors. Async notices read the current translator after
requests or clipboard operations complete.

The final integration review closed one stale-locale team-notification issue; two
deferred-operation regression cases reproduce and cover that correction. The new
digital-avatar tests cover success, insufficient credits, server failure, and network
failure while checking the unchanged POST contract, busy controls, raw filenames,
and a language switch during the pending request.

Verification of the integrated tree used Node 24.20.0 / npm 11.19.0 through the wrapper:

- Shared workspace builds and Prisma client generation passed; all workspace
  typechecks passed after both upstream integrations.
- Interface-copy guard passed with **3,247 bilingual keys**.
- Final combined frontend run (`src/i18n/`, `src/components/`, `src/pages/`, plus
  the members-client provenance tests): **466 passed, 6 failed** across 75 files.
  Failures are the established two AppLayout and three Search adapter cases plus
  the latest-main BillingSection test that still expects `11 / 37` while upstream
  renders `（11/37）`. The separately run billing-intent client tests passed 2/2.
- Focused incoming-page probes passed: 5 invitation cases, 13 initial pricing/admin
  cases, and 12 later billing-intent/operator cases. The four digital-avatar cases
  passed after first failing on untranslated pending copy. All new settings and
  client regression cases passed in the combined/focused runs.
- Final production Web build passed: **3,168 modules**, 2,913.68 kB single-file
  output (770.20 kB gzip). Browserslist data remains stale.
- PR workflow, shared-build, and copy-guard contract tests passed **21/21**.
- Final Web lint reports **11 errors / 10 warnings**, all existing or incoming-main
  findings. The earlier root lint run additionally reported the established four
  Worker errors and one Desktop error. Scoped integration-source lint passed.
- Root script tests, taken before the final billing delta, passed **338/340**.
  The known `SECURITY_BINARY_FILE` fixture failure remains. An approval-console
  concurrency assertion also failed under the parallel check load and passed on a
  focused rerun; its source is unchanged. Root workspace suites were not reached.
  An Inbox timeout in the first parallel frontend run did not reproduce in either
  subsequent combined run with four workers. No timeout or assertion was weakened.
- `git diff --check` passed. Incoming API/database/schema files remain identical
  to latest main; the sole additional web-server change is the Dashboard error code.
  No database migration, billing action, production deployment, or auth bypass was
  executed as part of this integration.

The local browser preview verified the English CSV headers/example, all three
Dashboard unavailable messages in English, their exact Chinese form after toggling,
and translated pricing cards. Automated tests additionally cover the CSV download
and import round trip. This is targeted browser verification, not a full visual audit.

### Internal operator role correction

The internal `operator` role carries `system.admin`, but the workspace session mapper
only recognized tenant-admin role names. Restoring an operator session therefore
showed Member and hid Pricing. `sessionFromMe` now recognizes the verified `/me`
permission `system.admin` as full workspace UI access. Email addresses and the
`operator` role name alone grant no additional access. Server permissions, account
records, and the existing operator-login destination remain unchanged.

Two positive regression cases failed before the fix: operator pricing access and
cached-member recovery through the real AppLayout. They now pass, alongside a
negative case without the required permission. The Node 24 focused auth/team/layout
run passed 75 tests with only the two established AppLayout Agent-stat failures;
Web typecheck and scoped lint passed. The scoped final review found no issues.

### Website audit follow-up (2026-09-09)

The follow-up starts from deployed main `98e60eac` on the isolated
`fix/bilingual-audit-20260909` branch. It adds 98 catalog keys for missed app-owned
presentation and keeps exported business values, request payloads, source text,
and the original Chinese copy intact.

- The browser title follows the selected and restored language. Switching does
  not remount the app or clear unsaved inputs.
- Search and the shared Leads company drawer translate producer-owned reason
  framing, profile facts, missing-state hints, and constructed customs summaries.
  Their existing presentation sidecars preserve supplied descriptions, contacts,
  evidence, generated drafts, and serialized helper output.
- Notification titles and relative times translate when rendered. Known intent
  classifications use guarded display keys; company, campaign, and country values
  remain source content. Untagged notification titles remain unchanged.
- `i18n/local-error.ts` carries explicit metadata for client-authored fallback
  errors. Growth, campaigns, email, inbox assets, LinkedIn, WhatsApp, and settings
  consumers translate these errors without translating arbitrary API messages or
  changing the public error objects. Missing and explicitly empty source messages
  remain distinguishable.
- Email-provider preset names and instructions have guarded presentation mappings
  for the fixed presets returned by the app. Unknown presets retain their supplied
  copy, and SMTP settings, provider IDs, authorization fields, and requests are
  unchanged.
- Notices emitted after requests, clipboard operations, and review timers use the
  current translator. The final review found three remaining Leads fallbacks for
  verification, claim, and sync; all three were reproduced and corrected, and the
  reviewer confirmed closure.

Read-only browser inspection covered every main navigation page on the deployed
app, plus CSV import, manual customer entry, campaign setup and its country menu,
team invitations, credit purchase, and email connection/provider menus. Locale
switches preserved an unsaved invitation name. The earlier search preset, CSV,
and dashboard fixes were visible in English. The email-provider menu and browser
title misses were reproduced live; the updated title was verified locally in both
languages. Local signed-out login, staff login, and invalid-invitation states were
also checked. These checks do not cover every populated record or action outcome:
the available tenant had empty product/lead/campaign lists, and authenticated
operator-console actions were not exercised. Deferred operations and populated
presentation boundaries are covered by component/client tests.

Final verification used Node 24.20.0 / npm 11.19.0 through `scripts/use-node24`:

- Interface-copy guard: **3,345 keys**, passed.
- Web typecheck and production build: passed; **3,170 modules**, 2,940.02 kB output
  (775.94 kB gzip). The existing stale Browserslist advisory remains.
- Combined frontend and affected client/presentation suites: **598 passed,
  6 failed, 604 tests across 90 files**. The failures are exactly the documented
  two AppLayout cases, three Search adapter cases, and one BillingSection case.
- Full Web lint: **11 errors / 10 warnings**, matching the prior baseline. New
  test lint findings were corrected; scoped lint of the final Leads correction
  passed. `git diff --check` passed.
- Backend/root/database suites were not rerun for this UI-only follow-up.
  No server, schema, migration, authentication, permission, or provider-behavior
  changes were made.

Customer/company/custom plan names, legal registration text, Agent brand glyphs, template
variable tokens, user inputs, generated narratives, and untagged API/provider
messages can still contain Chinese by design. They are preserved content, not
translated interface copy.

### Standard plan/funnel labels and search CTA (2026-09-09)

Further screenshots exposed two cases where the earlier preservation rule was too
broad: standard subscription names and app-authored funnel stages returned by the
API. These are interface classifications and now translate at their render boundaries.

- `/me.subscription` adds an optional `planKey`, retained by the cached workspace
  session. The sidebar, both account menus, Billing Settings, and operator tenant
  badges use the existing guarded pricing mapping. All four standard plans switch
  languages; unknown/custom plan names and older responses without a key stay raw.
  Plan names, identity, permissions, billing values, and requests remain unchanged.
- The Analytics and Dashboard services mark their fixed stages with explicit
  `copySource` metadata. The comparison funnel, stage insights, growth funnel,
  and its tooltips translate those marked records. Untagged supplied labels and
  unknown stage keys still render their original text. Chinese copy is exact;
  English tooltip definitions use customer-facing wording. Bars fit longer labels
  even when their value is zero. Toggling language preserves comparison state and
  does not refetch analytics.
- The search strategy CTA uses a recognized font-size utility so class merging
  retains its white foreground. It has clearer spacing, focus and disabled states,
  and a full-width row on small screens. Query values and generation behavior are
  unchanged. An isolated browser preview verified the real component at desktop,
  375 px and 320 px widths, both languages, compact mode, disabled colors and
  keyboard focus. The enabled text contrast measured 13.70:1. Temporary preview
  files were removed and are not part of the change.

Node 24 verification: the copy guard passes with **3,345 keys**; Web/API/contracts
typechecks and the production Web build pass (**3,171 modules**, 2,942.86 kB,
776.39 kB gzip). The focused API auth suite passes **24 tests**, and auth contracts
pass **12 tests**. The combined Web/session/i18n/funnel/server regression run passes
**173 tests**, with only the **three established failures** in the selected scopes
(two AppLayout Agent-count assertions and the BillingSection fraction assertion).
Full Web lint remains at the established **11 errors / 10 warnings**; scoped lint
and `git diff --check` pass. The database integration expectation was updated, but
the database-backed auth integration suite was not run. Final source review found
one stale CTA style assertion; it was replaced with enabled/disabled behavior
coverage against the real component.
