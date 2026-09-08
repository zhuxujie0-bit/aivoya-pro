# Product Manual Golden Path Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make production generate, persist, preview, and download a real mosquito-lamp product manual from the compressed source catalogue while keeping remote main untouched.

**Architecture:** Fix admission first with an explicit operator-only quota provisioner, then deploy the resulting integration SHA and execute one production golden path through Kimi WebBridge. Every code fix lives on a short branch based on the integration lane; provider and persistence failures remain explicit and never fall back to fixtures or placeholders.

**Tech Stack:** Node.js 24, TypeScript, NestJS, PostgreSQL/Prisma 7, `pg`, React 19, GitHub Actions, Kimi WebBridge.

**Spec:** `docs/superpowers/specs/2026-09-02-web-cloud-integration-baseline-design.md`

## Global Constraints

- Canonical repository is `hackcrr/aivoya-pro`; use remote `personal` and account `Ming-Sir-69`.
- Read-only control is `personal/main@f3ac99992a61b16db4eb7929bd466750889a7504`.
- Candidate and PR base is `integration/content-pipeline-test-20260901@bc098e402492e83672e9178066c235e17e627668` until a verified successor is created.
- Never push or merge `main`; never touch Desktop files; do not use Local Forge.
- Product parsing quota is `product.parse`, current UTC month, limit `1000`.
- Content-asset quota is the current contract `phase0.test.jobs` / `development`, limit `1000`.
- Quotas are created only by an explicit operator command; request paths never auto-provision or bypass admission.
- Production product-manual generation uses real cloud providers and `gpt-image-2`; no local Codex, fixture, mock, or placeholder success.
- Keep every generated test asset. Do not delete or overwrite existing product, Knowledge, or ContentAsset rows.
- Automated verification is limited to the smallest focused proof plus repository PR/deploy smoke. Functional acceptance is one production Kimi WebBridge golden path.
- Computer Use is unavailable in the current TUI because `NODE_REPL_TRUSTED_SERVICES` does not trust `@oai/sky`; do not depend on it.

---

### Task 1: Make missing parse entitlement an explicit API outcome

**Files:**
- Create: `apps/api/src/products/products.errors.test.ts`
- Modify: `apps/api/src/products/products.errors.ts`

**Interfaces:**
- Consumes: `QuotaError` from `@aivoya/database`.
- Produces: `rethrowProductError(new QuotaError('QUOTA_BUCKET_NOT_FOUND'))` throws `ProductHttpError` with HTTP `409` and response code `PRODUCT_PARSE_NOT_ENTITLED`.

- [ ] **Step 1: Write the failing error-mapping test**

```ts
import { describe, expect, it } from 'vitest'
import { QuotaError } from '@aivoya/database'
import { ProductHttpError, rethrowProductError } from './products.errors.js'

describe('rethrowProductError', () => {
  it('maps a missing product.parse bucket to a stable not-entitled response', () => {
    let thrown: unknown
    try { rethrowProductError(new QuotaError('QUOTA_BUCKET_NOT_FOUND')) } catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(ProductHttpError)
    expect((thrown as ProductHttpError).getStatus()).toBe(409)
    expect((thrown as ProductHttpError).getResponse()).toEqual({ code: 'PRODUCT_PARSE_NOT_ENTITLED' })
  })

  it('does not misclassify an unknown quota failure', () => {
    const source = new QuotaError('QUOTA_OPERATION_CONFLICT')
    expect(() => rethrowProductError(source)).toThrow(source)
  })
})
```

- [ ] **Step 2: Run RED**

Run: `npm test --workspace @aivoya/api -- src/products/products.errors.test.ts`

Expected: the missing-bucket assertion fails because the original `QuotaError` escapes.

- [ ] **Step 3: Add the one explicit mapping**

In `rethrowProductError`, retain the existing `QUOTA_EXCEEDED` branch and add only:

```ts
if (error instanceof QuotaError && error.code === 'QUOTA_BUCKET_NOT_FOUND') {
  throw new ProductHttpError('PRODUCT_PARSE_NOT_ENTITLED', 409)
}
```

Do not map other `QuotaError` values.

- [ ] **Step 4: Run GREEN and typecheck**

Run:

```bash
npm test --workspace @aivoya/api -- src/products/products.errors.test.ts
npm run typecheck --workspace @aivoya/api
git diff --check
```

Expected: focused tests and typecheck exit `0`.

- [ ] **Step 5: Commit the API slice**

```bash
git add apps/api/src/products/products.errors.ts apps/api/src/products/products.errors.test.ts
git commit -m "fix(products): report missing parse entitlement"
```

### Task 2: Add an idempotent integration-content quota provisioner

