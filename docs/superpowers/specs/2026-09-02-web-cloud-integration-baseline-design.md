# Aivoya Web 云端统一集成基线设计

**日期：** 2026-09-02
**状态：** Owner 已批准，进入实施
**决策 owner：** 铭哥
**实现范围：** Web、Canonical API/Worker/PostgreSQL、GitHub integration branch 与 production
**明确排除：** Desktop 客户端、Local Forge、默认分支合并

## 1. 背景与当前事实

本轮不是从零开发 Aivoya，也不是把某一棵本地工作树整体覆盖到云端。当前有三类不同性质的来源：

1. `hackcrr/aivoya-pro` 的 remote `main` 是坚鹏哥版本的只读对照组。本轮冻结点为
   `f3ac99992a61b16db4eb7929bd466750889a7504`。
2. `integration/content-pipeline-test-20260901` 是唯一候选线和唯一允许部署的修改线。本设计开始时
   HEAD 与 production deployed SHA 均为 `bc098e402492e83672e9178066c235e17e627668`。
3. 本地根目录、历史 worktree 和 `data/` 是素材与历史实现库。它们可以提供被验证过的实现、输入资料和生成资产，
   但不是可整体合并的代码权威来源。

PR #95–#103 的目标提交已经是 integration HEAD 的 ancestors，并且 exact integration SHA 已通过
GitHub `workflow_dispatch` 部署。当前生产故障不是漏 merge：产品资料上传、Product 创建和 ProductFile 关联均成功，
真正失败点是 `POST /api/v1/products/:productId/files/:fileId/parse`。production 证据确认测试租户已有 active
subscription，保留 `lead.*` 与 `phase0.test.jobs` 额度，但缺少 `product.parse` 当前月 bucket；quota reserve 抛出
`QUOTA_BUCKET_NOT_FOUND`，并被错误呈现为通用 HTTP 500。

## 2. 结果目标

第一阶段只证明一条最重要的真实主链：

```text
灭蚊灯压缩源画册
  → canonical upload
  → Product / ProductFile
  → ParseJob
  → 真实解析与 AI 理解
  → 可溯源 Knowledge
  → 自动绑定全部已解析资料
  → 产品手册 GenerationJob
  → 真实云端 Vision / Copy / GPT Image Provider
  → ContentAsset / ContentAssetVersion
  → production 预览、下载、刷新后仍存在
```

完成结果不是“接口能返回成功”，而是铭哥能在 production 看到并下载一份由灭蚊灯画册真实生成的产品手册。
产品手册是本轮主推能力，也是第一阶段唯一内容类型验收终点。

第一阶段通过后，继续用同一云端优先循环修复 Web 的功能差异与合并回归，使同一 integration commit 在代码、UI、
API 契约和功能行为上保持一致。云端是最终产品窗口；localhost 只承担素材检索、代码对照和必要诊断，不是交付物。

## 3. 非目标与延期事项

以下事项全部延期，不阻塞本阶段：

- 精选案例、预设资料入口、跨租户复制与市场展示设计；
- 产品资料、Knowledge 和内容资产的长期留存、整理、去重与清理策略；
- 40MB 等大文件的分片上传、分段语义理解和上下文重组；
- 海报、Factory Tour、数字人的质量验收；
- 以耗时优化为目的的专项性能工程；
- Desktop 客户端及其接口整合；
- 与产品手册主链无关的重构；
- 直接修改或合并 remote `main`。

现有水冷产品手册保留在内部，不对外发布。灭蚊灯的
`2025-product-catalog-compressed.pdf` 是压缩后的源画册/输入模板，不是生成产品手册。所有测试新生成的资产都保留，
本阶段不清理、不覆盖。

当前 PRODUCT_MANUAL workflow 是 visual-first：PDF/DOC/XLS 解析出的 canonical Knowledge 尚未直接进入 brochure provider 的
evidence graph。第一条黄金链因此同时使用压缩 PDF 和从同一画册提取的真实 `p06-right-detail.png` companion；两者都必须
解析并被自动选择。不得据此宣称 PDF-only 产品手册已经支持；文档页图/文本直连属于检查点后的独立能力。

