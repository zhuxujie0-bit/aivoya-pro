# GitHub Actions VPS Auto Deploy Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically validate every `main` commit and deploy that exact commit to the existing Aivoya VPS with backups, atomic release links, health checks, and safe application rollback.

**Architecture:** A minimal GitHub Actions workflow validates and archives the triggering commit, uploads it through SSH, and invokes one versioned Bash deployment entry point. The VPS script builds into immutable backend and website release directories, backs up production, applies Prisma migrations while the old services remain online, then switches both `current` symlinks together and rolls application links back if health checks fail.

**Tech Stack:** GitHub Actions YAML, Bash 5, OpenSSH/SCP, Node.js 24, npm 11, Prisma 7, PostgreSQL 16 tools, systemd, Nginx, Node's built-in test runner.

**Spec:** `docs/superpowers/specs/2026-08-18-github-actions-vps-auto-deploy-design.md`

## Global Constraints

- Only `push` events on `main` automatically deploy; retain `workflow_dispatch` for manual reruns.
- The GitHub Environment is exactly `VPS_HOST`; its Secrets are exactly `VPS_HOST`, `VPS_USER`, and `VPS_SSH_KEY`.
- Workflow permissions are exactly `contents: read`, and production runs queue instead of cancelling an in-progress deployment.
- Node.js must be major 24 and npm must be major 11.
- Never commit, upload, or echo `.env`, SSH keys, passwords, database URLs, caches, `node_modules`, or untracked files.
- Backend releases live at `/opt/aivoya/releases/<release-id>` with `/opt/aivoya/current`; website releases live at `/opt/aivoya-website/releases/<release-id>` with `/opt/aivoya-website/current`.
- Production configuration remains `/opt/aivoya/shared/.env`; deployment runs as root but application install/build commands run as `aivoya`.
- Run database migrations as `DATABASE_URL="$DATABASE_DIRECT_URL" npm run db:deploy`; never mark a failed migration applied and never reverse production migrations automatically.
- A build, backup, or migration failure must leave current links and running services unchanged; a post-switch health failure must restore both old links and restart the old applications.
- Do not delete databases, backups, old releases, Docker volumes, or user data.

---

### Task 1: Lock the workflow contract and add the production workflow

**Files:**
- Create: `scripts/deploy-workflow.test.mjs`
- Create: `.github/workflows/deploy-production.yml`
- Modify: `package.json`

**Interfaces:**
- Consumes: GitHub event SHA and the Environment Secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`.
- Produces: `/opt/aivoya/incoming/<40-char-sha>.tar.gz`, then calls `bash /opt/aivoya/incoming/deploy-production.sh <sha> /opt/aivoya/incoming/<sha>.tar.gz` over SSH.

- [ ] **Step 1: Write the failing workflow structure test**

Create `scripts/deploy-workflow.test.mjs`. Parse `.github/workflows/deploy-production.yml` with the repository's existing `yaml` package and assert the workflow's actual structure, security boundaries, and command ordering:

```js
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'

const source = readFileSync(new URL('../.github/workflows/deploy-production.yml', import.meta.url), 'utf8')
const workflow = parse(source)
const deploy = workflow.jobs.deploy

test('production workflow deploys main through the protected VPS environment', () => {
  assert.deepEqual(workflow.on.push.branches, ['main'])
  assert.deepEqual(workflow.on.workflow_dispatch, null)
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency.group, 'aivoya-production')
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(deploy.environment, 'VPS_HOST')
  assert.equal(deploy.env.PUPPETEER_SKIP_DOWNLOAD, '1')
})