**Files:**
- Create: `packages/database/src/admin/integration-content-quota-provisioning.ts`
- Create: `packages/database/src/admin/integration-content-quota-provisioning.test.ts`
- Create: `packages/database/src/admin/integration-content-quota-cli.ts`
- Create: `packages/database/src/admin/integration-content-quota-cli.test.ts`
- Modify: `packages/database/package.json`
- Modify: `package.json`

**Interfaces:**
- Produces: `parseIntegrationContentQuotaInput(value)`.
- Produces: `provisionIntegrationContentQuota(databaseUrl, input)`.
- Input shape:

```ts
type IntegrationContentQuotaInput = Readonly<{
  tenantId: string
  tenantSlug: string
  requestId: string
  productParseLimit: 1000
  contentAssetLimit: 1000
  now: string
}>
```

- Output shape:

```ts
type IntegrationContentQuotaResult = Readonly<{
  status: 'PROVISIONED' | 'NOOP'
  planKey: string
  planVersion: number
  productParsePeriod: string
  productParseLimit: '1000'
  contentAssetPeriod: 'development'
  contentAssetLimit: '1000'
}>
```

- [ ] **Step 1: Write RED input-contract tests**

Test that parsing accepts only:

- a UUID tenant ID;
- a lowercase tenant slug matching `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`;
- a UUID request ID;
- exact numeric limits `1000`;
- an offset-aware ISO timestamp.

Reject extra keys, empty/uppercase/path-like slugs, alternate limits, invalid dates, and missing fields with
`IntegrationContentQuotaError('INPUT_INVALID')`.

- [ ] **Step 2: Run input tests RED**

Run: `npm test --workspace @aivoya/database -- src/admin/integration-content-quota-provisioning.test.ts`

Expected: FAIL because the module is absent.

- [ ] **Step 3: Implement the input contract and UTC period derivation**

Use Zod strict parsing. Derive `productParsePeriod` with `new Date(input.now).toISOString().slice(0, 7)` and require the parsed instant to be valid.

- [ ] **Step 4: Write RED database-operation tests around an injected query port**

Define a narrow internal port:

```ts
type OwnerQueryPort = Readonly<{
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    values?: readonly unknown[],
  ): Promise<{ rows: Row[]; rowCount: number | null }>
}>
```

Tests must prove, in order:

1. tenant context is set from the validated UUID before any FORCE-RLS table access; the tenant is then locked by exact ID + slug and must be `ACTIVE`;
2. entitlement definitions are created or validated as `QUOTA` with units `file` and `job`;
3. exactly one existing ACTIVE subscription is required and its current plan key/version is returned without creating, replacing, publishing, or mutating a plan or subscription;
4. missing integration-only quota buckets are created under that subscription for `product.parse/<UTC YYYY-MM>` and `phase0.test.jobs/development`;
5. exact existing buckets replay; different subscription, limit, used/reserved overflow, or duplicate ambiguity fails closed;
6. a second identical invocation returns `NOOP` and creates no new rows;
7. the result and thrown errors contain no database URL or raw query detail.

Production evidence showed that the canonical demo tenant already has an active plan with lead entitlements and `phase0.test.jobs`. This
operator command must augment only its quota-bucket enforcement state; it must not replace that plan, create a competing ACTIVE subscription,
or attempt to mutate published plan entitlements. `product.parse` therefore need not appear in `/api/v1/me`; functional verification is the
real parse reservation and job, plus the redacted provision result.

- [ ] **Step 5: Run operation tests RED**

Run: `npm test --workspace @aivoya/database -- src/admin/integration-content-quota-provisioning.test.ts`

Expected: FAIL on the first missing production behavior.

- [ ] **Step 6: Implement the owner transaction**

Follow `preset-account-provisioning.ts`:

- connect with `pg.Client` using only the supplied `DATABASE_DIRECT_URL`;
- `BEGIN`, `SET LOCAL ROLE aivoya_owner`, set tenant/request context from the validated tenant UUID, then lock and validate the exact tenant ID + slug;
- require exactly one existing ACTIVE subscription and keep its plan/subscription unchanged;
- make definition/bucket/audit writes in the same transaction;
- write one audit row with action `INTEGRATION_CONTENT_QUOTA_PROVISIONED`, system actor ID, tenant resource, active plan key/version, periods and limits;
- `COMMIT` only after complete validation;
- on any error `ROLLBACK`; translate known states to stable codes and return no raw SQL/connection detail;
- always close the client.

- [ ] **Step 7: Implement the stdin JSON CLI and tests**

Match `preset-account-cli.ts` behavior:

- require `DATABASE_DIRECT_URL` without printing it;
- cap stdin at 16 KiB;
- parse one strict JSON object;
- emit one compact JSON result to stdout;
- emit only `{ "code": "..." }` to stderr on failure;
- never echo input, SQL, environment, or credentials.

Add scripts:

```json
// packages/database/package.json
"db:provision-integration-content-quota": "tsx src/admin/integration-content-quota-cli.ts"

// root package.json
"db:provision-integration-content-quota": "npm run db:provision-integration-content-quota --workspace @aivoya/database"
```

- [ ] **Step 8: Run GREEN and package checks**

Run:

```bash
npm test --workspace @aivoya/database -- src/admin/integration-content-quota-provisioning.test.ts src/admin/integration-content-quota-cli.test.ts
npm run typecheck --workspace @aivoya/database
npm run lint --workspace @aivoya/database
npm run db:validate
git diff --check
```

Expected: all commands exit `0`.

- [ ] **Step 9: Commit the provisioner slice**

Explicitly stage only the six files owned by this task, then commit:

```bash
git commit -m "feat(database): provision integration content quota"
```

### Task 3: Add an explicit branch-deploy provisioning switch

**Files:**
- Modify: `.github/workflows/deploy-production.yml`
- Modify: `scripts/deploy-workflow.test.mjs`
- Regression only, do not modify: `scripts/deploy-production.test.mjs`

**Interfaces:**
- Adds `workflow_dispatch` inputs:
  - `provision_integration_content_quota` boolean, default `false`;
  - `content_quota_tenant_id` string, default empty;
  - `content_quota_tenant_slug` string, default empty;
  - `content_quota_request_id` string, default empty.
- Existing `push main` deployment remains byte-for-byte behaviorally unchanged because provisioning defaults off.

- [ ] **Step 1: Write RED workflow contract tests**

Assert that:

- provisioning is reachable only for `workflow_dispatch` with the boolean true;
- true requires the exact integration branch name, a UUID tenant ID, a valid tenant slug, and UUID request ID;
- false rejects non-empty provisioning fields;
- main push cannot enter provisioning;
- the remote command consumes compact JSON via stdin and preserves only `DATABASE_DIRECT_URL`;
- no input or secret value is printed;
- the quota command runs only after exact-SHA deployment succeeds;
- provisioning failure makes the workflow fail without claiming rollback of the already healthy release.

- [ ] **Step 2: Run RED**

Run:

```bash
scripts/use-node24 node --test scripts/deploy-workflow.test.mjs scripts/deploy-production.test.mjs
```

Expected: FAIL because the workflow has no provisioning inputs or guarded command.

- [ ] **Step 3: Implement guarded workflow inputs and remote command**

Inside the existing `Deploy exact commit` shell step:

1. validate dispatch flag, exact branch, tenant UUID, slug and request UUID before creating SSH material;
2. deploy with the existing `deploy-prebuilt.sh` unchanged;
3. when explicitly enabled, build the fixed-limit JSON payload without credentials;
4. send payload on stdin to a remote command that sources `/opt/aivoya/shared/.env`, enters `/opt/aivoya/current`, and runs
   `npm run db:provision-integration-content-quota` as the `aivoya` user while preserving only `DATABASE_DIRECT_URL`;
5. keep GitHub log output limited to the CLI's redacted result/error code.

- [ ] **Step 4: Run GREEN and workflow smoke**

Run:

```bash
scripts/use-node24 node --test scripts/deploy-workflow.test.mjs scripts/deploy-production.test.mjs
git diff --check
```

Expected: all tests pass and the main-push fixture remains unchanged.

- [ ] **Step 5: Commit the workflow slice**

```bash
git add .github/workflows/deploy-production.yml scripts/deploy-workflow.test.mjs
git commit -m "ci: provision integration content quota explicitly"
```

### Task 4: Deliver the quota module to the integration lane

**Files:**
- No new source files; Git and GitHub state only.

**Interfaces:**
- Produces a Ready PR whose base is `integration/content-pipeline-test-20260901`.
- Produces a successor integration SHA containing Tasks 1–3 without modifying remote main.

- [ ] **Step 1: Verify branch scope**

Run:

```bash
git status --short
git diff --check personal/integration/content-pipeline-test-20260901...HEAD
git log --oneline personal/integration/content-pipeline-test-20260901..HEAD
```

Expected: clean worktree; only quota/error/workflow files and intentional commits are present.

- [ ] **Step 2: Run the local delivery boundary**

Run:

```bash
git diff --check personal/integration/content-pipeline-test-20260901...HEAD
git status --short
```

Expected: diff check exits `0`; the worktree is clean after the task commits. Broad repository typecheck/regression remains delegated to the
existing GitHub PR smoke and is not duplicated locally.