## 4. 三角色权威模型

### 4.1 只读对照组：remote main

remote main 用于回答“坚鹏哥原来正确的行为是什么”。它不接受本轮提交，也不因 integration 的修复而移动。
若 main 在冻结后意外前进，主控只报告新 SHA，不静默重锁或整条合并。

### 4.2 唯一候选线：integration

所有问题从 integration HEAD 派生独立短命分支，PR base 也是 integration。只有经审查的 commit 才能合回候选线，
production 只部署候选线的精确 SHA。失败时回退到上一条已验证的 integration release，而不是改写 Git 历史或把 main
当作默认回滚补丁。

### 4.3 素材库：本地文件与历史 worktree

本地只用于寻找已验证素材或实现。任何本地实现必须先与 main、integration 和当前接口契约比较，再以最小补丁重写进
新的短命分支；禁止整条 cherry-pick 分叉分支，禁止整体覆盖候选线。

## 5. 差异判断规则

每个 Web 功能按最终行为和真实数据状态判断，不按提交日期或代码行数判断：

- main 正常、integration 异常：认定为合并回归，把 main 的正确语义恢复到 integration；
- integration 新增且 production 正常、main 没有：保留 integration；
- 两边分别正确一半：组合必要逻辑，拒绝整文件取一侧；
- 两边都不正确：单独开发；
- UI 瞬间出现后消失不算成功，必须核对最终 DOM、网络响应、数据库持久化和刷新后的状态；
- “上传成功”不等于“解析成功”，“Job accepted”不等于“资产生成成功”。

production 网络与浏览器证据已确认“31 条知识闪现后变 0”的来源：同一 canonical UUID 在 localStorage 中保留旧分析，
页面在 canonical 请求完成前先渲染该旧视图；服务端随后如实返回 0 条持久化 Knowledge 与 READY 文件并覆盖它。修复必须
阻止旧本地分析抢占 canonical 首屏，且不得把 localStorage 内容冒充已持久化 Knowledge。

## 6. 第一检查点：quota 与解析入队

当前测试租户采用显式、可审计、幂等的 integration-test quota-bucket provisioning：

- `product.parse`：当前 UTC 月 `1000` 次；
- 当前内容资产工作流实际使用的 `phase0.test.jobs` / `development`：`1000` 次；
- 从已登录 `/api/v1/me` 获取非敏感 tenant UUID + slug，在 FORCE-RLS owner transaction 中先设置 tenant context，再锁定
  精确租户；
- 要求且复用唯一现有 active subscription，保留其 plan、lead entitlements 与 subscription identity；
- 创建或验证两项 definition/quota buckets，不创建竞争 subscription，不修改 published plan；
- 不在普通请求路径自动创建额度，不绕过 quota，不把缺配置当成功；
- tenant 不匹配、active subscription 缺失/歧义或 bucket 状态不一致时 fail closed；
- `QUOTA_BUCKET_NOT_FOUND` 对外映射为稳定的未开通业务错误，不再泄漏为通用 500；
- provisioning 与 API 错误表达分别承载为可独立审查、回滚的 commit/PR。

完成 provisioning 后，复用当前已经上传的 `READY` 文件或重新上传灭蚊灯源画册，确认 ParseJob 真正创建并进入 Worker。

## 7. Provider 与真实性边界

- production 的产品手册生成必须使用已接入的云端 API；
- production processor worker 必须在启动时要求 `CONTENT_ASSET_REQUIRE_PROVIDER=true` 与真实 `OPENAI_API_KEY`，缺任一项即
  fail closed，不能创建或复用 `LOCAL_PLACEHOLDER` 成功；