test('validation completes before the exact commit is uploaded and deployed', () => {
  const commands = deploy.steps.filter((step) => step.run).map((step) => step.run).join('\n')
  const required = [
    'npm run verify:runtime',
    'npm run verify:web',
    'npm run verify:memory-boundary',
    'npm run verify:phase-one:production',
    'npm run db:validate',
    'npm run build',
    'npm --prefix website run build',
    'git archive',
    'scp',
    'deploy-production.sh',
  ]
  let previous = -1
  for (const marker of required) {
    const index = commands.indexOf(marker)
    assert.ok(index > previous, `${marker} must appear in deployment order`)
    previous = index
  }
  const checkout = deploy.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with['persist-credentials'], false)
  const deployment = deploy.steps.find((step) => step.name === 'Deploy exact commit')
  assert.deepEqual(deployment.env, {
    VPS_HOST: '${{ secrets.VPS_HOST }}',
    VPS_USER: '${{ secrets.VPS_USER }}',
    VPS_SSH_KEY: '${{ secrets.VPS_SSH_KEY }}',
  })
  assert.doesNotMatch(commands, /set -x/u)
})
```

Add `"test:deploy": "node --test scripts/deploy-workflow.test.mjs scripts/deploy-production.test.mjs"` to root `package.json`. The second path may not exist until Task 2, so run the focused test directly during this task.

- [ ] **Step 2: Run the workflow test and confirm the expected failure**

Run: `node --test scripts/deploy-workflow.test.mjs`

Expected: FAIL with `ENOENT` for `.github/workflows/deploy-production.yml`.

- [ ] **Step 3: Implement the minimal workflow**

Create `.github/workflows/deploy-production.yml` with:

```yaml
name: Deploy production

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: aivoya-production
  cancel-in-progress: false

jobs:
  deploy:
    environment: VPS_HOST
    runs-on: ubuntu-latest
    timeout-minutes: 45
    env:
      PUPPETEER_SKIP_DOWNLOAD: '1'
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
          cache: npm
      - run: npm install --global npm@11.17.0
      - run: npm ci --include=dev
      - run: npm run verify:runtime
      - run: npm run verify:web
      - run: npm run verify:memory-boundary
      - run: npm run verify:phase-one:production
      - run: npm run db:validate
      - run: npm run build
      - run: npm --prefix website ci --include=dev
      - run: npm --prefix website run build
```

Then add one `Deploy exact commit` shell step that sets `set -euo pipefail`, validates all three Secrets are non-empty, writes `VPS_SSH_KEY` to a `mktemp` file with mode `0600`, creates `~/.ssh/known_hosts` via `ssh-keyscan`, archives `${GITHUB_SHA}` with `git archive --format=tar.gz`, uploads the archive and `scripts/deploy-production.sh`, and invokes the uploaded script. Put secret values into step `env`, never interpolate them into workflow expressions inside shell source.

- [ ] **Step 4: Run the focused workflow test**

Run: `node --test scripts/deploy-workflow.test.mjs`

Expected: both workflow contract tests PASS.

- [ ] **Step 5: Commit the workflow boundary**

```bash
git add .github/workflows/deploy-production.yml scripts/deploy-workflow.test.mjs package.json
git commit -m "ci: add production deployment workflow"
```

---

### Task 2: Implement and contract-test the fail-safe VPS release script

**Files:**
- Create: `scripts/deploy-production.test.mjs`
- Create: `scripts/deploy-production.sh`

**Interfaces:**
- Consumes: positional arguments `<commit-sha> <archive-path>`; production configuration from `/opt/aivoya/shared/.env`.
- Produces: `/opt/aivoya/releases/<sha>-<utc>/`, `/opt/aivoya-website/releases/<sha>-<utc>/`, `/opt/aivoya/backups/<sha>-<utc>/`, updated `current` symlinks, and a single safe success line.
- Internal injectable test interface: `AIVOYA_DEPLOY_ROOT`, `AIVOYA_WEBSITE_ROOT`, `AIVOYA_SYSTEMD_DIR`, `AIVOYA_NGINX_CONFIG`, and `AIVOYA_DEPLOY_TEST_BIN` may override fixed paths only when `AIVOYA_DEPLOY_TEST_MODE=1`; production rejects these overrides.

- [ ] **Step 1: Write failing script contract tests**

Create `scripts/deploy-production.test.mjs` with `node:test`. Use `mkdtempSync`, temporary fake `bin` commands, and `spawnSync('bash', [script, ...])`. Cover these exact cases without connecting to the VPS:

```js
test('rejects non-SHA release identifiers before touching production', () => {
  const result = runDeploy(['main', '/tmp/archive.tar.gz'])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /invalid commit SHA/u)
})

