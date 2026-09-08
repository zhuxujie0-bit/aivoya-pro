# Bilingual (中文 / English) UI handoff

The bilingual UI rollout covers all 13 application areas on `feat/bilingual-complete-20260908`. Chinese remains the default and preserves the original app-authored copy; users can switch to natural English with the in-app language control. Area implementation and focused checks are complete. Whole-branch validation is in progress, and the final independent review remains pending; the completed and outstanding checks are recorded below.

## Runtime and catalog structure

- `apps/web/src/i18n/LanguageProvider.tsx` owns the active `zh | en` locale, persists it under `aivoya_locale`, updates `<html lang>`, and exposes `t`, `number`, `date`, and `percent` formatters. Its provider-free fallback renders Chinese so isolated component tests retain their prior default.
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

Each area ran focused Vitest coverage plus scoped catalog, copy, TypeScript, ESLint, and whitespace checks as applicable. The implementation reports record the exact commands, pass counts, preserved-data decisions, baseline findings, and concurrent-work caveats. The guard's fixture and workflow-contract suite passed 21 of 21 tests during implementation. These scoped results do not substitute for a coherent check of the completed branch.

The following coherent checks have completed against all 13 committed areas:

- `scripts/use-node24 npm run check:i18n --workspace @aivoya/web` passed with 2,961 bilingual keys and no untranslated Han interface copy.
- `scripts/use-node24 npm run typecheck --workspace @aivoya/web` passed with no diagnostics.
- The combined `src/i18n/`, `src/components/`, and `src/pages/` Vitest run passed 68 files and 426 tests. Two files and five tests failed, exactly matching the frontend baseline: two AppLayout cases and three Search workflow cases. No new frontend failure appeared.

The remaining whole-branch validation is still pending. Before merge, record results for:

1. the Web production build;
2. root test and lint runs compared with the recorded pre-existing failures; and
3. one independent full-branch review of exact Chinese copy, English quality, source provenance, helper-produced presentation, fallback safety, and locale-change behavior.

Browser tools were unavailable during the rollout, so no browser or visual verification result is claimed here.
