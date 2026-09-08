# Bilingual (中文 / English) rollout — handoff

Branch: `feat/bilingual-complete-20260908` (off current `main`).
Goal: every screen bilingual, Chinese default, English via an in-app toggle.

## What is DONE (committed on this branch)

1. **i18n framework** — `apps/web/src/i18n/`
   - `LanguageProvider` — holds the active locale, persists to `localStorage` (`aivoya_locale`), sets `<html lang>`. `useLanguage()` returns `{ locale, setLocale, t, number, date, percent }`.
   - `useLanguage()` **falls back to a Chinese default** when used outside a provider, so unit tests that render a component in isolation don't crash and render identical Chinese.
   - `LanguageToggle` — the 中文 / EN switch (mounted in the top bar).
   - `translate()` — `{var}` interpolation; unknown keys fall back to the Chinese entry, then the key itself (never throws).
   - `DisplayText` / `OriginalContent` — helpers to translate app copy while rendering source/user data byte-for-byte.
2. **Parallel-safe catalogs**
   - `catalog.ts` auto-merges **every** `apps/web/src/i18n/catalogs/*.ts` via `import.meta.glob`. Adding a new per-area catalog needs **no edit** to any shared file → no merge conflicts between parallel translators.
   - `TranslationKey` is `string` (a relaxed type), so new keys don't require editing a central union.
   - `catalogs/core.ts` — rebuilt clean from the CURRENT app; ~48 shell-only keys, no stale entries.
3. **App shell fully localized** — `apps/web/src/components/layout/AppLayout.tsx` (sidebar nav, titles, breadcrumbs, account + notification menus, search box, aria-labels). Use this file as the worked example.

Verify current state (needs **Node 24** — `nvm use 24`; Node 20 segfaults):
```
cd apps/web && npx vitest run src/i18n/     # 9 tests pass
```
Typecheck note: `npm run typecheck` shows ~87 PRE-EXISTING errors in 6 unrelated server files (stale build on a fresh checkout) — they exist on clean `main` too and are NOT from this work. This branch's own files are type-clean.

## What REMAINS (~154 .tsx files with Chinese)

Localize these areas. Each is independent — one catalog file per area, keys namespaced by area (`dashboard.*`, `leads.*`, …):

| Area | Files (all non-test .tsx) |
|---|---|
| dashboard | `components/pages/dashboard/**` + `pages/Dashboard.tsx` |
| products | `components/pages/products/**` + `pages/Products.tsx` + `pages/ProductDetail.tsx` |
| content | `components/pages/content/**` + `pages/Content.tsx` |
| search | `components/pages/search/**` + `pages/Search.tsx` |
| leads | `components/pages/leads/**` + `pages/Leads.tsx` |
| campaigns | `components/pages/campaigns/**` + `pages/Campaigns.tsx` + `pages/CampaignDetail.tsx` |
| inbox | `components/pages/inbox/**` + `pages/Inbox.tsx` |
| analytics | `components/pages/analytics/**` + `pages/Analytics.tsx` |
| agents | `components/pages/agents/**` + `pages/Agents.tsx` |
| settings | `components/pages/settings/**` + `pages/Settings.tsx` |
| shared | `components/shared/**` |
| layout | `components/layout/CommandPalette.tsx` + `CreditBalanceBox.tsx` |
| auth | `pages/Login.tsx` + `pages/Register.tsx` + `pages/PageStub.tsx` |

Find remaining Chinese: `grep -rlP "\p{Han}" <dir> --include="*.tsx" | grep -v .test.`

## The pattern (repeat per file)

1. Add once: `import { useLanguage } from '@/i18n/LanguageProvider'`
2. In the component body: `const { t } = useLanguage()`
3. Replace Chinese UI text: `{t('<area>.someKey')}` (interpolate: `t('<area>.k', { count: n })` with `{count}` in the value).
4. Add the string to `apps/web/src/i18n/catalogs/<area>.ts`:
   ```ts
   import { defineMessages } from "../types"
   export default defineMessages({
     zh: { "<area>.someKey": "原始中文" },   // EXACT original string, char-for-char
     en: { "<area>.someKey": "Natural English" },
   })
   ```

### Rules
- **zh value = the exact original Chinese**, so default rendering is unchanged and existing tests stay green.
- **Translate UI copy only** (labels, buttons, headings, placeholders, tooltips, empty states, toasts, aria-labels). **Never translate data** — person/company names, email bodies, product names, anything from props/API. When unsure, leave it.
- Skip `*.test.tsx` / `*.test.ts`.
- Keep `{placeholders}` identical in both languages.

## Recommended: turn on the completeness guard
The old (stale) branch `feat/bilingual-toggle-20260807` has `scripts/check-interface-copy.mjs` — it scans `pages`, `components/layout`, `components/pages`, `components/shared` for Han and fails when untranslated Chinese remains. Port it and wire `"check:i18n": "node ../../scripts/check-interface-copy.mjs"` so CI **prevents new Chinese from ever creeping back in** once the migration is done. That is the durable end-state.

## Conflict strategy
`main` moves fast. Do this in small per-area PRs, each rebased on latest `main` right before merge; the guard then keeps things English-clean going forward.
