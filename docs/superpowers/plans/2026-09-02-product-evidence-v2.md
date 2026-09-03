# Product Evidence V2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a truthful upload-to-evidence pipeline with immutable hard evidence, Xiwei semantic evidence, Chinese result visibility, and controlled secondary parsing.

**Architecture:** Keep `product.parse.v1` compatible and add `product.prepare-evidence.v2`. A thin Xiwei workflow skill submits allowlisted profiles; the worker persists versioned hard evidence before semantic extraction. File lifecycle and evidence outcome remain separate.

**Tech Stack:** TypeScript, Zod, NestJS, BullMQ, Prisma 7, PostgreSQL 16, React 19, Vitest.

**Spec:** Approved Codex plan in the 2026-09-02 controller conversation.

## Global Constraints

- Canonical repository is `hackcrr/aivoya-pro`; base is locked from `personal/main`.
- Keep `product.parse.v1` readable and operational.
- One ProductFile per evidence job; no multi-file atomicity.
- Upload baseline profiles are TEXT, TABLE, and METADATA only.
- OCR and VISION are allowlisted secondary profiles, never arbitrary provider/model requests.
- No fabricated confidence values; `UNKNOWN != FALSE`.
- Do not activate ProductQualificationProfile or modify Guanlan/image-generation consumers.

---

### Task 1: V2 contracts, persistence, and idempotent creation

- [ ] Add failing contract and database tests for the V2 job, request fingerprint, immutable result snapshot, business outcome, and source block reference.
- [ ] Add the minimal Prisma migration and generated types.
- [ ] Implement one-file V2 job creation keyed by actual file identity and normalized profile/version request fingerprint.
- [ ] Verify contract, database, tenant-isolation, and replay tests; commit only Task 1 files.

### Task 2: Hard-evidence processor and Xiwei workflow skill

- [ ] Add failing processor tests for native text/table/metadata blocks, stable block IDs, NEEDS_OCR, NEEDS_VISION, partial/unusable outcomes, and replay.
- [ ] Implement `product.prepare-evidence.v2` without changing V1 semantics.
- [ ] Add the thin `prepare-product-evidence` Xiwei skill contract and production registry mapping; consume persisted hard evidence for semantic evidence.
- [ ] Verify processor, registry, agent-contract, and integration tests; commit only Task 2 files.

### Task 3: API trigger and truthful Web visibility

- [ ] Add failing API/Web tests for upload baseline submission, allowlisted secondary profiles, Chinese outcome copy, source locators, and removal of confidence percentages.
- [ ] Route product-file parse requests to V2 and expose V2 business outcome/result details.
- [ ] Update upload queue and product detail evidence view without changing unrelated content generation or client code.
- [ ] Run focused regression, build/typecheck/lint where environment permits, self-review, commit, push, and open one modular PR.
