# Go-to-Market Pricing + Billing UI Redesign

## Context

aivoya-pro is going to market. Two things are needed:

1. **A pricing & credit structure** for customers, priced for the **China market (RMB)**, that earns margin over the real cost of the paid APIs the product calls.
2. **A redesign of the billing/usage screen** (`BillingSection.tsx`) so an everyday, non-technical user instantly understands what they have left — plus a **"购买额度" (Buy credits)** and **"变更套餐" (Upgrade/downgrade)** action.

Today the app already has the *plumbing* for this (versioned `Plan` → `PlanEntitlement` → `TenantSubscription` → `QuotaBucket` → immutable `UsageLedger`, and real per-provider cost tracking via `ProviderUsageEntry`), but **only one dev plan is seeded, there is no payment integration, and no self-serve upgrade/buy flow.** The screenshot the user shared is a *richer target design* than what's currently coded — the live `BillingSection.tsx` is simpler. We redesign toward the screenshot and add the two actions, recording purchase/upgrade **intent** (notify account manager) rather than charging money — matching the current 增购 toast pattern.

Decisions confirmed with user: China-first RMB · keep 4 meters (simplify labels) · buy/upgrade = intent + notify manager · tiers Free → Pro → Team → Enterprise.

---

## PART A — Pricing & Credit Structure (business plan)

### A1. The real cost drivers (what each meter actually spends)

The app tracks true provider cost per call in `ProviderUsageEntry` (`credits`, `newCallCount`, `cachedCallCount`) — file `apps/web/src/server/search-leads-api.ts`. Map of the 4 customer meters + add-on to providers:

| Customer meter | Providers behind it | Cost profile | Notes |
|---|---|---|---|
| **客户搜索** (buyer search) | ImportYeti + Apollo (`organization_search`, up to ~100 `people_search`) + Outscraper (maps + verify) + PeopleDataLabs | **HIGH — the main COGS.** One run fans out to many paid calls | Durable provider cache (just merged to main) cuts repeat-view cost to ~0 |
| **验证额度** (verification) | ZeroBounce / Everify (email) + Apollo/PDL enrichment + Outscraper business-verify | Medium | Per-email / per-contact |
| **内容生成** (content) | OpenAI text + `gpt-image` image (optionally AIVO factory-tour video) | Medium–high (images/video) | China lever: swap to Volcengine 豆包 / Jimeng to cut cost (see A5) |
| **AI 任务** (agent tasks) | OpenAI text (agent orchestration) | Low | Cheapest meter; use it as the "generous" number |
| **数字人训练** (digital human) — add-on | HeyGen avatar train + per-video render | High, one-time per avatar | Sell as paid add-on, not bundled |

**Action before locking prices:** pull 2–4 weeks of real `UsageLedger` / `ProviderUsageEntry` data and compute **blended ¥ cost per search run** and **per content generation**. Those two numbers set the price floor. Everything below is a recommended starting sheet to validate against that data — **search must never retail below its blended provider cost.**

### A2. Recommended plan tiers (RMB, China-first)

Anchor = the Enterprise numbers already in the screenshot (30k / 3k / 5k / 200). Lower tiers ladder down from it. Prices assume **annual billing preferred** (Chinese B2B norm) with **2 months free vs monthly**.

| | **免费试用 Free** | **专业版 Pro** | **团队版 Team** | **企业版 Enterprise** |
|---|---|---|---|---|
| Positioning | Acquisition / trial | Solo exporter / small seller | SME with a sales team | Large exporter / brand |
| AI 任务 / mo | 100 | 3,000 | 10,000 | 30,000 |
| 客户搜索 / mo | 20 | 300 | 1,000 | 3,000 |
| 验证 / mo | 50 | 500 | 2,000 | 5,000 |
| 内容生成 / mo | 10 | 30 | 80 | 200 |
| 数字人训练 | demo only | 1 形象 | 2 形象 | 定制 |
| Seats | 1 | 1 | 5 | 不限 |
| Support | 社区 | 工单 | 优先工单 | 专属客户经理 · 7×24 |
| **Price** | **¥0** (14–30 day cap) | **¥399/mo · ¥3,990/yr** | **¥1,299/mo · ¥12,990/yr** | **定制（销售，锚 ¥50,000+/yr）** |

