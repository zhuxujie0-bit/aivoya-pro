# 版本统一决策日志（2026-09-03）

落点：`integration/content-pipeline-test-20260901`。缩写：INT = 整合分支侧，COD = 解析链 #128–#131 侧。

## 路线修正（推翻计划预定路线 1）

计划原定"产品解析域取解析链为主体"。只读对照实证后推翻：INT 侧不是 #127 小修，而是一整套 canonical 文件管理生产化（removeFile 全链路、多文件管理 UI、按文件重解析、内容资产生成入口、分页/重试/幂等加固），COD 的 UploadPanel/ProductDetail 是其功能子集。机械取 COD 会造成功能倒退。

**实际路线：取 INT 为骨架，把 COD 的 evidence v2 语义移植进去；两侧正交部分做并集。**

## M1：main 3 提交（ef432591 + #132 + #133）

零冲突 merge。注意：首次 merge 时本地 `personal/main` 落后（#132/#133 是 fetch 后才推的），已二次 fetch 补合，三提交均验证在链上。

## M2：解析链 merge 逐文件决策

| 文件 | 决策 |
|---|---|
| `contracts/src/jobs.ts` | 两侧纯增量（INT 数字人常量 / COD evidence v2 契约），全保留 |
| `api-client/src/products.ts` | 并集：INT `removeFile` + COD `parseFile` evidence 重载 |
| `api/products/products.service.ts` | 并集：`listParseJobs` 同时带 INT 的 `productFileId` 和 COD 的 `resultSnapshot` 合并，schema 用 `productParseJobListItemSchema`；`parse()`/`getEvidenceAsset()`/`removeFile()` 全保留 |
| `web/lib/products/client.ts` | INT 骨架（`apiBaseUrl`/`listAllPages` 全分页/complete 重放/`declaredMimeType`）+ 移植 COD `getProductJob`/`parseProductFile`（修正其 `/api/v1` 双重前缀 bug）；删除 COD 重复的 `getProduct`/`listProductParseJobs`（INT 版更强：no-store + 分页 + productFileId） |
| `web/UploadPanel.tsx` | INT 骨架（四步幂等命令、retryTransientCommand、轮询退避+完整性校验）+ COD evidence v2：parse 步走 `parseProductFile`，SUCCEEDED 校验 v2 类型与 result 归属，渲染 ProductEvidencePanel；文案用 #131 用户语言口径；同时发 `aivoya:product-created` 事件 + `onCanonicalProductChanged` 回调（两种通知机制并存）；**删除失败行的裸 UUID 诊断显示**（零术语口径），对应测试断言已同步改写 |
| `web/ProductDetail.tsx` | INT 骨架（文件列表/删除/按文件重解析/生成内容资产入口/竞态保护）+ 嵌入 COD ProductEvidencePanel（最新 SUCCEEDED evidence job）；`startParse` 本地占位 job 类型改 v2；`friendlyParseError` 未收录码不再透传原始码；"canonical 资料"→"资料" |
| `web/Products.tsx` | 取 COD 版整体（真实/演示分区 + CanonicalProductCard + 事件总线刷新） |
| `web/vite.config.ts` | 注释级冲突，`loadEnv(mode, REPO_ROOT)` 行为两侧一致未动 |
| `worker/src/main.ts` | 两函数都保留：INT `createProductVisionProvider`（v1 parse 管线视觉）与 COD `createProductEvidenceRuntime`（v2 evidence 管线），服务不同 job 类型，无替代关系；数字人/factory-tour 装配（INT）原样保留 |
| `agent-contracts` validate + test | 表结构取 COD（`EXPECTED_AGENT_SKILL_COUNTS`），实测目录后补 `zhibi: 4`；两侧新增测试都保留 |
| 测试 add/add ×4 | 跟随各自骨架侧；client.test 追加 COD 3 用例（响应顺序适配为先上传后建产品） |

## 已知管线断裂（不修，进问题清单）

**v2 evidence 完成时不写 Knowledge、不置 ProductFile=PARSED**（只有 v1 `ProductParseProcessor` 走 `KnowledgeStore.commitExtraction`）。API 解析入口现已只发 v2 job，因此：

- 上传的文件停留在 READY，`ProductDetail` 的「生成内容资产」按钮（`parsedCount === 0` 禁用）**将始终禁用**；
- 产品的 `knowledgePointCount` 不会增长。

依据已锁定决策（v2 真实解析闭环是唯一方向）与本轮边界（不做额外修复），保留现状并如实记录。候选修复方向（未实施）：evidence v2 成功后回写 ProductFile 状态，或让内容资产生成改以「存在成功 evidence 快照」为门槛。**需要铭哥手测后拍板。**

## 门禁结果

- 三 workspace `tsc --noEmit`：0 错误（需先重建 provider-sdk/database 包 + `db:generate`，旧 dist 与旧 Prisma client 是干扰项）
- products 域 vitest：51/51
- `packages/database/prisma/schema.prisma` 含 evidence v2 新增字段 → **有新增 migration，部署时 DB 不自动回滚，需留意**
