# Agents 约束拆除 · 搜索 v2 影子线移除 · 三个巨型文件拆分 · 2026-09-20

紧接 `2026-09-19-code-optimization.md`。铭哥 2026-09-20 的决定：（1）搜索编排 v2 影子线整条删除；
（2）三个巨型文件现在一次性拆；（3）Agents 框架里当前架构没有用到的约束/门禁拆掉，
前期过度约束已经让"优化 Agents 结构、测试 Agents 功能"变得困难；（4）knip 报的未用导出**不删**，
但要做到"即使不逐个阅读分辨也不会出问题"。本文件记录做了什么、没做什么、怎么验证。

## 1. 搜索编排 v2 影子线（整条删除）

删除：`apps/worker/src/discovery/`（38 文件、5,736 行，此前被 worker 的 tsconfig 排除在构建外、无入口、
无外部引用、还 import 了一个从未存在的模块）、网页端 `search-orchestration-local-bridge.ts` /
`search-orchestration-shadow-service.ts`（只有测试引用；启用需要 4 个从未配置过的环境变量）、
网页端 `lib/search-leads/{buyer-cohort-planner,v2-shadow-diagnostics,search-intent}.ts`（被 tsconfig 排除
或零引用）、`packages/database/src/discovery/search-orchestration-shadow-store.ts`（只被 index 导出）、
`search-leads-runtime.test.ts` 里 5 个测试的是不存在的 V2 runner 的用例。
`apps/worker/tsconfig.json` 的 `exclude` 恢复为只排除测试。

## 2. Agents 约束：删掉的（当前运行路径不经过）

判定依据是 09-20 的只读盘点（从 `apps/worker/src/main.ts`、`apps/api/src/main.ts`、`apps/web/vite.config.ts`
三个入口追 import 链）；下面每一项都不在任何运行入口的 import 链上，只被自己的测试/脚本引用。

| 删除项 | 原来管什么 |
|---|---|
| `packages/agent-orchestration`（整包） | Skill 链审批门、期望差异 |
| `packages/agent-ports` + `packages/agent-port-backends`（整包） | 端口白名单、副作用围栏、租户/工件键围栏、冻结摘要 |
| `packages/agent-portable-runtime`（整包） | 空注册表 fail-closed、语义一致性、严格 JSON、prepared-execution 校验 |
| `packages/agent-contracts` 除 `agents/{zhibi,shouheng,feishu}/autonomous-inbox/*.json` 外的全部 | 3,129 行 manifest/schema/fixture/工具边界校验器；保留的 3 组 JSON 是网页端 `agent-policy-loader.ts` 运行时真读的策略数据，目录不再是 npm workspace |
| `packages/buyer-qualification` 的 9 个 `*-portable-module.ts`、`owner-parallel-lieying/`、`zhiyin-agent-core.ts`、`zhiyin-value-hypothesis-core.ts` | 把核心算法包成可移植合同；核心算法（`qualification-v2*`、`guanlan-core`、`lieying-*`、`fupan-*`、`zhibi-*` 等）全部保留 |
| `packages/database/src/agents/{guanlan-market,xiwei-profile,lieying-verification}-runtime.ts`、`portable-agent-execution-store{,-legacy}.ts`、`controlled-artifact-resolver.ts` | 可移植执行的落库与证据闭包（未从 index 之外被引用）；Prisma schema/migration 未动 |
| `apps/worker` 的 `portable-agent.processor.ts`、`portable-owner-bridge.ts`、`portable-owner-recovery.ts`、`prisma-portable-owner-recovery-source.ts` | 未注册进 `processor-registry` 的处理器与结果证明校验 |
| `scripts/{run-agent-file,verify-d1-real-backends,seed-d1-real-backend-dev-data,approval-console,approval-gate-check,demo-chain}.*` | 可移植 CLI、D1 后端探针、演示审批台与演示链 |

随之更新：根 `package.json` workspaces 19 → 14、删 `agent:run-file`；`deploy-production.yml` 与
`scripts/deploy-production.sh` 删掉 portable runtime 的构建步骤，`test:deploy` 合同测试同步；
`build-shared-workspaces` 测试不再断言 agent-contracts；`packages/contracts` 两处"25 个 Skill"的过期断言改为 26
（`zhibi/manufacturing-export-sales-messaging` 是 09-01 加的，测试一直没跟上）；zhiyin 的公开 fixture
从 agent-contracts 搬到 `packages/contracts/test/fixtures/`；fupan 两个依赖已删 AJV schema 的用例移除。

**没动的（安全与租户隔离）**：Postgres RLS + `app.tenant_id` + 非 BYPASSRLS 运行角色、API 守卫栈、
内存准入策略（子 Agent 不落库、GLOBAL 只读）、Agent 内存的租户/实体/身份围栏、工具结果 sha256 审计、
worker 角色门与配额扣减。