test('migration failure leaves both current links and services untouched', () => {
  const fixture = createFixture({ migrationExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  assert.doesNotMatch(fixture.calls(), /systemctl stop/u)
})

test('health failure restores both old releases and restarts services', () => {
  const fixture = createFixture({ healthExit: 1 })
  const result = fixture.run()
  assert.notEqual(result.status, 0)
  assert.equal(readlinkSync(fixture.backendCurrent), fixture.oldBackend)
  assert.equal(readlinkSync(fixture.websiteCurrent), fixture.oldWebsite)
  assert.match(fixture.calls(), /systemctl restart aivoya-web-runtime\.service aivoya-api\.service aivoya-worker\.service/u)
})

test('successful deployment migrates before stopping and atomically switches both releases', () => {
  const fixture = createFixture()
  const result = fixture.run()
  assert.equal(result.status, 0, result.stderr)
  const calls = fixture.calls()
  assert.ok(calls.indexOf('db:deploy') < calls.indexOf('systemctl stop'))
  assert.match(readlinkSync(fixture.backendCurrent), fixture.sha)
  assert.match(readlinkSync(fixture.websiteCurrent), fixture.sha)
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /DATABASE_|PRIVATE KEY|password/iu)
})
```

The fixture must replace `npm`, `pg_dump`, `pg_dumpall`, `pg_restore`, `systemctl`, `nginx`, and `curl` with deterministic executables that append command names to a private call log. It must build minimal old releases, `current` links, `.env`, mail SQLite, unit files, Nginx config, and an archive containing an executable copy of the deployment script.

- [ ] **Step 2: Run the script tests and confirm the expected failure**

Run: `node --test scripts/deploy-production.test.mjs`

Expected: FAIL because `scripts/deploy-production.sh` does not exist.

- [ ] **Step 3: Implement input validation, path constants, and error handling**

Create `scripts/deploy-production.sh` with `#!/usr/bin/env bash` and `set -Eeuo pipefail`; never enable `set -x`. Require exactly two arguments, require a lowercase 40-character hexadecimal SHA, resolve the archive with `realpath`, require it under `/opt/aivoya/incoming/` in production, and reject a symlink archive. Define service order exactly:

```bash
SERVICES=(aivoya-web-runtime.service aivoya-api.service aivoya-worker.service)
SHA="$1"
ARCHIVE="$2"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || fail "invalid commit SHA"
```

Capture old backend and website link targets before mutation. Install an `ERR` trap that reports only the stage name and exit code. Install a post-switch rollback trap guarded by `SWITCHED=1`; rollback performs two temporary-link-plus-`mv -Tf` replacements and `systemctl restart "${SERVICES[@]}"` without touching the database.

- [ ] **Step 4: Implement new-release build and validated backup**

Create a release id `${SHA}-$(date -u +%Y%m%dT%H%M%SZ)` and reject any pre-existing target directory. Extract the Git archive into the new backend release with `tar --extract --gzip --no-same-owner --no-same-permissions`, verify `.release-commit`, then run as `aivoya`:

```bash
sudo -u aivoya --preserve-env=PUPPETEER_SKIP_DOWNLOAD \
  env PUPPETEER_SKIP_DOWNLOAD=1 npm ci --include=dev
sudo -u aivoya --preserve-env=PUPPETEER_SKIP_DOWNLOAD \
  env PUPPETEER_SKIP_DOWNLOAD=1 npm run build
sudo -u aivoya --preserve-env=PUPPETEER_SKIP_DOWNLOAD \
  env PUPPETEER_SKIP_DOWNLOAD=1 npm --prefix website ci --include=dev
sudo -u aivoya --preserve-env=PUPPETEER_SKIP_DOWNLOAD \
  env PUPPETEER_SKIP_DOWNLOAD=1 npm --prefix website run build
```

Run the five production gates from the spec. Copy `website/dist/.` to the new website release. Create the backup directory mode `0700`; copy `.env`, mail SQLite if present, service units, Nginx config, and a `previous-links` manifest. Source `.env` without printing it, run `pg_dump --format=custom --file=database.dump "$DATABASE_DIRECT_URL"`, `pg_dumpall --roles-only`, and `pg_restore --list database.dump >/dev/null`.

- [ ] **Step 5: Implement migration, atomic cutover, health checks, and rollback**

Run migration while services remain online:

```bash
sudo -u aivoya --preserve-env=DATABASE_URL,DATABASE_DIRECT_URL \
  env DATABASE_URL="$DATABASE_DIRECT_URL" npm run db:deploy
```

Only after it succeeds, stop all services, atomically replace backend and website links via temporary symlinks plus `mv -Tf`, start services, run `nginx -t`, and retry for at most 60 seconds:

```bash
curl --fail --silent --show-error http://127.0.0.1:3355/health/live >/dev/null
curl --fail --silent --show-error http://127.0.0.1:3355/health/ready >/dev/null
curl --fail --silent --show-error https://aivoya.szyqai.com/system/ >/dev/null
curl --fail --silent --show-error https://aivoya.szyqai.com/ >/dev/null
```

Set `SWITCHED=0` only after every check passes. Print `deployment succeeded sha=<sha> release=<release-id>` and no environment values.

- [ ] **Step 6: Run syntax and contract tests**

Run: `bash -n scripts/deploy-production.sh && node --test scripts/deploy-production.test.mjs scripts/deploy-workflow.test.mjs`

Expected: shell syntax PASS and all deployment contract tests PASS.

- [ ] **Step 7: Commit the VPS deployment implementation**

```bash
git add scripts/deploy-production.sh scripts/deploy-production.test.mjs
git commit -m "feat(ops): add fail-safe VPS release deployer"
```

---

### Task 3: Verify the complete change, document the operator boundary, and publish

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/superpowers/plans/2026-08-18-github-actions-vps-auto-deploy.md`

**Interfaces:**
- Consumes: completed workflow and deploy script from Tasks 1-2.
- Produces: documented deployment command/secret boundary, a clean verified branch, and a GitHub branch ready to merge into `main`.

- [ ] **Step 1: Add the deployment command and operational warning to `AGENTS.md`**

Under Commands add:

```markdown
- `npm run test:deploy` — offline contract tests for the GitHub Actions workflow and fail-safe VPS release script; never connects to production.
```

Under Warnings add:

```markdown
- Production deploys use the GitHub Environment `VPS_HOST` and its `VPS_HOST`, `VPS_USER`, and `VPS_SSH_KEY` Secrets. Never place their values in source, logs, fixtures, or local `.env` files.
```

- [ ] **Step 2: Run focused deployment verification**

Run:

```bash
PUPPETEER_SKIP_DOWNLOAD=1 npm run test:deploy
bash -n scripts/deploy-production.sh
git diff --check
```

Expected: all deployment tests PASS, Bash syntax PASS, and no whitespace errors.

- [ ] **Step 3: Run repository production gates**

Run serially:

```bash
npm run verify:runtime
npm run verify:web
npm run verify:memory-boundary
npm run verify:phase-one:production
npm run db:validate
npm run build
npm --prefix website run build
```

Expected: every command exits 0. If a pre-existing repository failure occurs, capture the exact command and evidence; do not weaken the workflow or tests to hide it.

- [ ] **Step 4: Self-review against the approved spec**

Inspect:

```bash
git diff aivoya/main...HEAD -- .github/workflows/deploy-production.yml scripts/deploy-production.sh scripts/deploy-production.test.mjs scripts/deploy-workflow.test.mjs package.json AGENTS.md
rg -n 'set -x|DATABASE_DIRECT_URL=.*echo|BEGIN .*PRIVATE KEY|rm -rf|git reset --hard|git clean|migrate resolve' .github scripts/deploy-production* AGENTS.md
git status --short
```

Expected: no credential output, destructive cleanup, migration bypass, unintentional files, or spec gaps.

- [ ] **Step 5: Commit documentation and verified plan state**

Mark completed plan checkboxes, then:

```bash
git add AGENTS.md docs/superpowers/plans/2026-08-18-github-actions-vps-auto-deploy.md
git commit -m "docs(ops): document automated production deploys"
```

- [ ] **Step 6: Push and merge through `main`**

Push the implementation branch:

```bash
git push -u aivoya ops/github-actions-vps-deploy
```

Confirm the branch contains only the approved deployment files. Merge it into `main` through GitHub without force-pushing or rewriting other work. The merge/push to `main` is the first automatic production run.

- [ ] **Step 7: Observe the GitHub Actions run and confirm fail-safe behavior**

Use `gh run list --repo hackcrr/aivoya-pro --workflow deploy-production.yml --limit 3` and `gh run watch <run-id> --repo hackcrr/aivoya-pro --exit-status`. Because the approved spec records an unresolved Prisma migration collision, a migration-stage failure is acceptable only if VPS verification shows:

```bash
readlink -f /opt/aivoya/current
readlink -f /opt/aivoya-website/current
systemctl is-active aivoya-web-runtime.service aivoya-api.service aivoya-worker.service
curl --fail --silent http://127.0.0.1:3355/health/ready
```

Expected before the migration conflict is separately fixed: Action fails at migration, both links still target the pre-run releases, all three services are active, and readiness succeeds. Do not mark the deployment itself successful until the migration conflict is resolved and a later `main` run completes the cutover.