This sits in the right band for China export-lead tools (图灵搜 ~¥3–8k/yr, 腾道 ~¥10–30k/yr). Pro undercuts to win self-serve; Enterprise stays sales-led (matches today's 企业版 + 联系客户经理 reality).

### A3. À-la-carte top-up packs ("购买额度" / 增购)

For users who run out mid-cycle without forcing an upgrade. Priced **above blended cost**, slightly **above** the in-plan effective rate (top-ups should never be cheaper per unit than the plan):

| Pack | Amount | Price | ¥/unit |
|---|---|---|---|
| 海外买家搜索包 | 100 searches | ¥299 | ¥2.99 |
| 邮箱/公司验证包 | 1,000 | ¥99 | ¥0.10 |
| 营销内容生成包 | 50 | ¥199 | ¥3.98 |
| AI 任务包 | 5,000 | ¥99 | ¥0.02 |
| 数字人形象 | 1 avatar (train + N videos) | ¥499 起 | one-time |

> Validate the search pack against A1's blended cost — if a search truly costs ¥3–8 in provider calls, raise the pack to ¥399/100 or reduce the fan-out (cap Apollo `people_search` depth on lower tiers).

### A4. Margin & guardrails

- **Target gross margin ≥ 65%** on each meter after blended provider cost.
- **Tier the fan-out, not just the number:** lower tiers should call fewer paid providers per search (e.g. Pro = ImportYeti + light Apollo; Enterprise = full enrichment). This protects margin far more than the raw quota number. Lever lives in the provider limits in `.env` (`OUTSCRAPER_*_LIMIT`, `PEOPLEDATALABS_MAX_*`, Apollo enrichment flags).
- **Cache is margin:** the durable provider cache means repeat company views are ~free. Surface "缓存复用" savings in the UI (see Part B) — it's a trust + value story.
- **Free tier abuse:** cap Free by time (30 days) AND quota, require WeChat/phone verify.

### A5. China-market specifics

- **Payment rails (later, when moving off intent-only):** WeChat Pay + Alipay + **对公转账 (corporate bank transfer)**. B2B China buyers expect transfer + **增值税发票 (fapiao)**; Enterprise needs **专用发票**. Put "支持对公转账 / 开票" on the pricing page — it closes deals.
- **Billing cadence:** default to **annual**; Chinese buyers budget yearly. Show monthly only as a smaller toggle.
- **Cost lever — domestic AI:** user has a China-registered server with Volcengine/Jimeng access. Routing 内容生成 (text→豆包/Doubao, image→Jimeng) and agent tasks through domestic providers instead of OpenAI **cuts COGS and latency for China customers** and avoids cross-border API friction. Recommend a per-tenant "AI 供应商" routing flag; keep OpenAI for cross-border tenants later.
- **数字人 as the hook:** digital-human (数字人) is hot in China live-commerce. Position it as the premium differentiator and a clear upsell (paid add-on, per A3).
- **Support channel:** 企业微信 / WeChat, not email-first.
- **Price psychology:** ¥399 / ¥1,299 style endings; lead with annual "省 2 个月".

### A6. Deliverable for the user

A one-page pricing sheet (this table set) + a short internal note: "before launch, run the `UsageLedger` cost query, confirm search retail > blended cost, and set Apollo fan-out caps per tier." No code required for Part A — it's a business artifact. (Optional follow-up: seed the four real `Plan` rows + `PlanEntitlement` limits so `/api/v1/me` returns them — see Part B4.)

---

## PART B — Billing UI Redesign (`BillingSection.tsx`)

Goal: make `apps/web/src/components/pages/settings/BillingSection.tsx` instantly readable for a non-technical user, and add **购买额度** + **变更套餐** actions that record intent and notify the account manager.

### B1. Redesign the usage screen (make it intuitive)

Edit `BillingSection.tsx`. Reuse existing design-system pieces (all present): `@/components/ui/card`, `@/components/ui/button`, `@/components/ui/dialog`, `@/components/ui/tooltip` (add if missing — Radix), `@/components/ui/progress`, `sonner` toast, framer-motion, Tailwind `pine/amber/sand` tokens.

Changes:
1. **Lead with "剩余" not "已用".** Everyday users care about what's left. Show big **"还剩 N 次"** per meter, with `used / limit` as secondary mono text. Add **days-to-reset** ("9 月 1 日重置 · 还有 24 天").
2. **Plain-language labels + one-line "what spends this"** via a small `?` tooltip. Replace the `ENTITLEMENT_LABELS` map:
   - `buyer.discovery.runs` → **"海外买家搜索"** · tip「每运行一次客户搜索扣 1 次」
   - `content.generate-text` → **"营销内容生成"** · tip「每生成一篇文案或一张图扣 1 次」
   - verification meter → **"邮箱与公司验证"** · tip「每验证一个邮箱/公司扣 1 次」
   - `phase0.test.jobs` → **"AI 智能体任务"** · tip「AI 每跑一个自动化任务扣 1 次」
3. **Color-coded status:** green normally, **amber ≥ 80%**, **red ≥ 95%**, with a gentle "额度不足，建议购买额度" nudge that opens the Buy dialog.
4. **Keep the dark plan card** but add the plan name as a **badge** (免费试用 / 专业版 / 团队版 / 企业版) and two primary buttons top-right: **购买额度** and **变更套餐** (Enterprise still also shows 联系客户经理).
5. **Fold the "买家情报 demo 用量" tiles** (买家搜索项目 / 已缓存买家 / 活动草稿 / 缓存复用 — labels already in `apps/web/src/lib/buyer-intelligence/provider-readiness.ts`) into a collapsible "缓存为你省下的调用" detail — framed as savings, not raw stats.
6. **数字人训练额度** row: keep, wire its 增购 button into the same Buy-credits dialog (preselect the 数字人 pack) instead of a bare toast.

### B2. New component — `BuyCreditsDialog.tsx`

`apps/web/src/components/pages/settings/BuyCreditsDialog.tsx`. Reuse `ui/dialog.tsx` (pattern: `apps/web/src/components/pages/settings/LinkedInConnectionDialog.tsx`).
- Props: `open`, `onOpenChange`, optional `preselectPack`.
- Renders the A3 packs as selectable `Card`s (name, amount, ¥ price, ¥/unit), a quantity stepper, a live total, and a note「支持对公转账 · 可开具发票」.
- Submit → `POST /api/v1/me/billing-intent` (B4) → success toast「购买意向已记录，客户经理将携报价与您联系」→ close.

### B3. New component — `ChangePlanDialog.tsx`

`apps/web/src/components/pages/settings/ChangePlanDialog.tsx`. Same dialog primitive.
- Shows the four tiers (A2) as comparison `Card`s with the current plan highlighted and quotas listed; Enterprise card → 联系客户经理.
- Selecting a different tier → `POST /api/v1/me/billing-intent` with `{ kind: 'plan_change', from, to }` → toast → close. Supports both upgrade and downgrade (downgrade note: 生效于下个账单周期).

### B4. One small backend addition — intent endpoint

The **only** new server code. Add `POST /api/v1/me/billing-intent` near the existing me/auth module (`apps/api/src/auth/me.service.ts` + its controller).
- Body: `{ kind: 'credit_pack' | 'plan_change', packKey?, quantity?, targetPlan?, note? }`.
- Persist a lightweight `BillingIntent` row (tenantId, actorId, payload, createdAt) — mirror an existing simple write/model; if a dedicated table is unwanted, log + write to an existing audit/`UsageLedger`-style sink. Notify: reuse the account-manager fields already on `Tenant` (`accountManagerName/Email`) to address the notification.
- Return `{ ok: true }`. No payment, no quota mutation.

This keeps the promise "record intent + notify manager" real (sales sees the request) without building payments.

### B5. (Optional, recommended) Seed the 4 real plans

So `/api/v1/me` shows the right plan name + quotas per tier, add Free/Pro/Team/Enterprise as `Plan` + `PlanEntitlement` rows via the existing seed/provisioning path (`packages/database/prisma/seed.ts`, `packages/database/src/admin/integration-content-quota-provisioning.ts`). Not required for the UI to render (it reads whatever `/api/v1/me` returns) but makes the demo real. Can be a fast follow.

### B6. Files touched

- **Edit:** `apps/web/src/components/pages/settings/BillingSection.tsx` (redesign + wire buttons)
- **New:** `apps/web/src/components/pages/settings/BuyCreditsDialog.tsx`
- **New:** `apps/web/src/components/pages/settings/ChangePlanDialog.tsx`
- **New (small):** `POST /api/v1/me/billing-intent` — controller + service near `apps/api/src/auth/me.*`
- **Edit:** `apps/web/src/components/pages/settings/BillingSection.test.tsx` (cover new labels, remaining-count phrasing, dialog open, intent post)
- **Add if missing:** `apps/web/src/components/ui/tooltip.tsx` (Radix tooltip) — check first; may already exist
- **Optional:** plan seed in `packages/database/prisma/seed.ts`

---

## Verification

1. **Run the app** (web + api) and go to `/settings#billing`.
2. Meters show **"还剩 N 次"**, plain-language labels, tooltips, and amber/red near limits.
3. Click **购买额度** → dialog lists RMB packs, quantity/total works, submit fires `billing-intent` POST and shows the success toast.
4. Click **变更套餐** → four tiers render with current plan highlighted; selecting another fires the intent POST.
5. 数字人 增购 opens the Buy dialog preselected on the 数字人 pack.
6. `curl -XPOST /api/v1/me/billing-intent` returns `{ ok: true }` and persists/logs a row addressed to the tenant's account manager.
7. **Tests:** `pnpm --filter web test BillingSection` (or repo test cmd) green; add a service test for the intent endpoint. Run typecheck/lint before pushing (per Git rules — feature branch → PR).

## Out of scope (future)

Real WeChat Pay / Alipay / 对公转账 checkout + automatic quota top-up (Part A5), domestic AI routing flag, and automatic plan provisioning on payment. All flagged as fast-follows once intent volume proves demand.