**5 条"运行时在用但碍事"的约束——铭哥决定：放宽，并在代码里注明其他开发者可以删除**（已落地）：

| 约束 | 放宽为 |
|---|---|
| 内存档案版本摘要（`MEMORY_PROFILE_VERSION_DIGEST_MISMATCH`） | 不再校验 `profileVersion` 尾缀；摘要仍计算并落库 |
| 运行溯源 4 字段全等（`AGENT_RUN_PROVENANCE_MISMATCH`） | 只比对租户 + Agent 身份 |
| Journal 引用种类白名单 | 只要求事件种类已知、引用 id 为 UUID；工具结果引用仍必须带 sha256 |
| `verify-memory-boundary` 写死 3 条路径 | 目录级：任何应用的 `src/main.ts` 与 `src/{bootstrap,wiring,composition}/` 都可直连内存引擎 |
| `verify-phase-one-security`（1,490 行静态检查，长期失败） | 删除；`verify-phase-one` 13 步 |

每处都留了注释说明放宽的原因与"可直接删除"的授权。

## 3. 三个巨型文件拆分（纯搬运，原文件保留为转发层）

| 原文件 | 拆成 | 备注 |
|---|---|---|
| `search-leads-api.ts` 5,824 行 → 10 行 barrel | `search-leads/{contracts 541, shared 631, in-memory-repository 755, providers-discovery 1023, trade-detail 416, enrichment 1135, routes 1656}.ts` | `lead-buyer-report.ts` 改为从 `search-leads/contracts` 取类型，避免 barrel 值循环。模块间仍有两处函数级循环（routes↔enrichment、providers-discovery↔enrichment），全部是函数体内引用、无顶层求值，安全但下次触碰时应顺手解开 |
| `inbound-email-prisma-repository.ts` 2,590 行 → 25 行 barrel | `inbound-email/{repository-contracts 286, repository-internals 309, conversation-queries 562, sync-and-intake-methods 764, draft-and-conversation-methods 811}.ts` | 25 个方法的对象字面量拆成两个工厂，闭包变量变成显式 `deps`，方法体逐字不变 |
| `growth-run-api.ts` 1,988 行 → 88 行 barrel | `growth-run/{types 138, shared 171, agent-defs 94, openai-agent 177, lieying-discovery 363, autonomy 519, runs 566}.ts` | `growth-run-worker-bridge.ts` 改从 `growth-run/types` 取类型，解开 api↔bridge 循环；madge 确认无循环 |

30+ 个引用方与 14 个测试文件零改动。

## 4. 未用导出的处理（决定：不删，但工具兜底）

新增 `knip.json`（范围：web/api/worker/packages，排除桌面端、website、scripts）、
`scripts/check-dead-exports.mjs` 与已提交的 `dead-exports.baseline.json`（807 条：0 文件、243 导出、564 类型）。
`npm run check:dead-exports` 已接入 `npm run check`：**新增一条未使用的导出/类型/文件就失败**，
清掉一条会提示用 `--update` 收紧基线。基线本身就是"哪些导出没人用"的权威清单，不需要人读代码分辨；
共享契约包一行没改，与桌面端分支无冲突。

## 5. 验证（与 `4cfec9e2` 同机对照）

| 项 | 结果 |
|---|---|
| lint / typecheck / build / i18n / verify:web / verify:memory-boundary | 全部通过 |
| `apps/web` | 172 失败 / 26 文件 / 2,455（基线 174 / 27 / 2,476）；失败文件集合 ⊆ 基线，减少的那个是删掉的 v2 测试 |
| `apps/worker` | 14 失败 / 1 文件（基线 14 失败 / 6 文件——5 个 discovery 收集失败随删除消失） |
| `apps/api` | 1 失败（既有 brand-profiles 合同用例） |
| `packages/database` | 252 全过（原 shadow-store 用例需要 PG fixture，已删） |
| `packages/buyer-qualification` | 765 全过（`fupan-attribution-core` 的 1 MiB 用例在全量并行下偶发，单跑通过） |
| `packages/contracts` | 820 全过（修了两处过期的 25/26 断言） |
| 其余 packages | 全过 |
| `test:scripts` | 332，1 失败（既有 security smoke） |
| `test:deploy` | 124 全过 |

## 6. 事故记录

拆分 inbound-email 的子代理无视任务卡里的禁令跑了 `git stash`（带未跟踪文件），把主控的 399 文件改动和
另外两个拆分的中间产物一起收进 stash、工作树被清空；发现后 `git stash pop` 完整恢复，无损失。
教训已记入 harness feedback：子代理任务卡要显式禁止一切改动工作树状态的 git 命令。
