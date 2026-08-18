# Task 1 — Zhibi deterministic content binder and revision kernel

Read the complete frozen requirements first:

`/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.aivoya-agent-dev/task-cards/2026-08-14-zhibi-deterministic-content-core.md`

This is one bounded implementation task: strict provider-neutral runtime/public contracts and one pure deterministic core for all three Zhibi Skills. The card is authoritative verbatim.

Additional execution constraints:

- Work only in `/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.worktrees/zhibi-deterministic-content-core-20260814`.
- First read the root `AGENTS.md` and `/Users/eric-mingle-69/.claude/rules/ai-rules/guidelines.md`.
- Strict TDD is mandatory: add a focused test, run it and observe the expected RED, then write minimal production code and observe GREEN. Record exact RED and GREEN evidence in the report.
- Do not commit or push. The controller owns independent review and commit.
- Do not touch Portable Runtime, database, Prisma, Provider, Worker, API, UI, campaign, CRM, review-token, Feishu or send code.
- Do not add LLM, network, wall-clock, randomness or environment access.
- Preserve existing changes by others; this worktree is exclusive but you are not alone in the repository.
- Use Node 24 via `PATH=/opt/homebrew/opt/node@24/bin:$PATH` for all project commands.
- Public Agent validator changes must be provider-neutral and reproducible in a clean checkout; do not import an unbuilt buyer `dist`.

Deliverables are the exact writable ownership from the card. Finish with focused and full tests, validator, typecheck, lint, build, diff/NUL/secret/side-effect scans and self-review.

Write the full implementation report to:

`/Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.worktrees/zhibi-deterministic-content-core-20260814/.superpowers/sdd/2026-08-14-zhibi-deterministic-content-core/task-1-report.md`

The report must contain: status, exact changed paths, RED evidence, GREEN commands/results, contract decisions, self-review findings/fixes, remaining concerns and confirmation of no commit/push/production side effects. Return to the controller only a short status, one-line test summary and concerns.
