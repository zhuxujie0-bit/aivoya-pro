# Task 1 fix report — Product Evidence V2 review findings

## 状态

已完成审查要求并准备独立修复 commit。

## 修复内容

- 增加完整的 `productEvidenceResultSnapshotSchema`：hard-evidence blocks 含稳定 `sourceBlockId`、来源 SHA、profile、locator、method 和 quality；同一快照禁止重复 block ID、跨 SHA block、未请求 profile 和未知 semantic sourceBlockId。
- 增加 `PRODUCT_EVIDENCE_SNAPSHOT_MAX_BYTES`（1 MiB）上限；`completeEvidenceJob` 先解析 `productPrepareEvidenceJobResultSchema`，再解析完整 hard snapshot。
- `completeEvidenceJob` 在 tenant-scoped transaction 内将结果的 tenant/product/file/实际 SHA/规范化 profiles/parseJobId 与不可变 request snapshot 交叉校验；重复完成仅允许完全相同结果 fingerprint。
- semantic evidence 只保存到 ParseJob 的 immutable result snapshot，引用必须命中同一快照 blocks；当前未写入旧 `KnowledgeEvidence`，因此不会沿用或伪造旧 confidence 语义。
- ParseJob trigger 禁止既有 V1 行从空 request fingerprint 升级到 V2 provenance，也禁止 `pipeline_version` 从 `v1` 变成 `v2`；原 V1 partial unique identity 保留。
- 追加修复：request/result snapshot 均增加 PostgreSQL `octet_length(...::text) <= 1048576` 约束，request Zod 合同使用同一 1 MiB 上限；移除 `KnowledgeEvidence.sourceBlockId`，sourceBlockId 仅存在并闭合于 hard-evidence result snapshot。

## TDD / 验证

RED：新增 hard snapshot 合同测试后，focused test 因缺少 `productEvidenceResultSnapshotSchema` 失败。

GREEN：

- `scripts/use-node24 npm run build --workspace @aivoya/contracts`：通过
- `scripts/use-node24 npm test --workspace @aivoya/contracts -- --run src/__tests__/product-evidence-v2-contracts.test.ts`：3 tests passed
- `scripts/use-node24 npm run typecheck --workspace @aivoya/database`：通过
- `scripts/use-node24 npx vitest run src/phase-one-schema.test.ts`：23 tests passed
- `scripts/use-node24 npm run lint --workspace @aivoya/contracts`：通过
- `scripts/use-node24 npm run lint --workspace @aivoya/database`：通过
- `git diff --check`：通过

## 剩余阻塞

- PostgreSQL 集成测试仍受本机没有 Docker/Testcontainers runtime 阻塞（`Could not find a working container runtime strategy`），因此 DB trigger、RLS、并发及真实 migration replay 尚未执行。