- 生图使用 OpenAI API 与 `gpt-image-2`，不能调用本地 Codex；
- `OPENAI_IMAGE_MODEL` 的 transport、provider identity 与 artifact provenance 必须同源且固定为 `gpt-image-2`；
- 视觉理解和文案使用当前批准的云端模型配置；
- 缺少 key、scope、quota 或 Provider readiness 时 fail closed；
- 不允许 fixture、mock、local placeholder 或历史精选成品替代本次成功；
- Provider 返回后还必须完成对象存储校验、GenerationRecord 和 ContentAsset 落库，才算成功；
- 真实 Provider 测试预算已获 owner 授权，但发现失败后停止在当前阶段，不盲目重复付费调用。

## 8. 测试与验收职责

### 8.1 主控负责

1. GitHub PR smoke 与部署 smoke；
2. 针对危险数据/配额修复的最小代码级证明，不运行无关的大范围回归；
3. 使用 Kimi WebBridge 在真实登录的 production 浏览器执行一条黄金全链路；
4. 捕获网络状态、请求/任务 ID、阶段状态、错误码、截图和最终资产；
5. 刷新页面验证 Knowledge 与 ContentAsset 没有瞬时消失；
6. 打开并下载最终 PDF，验证文件可达。

Kimi WebBridge 已实测可复用 production 登录态、读取 DOM、定位隐藏 `input[type=file]`、直接上传本地文件、点击/填写、
捕获网络请求、轮询任务、刷新、截图和下载。Computer Use 在当前 Codex TUI 调用时返回
`sky requires node_repl; configure NODE_REPL_TRUSTED_SERVICES`，因此不是本轮依赖，也不作为回退承诺。

### 8.2 铭哥负责

铭哥只承担最终生成产品手册的内容真实性、商业表达与视觉审美验收。功能性全链路由主控通过 Kimi WebBridge 执行，
不再要求铭哥手动充当唯一测试员。

## 9. 时间与可观测性

时间只记录，不作为第一阶段通过门槛。至少记录：

- upload accepted；
- ProductFile READY；
- ParseJob accepted / started / completed；
- Knowledge 可查询；
- GenerationJob accepted / started / completed；
- ContentAsset materialized。

69 页按“每页 5 秒理解归档”的人类参考约为 5 分 45 秒，但这不是硬 SLA。脚本拆解应明显快于 AI 理解；内容生成受外部
Provider 固定延迟影响。本轮只有真实超时导致功能失败时才修 timeout，不为了缩短数字单独做性能工程。

原始画册大小为 `19,857,543 bytes`（约 18.94 MiB），当前产品资料合同允许 64 MiB；它不是本次阻塞点。原始文件完整
保存，视觉模型使用缩放/压缩后的派生输入，不修改 source of record。

## 10. Cloud-first 修复循环

```text
production 取证
  → remote main 对照
  → 本地素材库检索
  → integration 短分支修复
  → PR smoke
  → merge 到 integration
  → 部署 exact SHA
  → Kimi WebBridge 黄金路径
  → 保留生成物与证据
```

一个故障一次只修一个根因。每个 PR 必须说明承载内容、base/head SHA、已验证与未验证项、是否涉及 migration、Provider
或 production 数据。不得直接推 main，不替坚鹏哥合并 main。

## 11. 阶段退出条件

第一阶段退出必须同时满足：

1. quota 不再阻断 parse acceptance；
2. 灭蚊灯画册产生持久化、可溯源 Knowledge；
3. 刷新后产品信息和 Knowledge 仍存在；
4. 生成入口自动绑定正确资料；
5. 产品手册任务调用真实云端 Provider；
6. 生成结果形成 canonical ContentAsset；
7. production 可预览、下载最终 PDF；
8. `main@f3ac9999` 未被本轮修改；
9. 所有未验证内容和残余风险被明确列出。

达到这些条件后，铭哥进行最终手册审美与内容验收。只有该验收通过，产品手册第一阶段才算完成。其后再决定是否进入
其他 Web 功能差异修复；预设资产、留存策略和 Desktop 仍保持延期。
