# Phase 0 Core Foundation Implementation Plan

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已转发到26，不要按旧 PATH 强制切回24。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver the shared engineering, data, queue, tenancy, security, observability, and verification foundation required by every later Aivoya backend phase.

**Architecture:** The implementation is divided into four independently reviewable sub-plans, executed in dependency order. PostgreSQL 16 is the source of truth; NestJS API writes tenant-scoped transactions and Outbox records, BullMQ Worker performs recoverable asynchronous work, and the Vite/React Web remains behavior-compatible on port 3344.

**Tech Stack:** Node.js 24 LTS, npm 11 workspaces, TypeScript 5.9, Vite/React, NestJS Express, Prisma 7, PostgreSQL 16, Redis 7, BullMQ, MinIO, Mailpit, Zod, Pino, Vitest, Testcontainers, Playwright, GitHub Actions.

## Global Constraints

- Work only on `feat/phase-0-core-foundation`; do not merge or push to either `main` until review approval.
- Use one root `package-lock.json`; never add workspace lockfiles.
- Keep Aivoya Web on 3344 and API on 3355; no other service may claim 3344.
- Preserve all existing pages, styles, HashRouter behavior, `base: './'`, Vite plugin order, and single-file production output.
- Production must not register development login, test-task endpoints, or test processors.
- Every tenant business table has trustworthy `tenant_id`; every write has trustworthy `actor_id` when an actor exists.
- NestJS guards and PostgreSQL `ENABLE/FORCE ROW LEVEL SECURITY` are both mandatory.
- Business state, immutable ledgers, jobs, Outbox, DLQ, and replayable system events live in PostgreSQL.
- API never directly calls BullMQ `queue.add`; Redis is a rebuildable execution projection.
- Production never silently falls back to Mock data or unconfigured provider success.
- All new behavior follows TDD; each implementation task receives specification review and code-quality review before the next task.
- Local sync scripts, review drafts, secrets, volumes, and temporary audit files never enter Git.

---

## Sub-plan Dependency Graph

```text
0A Workspace and Runtime
  ├── establishes workspaces, Web 3344, API 3355, Worker, contracts, config,
  │   database package, root scripts and local infrastructure
  ▼
0B Identity and Data Security
  ├── establishes session, tenant context, permissions, RLS, quota and audit
  ▼
0C Reliable Jobs and Events
  ├── establishes idempotency, persistent jobs, Outbox, BullMQ recovery and SSE
  ▼
0D Observability and CI
      establishes correlated logs, probes, graceful shutdown, E2E, CI and
      one-command acceptance
```

## Required sub-plans

1. `docs/superpowers/plans/2026-07-21-phase-0a-workspace-runtime.md`
2. `docs/superpowers/plans/2026-07-21-phase-0b-identity-data-security.md`
3. `docs/superpowers/plans/2026-07-21-phase-0c-reliable-jobs-events.md`
4. `docs/superpowers/plans/2026-07-21-phase-0d-observability-ci.md`

The design authority is `docs/superpowers/specs/2026-07-21-phase-0-core-foundation-design.md`. When a sub-plan and design disagree, stop implementation and correct the plan; do not silently reinterpret the design.

---

## Design Coverage Map

| Approved design section | Owning plan | Required evidence |
|---|---|---|
| 1–3 goals, choices, architecture | Master + 0A | workspace boots with PostgreSQL as truth source |
| 4 repository structure | 0A | package graph, one lockfile, independent builds |
| 5 Web migration | 0A + 0D | 13-route Playwright matrix and single-file build |
| 6 API/Worker boundary | 0A + 0C | API never calls `queue.add`; Worker imports no API module |
| 7 identity/session/permissions | 0B | dev login, logout, `/me`, permission matrix |
| 8 PostgreSQL RLS | 0B | runtime-role two-tenant and pool-leak tests |
| 9 plans/entitlements/quota | 0B | concurrency, operation-key, immutable ledger tests |
| 10 audit/security events | 0B | same-transaction and immutable-row tests |
| 11 idempotency | 0C | sequential and 20-way concurrent replay tests |
| 12 jobs/Outbox/DLQ | 0C | Redis/process crash recovery and one-result tests |
| 13 system events/SSE | 0C | cursor ordering, resume, retention, security and pressure tests |
| 14 Docker Compose | 0A | loopback ports, health, persistence and bucket idempotency |
| 15 configuration | 0A + 0D | fail-fast production configuration tests |
| 16 telemetry | 0D | redaction, correlation and zero-network Noop tests |
| 17 health/shutdown | 0D | dependency matrix and ordered shutdown tests |
| 18 CI/testing | all, assembled in 0D | PR gates, nightly faults and one-command acceptance |
| 19 acceptance matrix | all | `npm run verify:phase-zero` |
| 20 implementation order | master | this dependency graph and per-task reviews |
| 21 forbidden implementations | all | production-route, import-boundary, RLS and secret scans |