- [ ] **Step 3: Push the short branch and create the PR**

Push to remote `personal`, create a Ready PR with base `integration/content-pipeline-test-20260901`, and immediately report PR number, URL,
Ready state, base/head SHA, verified checks and unverified production mutation.

- [ ] **Step 4: Watch GitHub smoke**

Do not merge on red. If smoke fails, fix only the evidenced defect on the same module branch, push a new commit, and watch again.

- [ ] **Step 5: Merge into the integration candidate, not main**

After smoke succeeds, merge the module branch into the integration worktree with a non-fast-forward merge commit, run `git diff --check`, push
the integration successor, and keep #104 Draft.

### Task 5: Deploy, provision, and execute the production golden path

**Files:**
- No repository edits unless production evidence reveals a new bounded defect.
- Canonical document input: `data/开发测试资产/products/ningbo-catalog-2025/source/2025-product-catalog-compressed.pdf`.
- Required visual companion for the current visual-first brochure pipeline: the genuine `p06-right-detail.png` extracted from that catalogue.

**Interfaces:**
- Deployment target is the exact integration successor SHA.
- Kimi WebBridge session is `aivoya-product-manual-golden-path`.
- Functional output is a canonical downloadable product-manual PDF.

- [ ] **Step 1: Dispatch exact-SHA production deployment with explicit provisioning enabled**

Use the current production tenant UUID + slug and a fresh UUID request ID obtained without printing credentials or session data. Dispatch
`deploy-production.yml` from the integration ref with provisioning true, then monitor to a terminal conclusion.

- [ ] **Step 2: Verify deployment and quota state**

Verify independently:

- GitHub run conclusion is success and head SHA matches the integration successor;
- GitHub Deployment state is success;
- `/.release-commit` equals that SHA;
- `/health/live` and `/health/ready` are 200;
- the redacted provision result reports both exact bucket limits and the existing active plan identity; authenticated `/api/v1/me` keeps its
  pre-existing entitlement set intact.

- [ ] **Step 3: Start the Kimi network capture and prepare both genuine sources**

Use the existing canonical `p06-right-detail.png` association when still present and upload the compressed PDF with Kimi's upload action.
Capture the canonical upload, parts, complete, Product, ProductFile and parse requests. Both files must reach `PARSED`; do not print cookies or
response credentials.

- [ ] **Step 4: Observe parse and Knowledge to completion**

Record timestamps and IDs. Poll existing job/file/Knowledge APIs and DOM state conditionally, without arbitrary rapid retries. Require:

- ParseJob accepted and Worker started;
- ProductFile reaches `PARSED`;
- Knowledge count becomes positive;
- evidence remains source-bound;
- a full page refresh keeps the same product and Knowledge visible.

If a stage fails, stop the paid chain, preserve the request/job IDs and safe error, and open one new bounded repair branch from the current
integration SHA. Do not retry the same paid action until the root cause is fixed.

- [ ] **Step 5: Generate the product manual with real providers**

Open the canonical generation dialog for the parsed mosquito-lamp product, confirm automatic source binding, select `PRODUCT_MANUAL`, and
submit once. Capture GenerationJob stages and provider truth. Require no placeholder/fixture output.

Require `truthLabel=PROVIDER_GENERATED`, image transport/model provenance `gpt-image-2`, and no `local-placeholder-*` provider IDs. Report
explicitly that the current provider consumes the visual companion while the PDF contributes persisted canonical Knowledge; do not claim
PDF-only brochure support.

- [ ] **Step 6: Verify materialization and persistence**

Require a canonical `ContentAsset`/version, preview it, refresh the page, confirm it remains present, download the PDF, and retain every
generated asset. Record timings as observations, not pass/fail thresholds.

- [ ] **Step 7: Hand the final manual to the owner**

Open the generated PDF in the real browser. Report functional evidence and remaining risks. 铭哥 performs only content, commercial-expression,
and visual-quality acceptance.

### Task 6: Close the first checkpoint without widening scope

**Files:**
- No repository files. Record the closeout in the existing PR and current Codex conversation; do not create an asset-retention system or a
  second project-status document.

- [ ] **Step 1: Audit the spec exit conditions**

Mechanically verify all nine conditions in design section 11 against current GitHub, production, browser, API, job and asset evidence.

- [ ] **Step 2: Report verified and unverified work separately**

Explicitly list skipped broad regressions, deferred preset/retention work, other content types, Desktop, and any unresolved provider variability.

- [ ] **Step 3: Keep the Goal active unless every design exit condition and owner manual acceptance are satisfied**

Do not redefine completion around a green deploy, a parsed file, or a generated-but-unaccepted PDF.
