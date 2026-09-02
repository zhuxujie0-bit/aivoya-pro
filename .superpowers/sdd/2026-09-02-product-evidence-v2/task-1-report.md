# Task 1 report — Product Evidence V2

## 状态

已完成 V2 合同、持久化字段、单文件幂等创建及结果快照一次性落库实现。

## 改动

- `packages/contracts/src/jobs.ts`
  - 注册 `product.prepare-evidence.v2`。
  - 限定 `TEXT`、`TABLE`、`METADATA`、`OCR`、`VISION` profiles。
  - 增加版本化请求、请求快照、业务结果及 `COMPLETE` / `PARTIAL` / `NEEDS_REVIEW` / `NEEDS_OCR` / `NEEDS_VISION` / `UNUSABLE` 合同。
- `packages/contracts/src/__tests__/product-evidence-v2-contracts.test.ts`
  - 覆盖 allowlist、重复 profile 拒绝、业务结果和 JobView 判别。
- `packages/database/prisma/schema.prisma`
  - `ParseJob` 增加 request/result fingerprint、request/result snapshot、businessOutcome。
  - `KnowledgeEvidence` 增加可选 `sourceBlockId`，保持 V1 数据可读。
  - V1/V2 并存所需索引声明。
- `packages/database/prisma/migrations/20260902100000_product_evidence_v2/migration.sql`
  - 新增枚举、字段、JSON/fingerprint 形状约束、V1/V2 partial unique indexes、source block 索引。
  - 请求及结果快照写入后由数据库 trigger 保护不可篡改。
- `packages/database/src/jobs/job-store.ts`
  - 持久化并发出 V2 BackgroundJob。
- `packages/database/src/products/product-job-store.ts`
  - 基于实际 ProductFile SHA 和规范化 profiles/版本计算请求 fingerprint。
  - 同配置复用，配置或实际文件 SHA 变化创建新任务。
  - 增加结果快照 fingerprint 与 businessOutcome 的一次性落库接口。
- `packages/database/src/products/product-job-store.integration.test.ts`
  - 覆盖 V2 复用、配置/文件身份变化及结果篡改拒绝。
- `packages/database/src/phase-one-schema.test.ts`
  - 覆盖 V2 schema/migration 边界。

## 验证

通过：

- `scripts/use-node24 npm run build --workspace @aivoya/contracts`
- `scripts/use-node24 npm test --workspace @aivoya/contracts -- --run src/__tests__/product-evidence-v2-contracts.test.ts src/__tests__/reliable-contracts.test.ts`（11 tests passed）
- `scripts/use-node24 npm run db:validate --workspace @aivoya/database`
- `scripts/use-node24 npm run db:generate`
- `scripts/use-node24 npm run typecheck --workspace @aivoya/database`
- `scripts/use-node24 npm run lint --workspace @aivoya/contracts`
- `scripts/use-node24 npm run lint --workspace @aivoya/database`
- `scripts/use-node24 npx vitest run src/phase-one-schema.test.ts`（23 tests passed）
- `git diff --check`

未能执行：

- `scripts/use-node24 npx vitest run --config vitest.integration.config.ts src/products/product-job-store.integration.test.ts`
  - 环境错误：`Could not find a working container runtime strategy`；本机未提供 Docker/Testcontainers runtime，因此数据库迁移、RLS、并发及 trigger 集成行为尚未实际跑通。

## 风险与阻塞

- 需要具备 PostgreSQL 16/Testcontainers 或 `AIVOYA_TEST_POSTGRES16_ADMIN_URL` 的环境，才能完成集成验证。
- 生成的 Prisma client 位于 `.gitignore` 的 `packages/database/src/generated`，已通过 `db:generate` 更新本地类型但不会提交生成文件。