Every row must have a passing task-level test before the final acceptance command is allowed to count as complete.

---

## Execution Protocol

- [ ] **Step 1: Verify branch and clean baseline**

Run:

```bash
git branch --show-current
git status --short
git rev-parse --short HEAD
```

Expected: branch is `feat/phase-0-core-foundation`, status is empty, and HEAD contains the approved design and implementation plan commit.

- [ ] **Step 2: Execute Phase 0A task-by-task**

Use `superpowers:subagent-driven-development`. Dispatch a fresh implementer for one task only, then a specification reviewer and code-quality reviewer. Do not start the next task until both reviews pass and the task verification command has fresh successful output.

- [ ] **Step 3: Run the Phase 0A completion evidence**

Run the exact completion commands at the end of `2026-07-21-phase-0a-workspace-runtime.md`.

Expected: Web is behavior-compatible on 3344, API is live on 3355, Worker boots, Compose dependencies are healthy, and the worktree is clean.

- [ ] **Step 4: Execute and review Phase 0B**

Follow the same implementer → specification reviewer → quality reviewer cycle. Require real non-owner PostgreSQL roles for all RLS tests; a superuser-only test run is invalid.

- [ ] **Step 5: Run the Phase 0B completion evidence**

Run the exact completion commands at the end of `2026-07-21-phase-0b-identity-data-security.md`.

Expected: two tenants cannot cross-read, sessions contain a server-trusted tenant/actor, quota concurrency is correct, and audit/ledger immutability is database-enforced.

- [ ] **Step 6: Execute and review Phase 0C**

Follow the same three-agent gate. Kill/restart and concurrency tests are required behavior tests, not optional stress tests.

- [ ] **Step 7: Run the Phase 0C completion evidence**

Run the exact completion commands at the end of `2026-07-21-phase-0c-reliable-jobs-events.md`.

Expected: repeated commands create one business result, committed Outbox work survives Redis/process failure, and SSE resumes without tenant leakage or cursor gaps.

- [ ] **Step 8: Execute and review Phase 0D**

Follow the same three-agent gate. Do not claim CI success based only on YAML syntax; local equivalent commands and the first GitHub run are both required.

- [ ] **Step 9: Run final local acceptance under Node 24**

Run:

```bash
npm run verify:phase-zero
git status --short
```

Expected: every acceptance step exits 0 and Git status is empty.

- [ ] **Step 10: Request whole-branch review**

Dispatch a final reviewer with the approved design, all four sub-plans, `git diff main...HEAD`, and fresh verification output. The reviewer must report requirement gaps, cross-tenant risks, duplicate-side-effect risks, secret leaks, production-only route exposure, and missing tests by severity.

- [ ] **Step 11: Apply review fixes through TDD and rerun acceptance**

For every accepted issue, add or identify a failing test, observe failure, implement the smallest fix, rerun the focused test, then rerun `npm run verify:phase-zero`.

- [ ] **Step 12: Prepare the branch handoff**

Run:

```bash
git log --oneline main..HEAD
git diff --stat main...HEAD
git status --short
```

Expected: intentional atomic commits, only Phase 0 files in the diff, and an empty worktree. Present merge/push options using `superpowers:finishing-a-development-branch`; do not update either `main` without explicit approval.

---

## Global Completion Evidence

Phase 0 is complete only when all of these claims have fresh evidence:

- Web listens on 3344 and all 13 existing HashRouter routes pass after refresh.
- API listens on 3355; live and ready failure semantics match the design.
- Production returns 404 for development login and test-task routes.
- Worker consumes the echo job and persists one result despite duplicate delivery.
- Two runtime-role tenants cannot cross-read rows, relations, aggregates, raw SQL, events, files, or cache keys.
- Twenty concurrent identical idempotent commands create one business object and one quota effect.
- Redis loss, Worker kill, and Dispatcher crash do not lose committed Outbox work or duplicate side effects.
- `Last-Event-ID` resumes the tenant-scoped SSE stream without gaps; expired and oversized cursors return defined 409 errors.
- Every write/job can be traced by request ID, tenant ID, actor ID, correlation ID, and job ID without secrets in logs or Sentry.
- Empty-database migration, prior-snapshot upgrade, lint, types, unit, integration, E2E, production-route checks, and full build all pass under Node 24.
- The worktree is clean and no local sync document, secret, database volume, or temporary audit artifact is tracked.
