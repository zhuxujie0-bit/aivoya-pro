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

## M3–M5 决策

- **M3** `8da9d2b9`（canonical parsed knowledge 可见性）：cherry-pick 成功。ProductDetail 同时渲染证据面板 + 知识面板（并集）；`import { z }` 保持运行时导入（8da9d2b9 想改成 type-only，但本地 `productJobSchema` 需要运行时 z）；其 `Products.test.tsx` 改动针对旧页面结构，丢弃。
- **M4 盘点结论：6 个孤儿提交中 5 个已被现有链完全超越，跳过**——
  - `ae7350b1`（图片格式）/`79148ea5`（ZIP）：当前链已有 `archive.extractor` / `raster-image.validator` / `legacy-office.extractor`（连 .doc/.xls 都支持了），file-inspection 全类型覆盖。cherry-pick 会把 86cb 旧线的 1GB 上限/mp4/svg 旧实现倒灌进 UploadPanel。
  - `ccb35cbf`（自动绑定）：`production-content-asset-workflow.ts` 已实现"缺省自动选全部文件"且**无 8 份上限**（比旧实现更符合"默认全部"要求）。
  - `036846dd`（数字人 live）：现有 digital-human 模块已是 18 文件的演化版（heygen-v3/live-runtime/recovery），旧单文件实现叠上去会两套并存。
  - `ab24a0c3`（truthLabel LIVE）：truth 架构已演化为 `PROVIDER_GENERATED / LOCAL_PLACEHOLDER / OFFLINE_FIXTURE / MOCK` 四值 + NON_REAL 二分法，'LIVE' 概念已被 `PROVIDER_GENERATED` 吸收。
- **M4 摘取** `0929d9ca`（60MB）：其主体（内容资产图片直传扩容）针对的通道已被移除（现走产品资料自动绑定）。摘取仍有效的两处：contracts `sizeBytes` 上限 15→60MB（产品资料本身可超 15MB，否则会卡 evidence bundle）；vite `MAX_PRODUCT_ANALYSIS_BODY_BYTES` 84MB。`product-analysis-api.ts` 保持 main 的"无上限、nginx 兜底"决定。
- **M5**：质量映射补 `TABLE_HEADER_INFERRED`/`NO_TEXT_FOUND` 两个中性码；`SOURCE_TEXT_NORMALIZED`（用户无感）与机器提取类标记（与"无人工复核"口径冲突）有意不加。

## 环境发现（localhost + 部署提醒）

1. **根 `.env` 的 `DATABASE_URL` 指向不存在的 `127.0.0.1:55432`**，`DATABASE_DIRECT_URL`（5432/aivoya）才是可用的。本地以会话内 `export DATABASE_URL="$DATABASE_DIRECT_URL"` 覆盖，未改 `.env` 文件。旧 session 大概率也是这么覆盖的。**建议后续修正 .env 本体**（待铭哥确认 55432 是否还有用途）。
2. **`HEYGEN_API_KEY` 存在即触发数字人 live 全量配置校验**（config 层 fail-fast），缺 `DIGITAL_HUMAN_LLM_PROFILE_VERSION`/`HEYGEN_VOICE_ID`/`HEYGEN_AVATAR_IMAGE_URL`/`HEYGEN_CDN_HOST_ALLOWLIST` 任一则 worker/api 拒绝启动。本地以 `unset HEYGEN_API_KEY` 绕过。**部署提醒：生产 `/opt/aivoya/shared/.env` 若同样只有 key 没有那 4 个变量，worker 启动会失败**（不过 #120–#127 已成功部署过整合分支，生产 env 大概率已适配——部署后看 worker health 即可确认）。
3. localhost tmux `aivoya-local-6970` 三窗口（api/worker/web）已切到统一 worktree，`.env` 软链就绪，api ready 全绿。
4. `CampaignDetail.tsx:152` 有一个 setState-in-effect lint 错误——**#132 从 main 带来的预存在问题**，非合并引入，不修，记录。

5. **线索池/campaigns 在 localhost 打不开的真根因**：web 内嵌 legacy 层（`apps/web/prisma`，PascalCase 表）需要连 **`aivoya_web` 库**，该库一直存在于 5432 canonical PG 里，但 web 进程从 `.env` 读到的 `DATABASE_URL` 指向 55432（一个停了 6 天的 login-trial 容器，里面也没有 legacy 表）。与代码/合并无关，是环境从未接对。本地已在 web 窗口以 `DATABASE_URL=…/aivoya_web` 覆盖，campaigns/leads/conversations 全部 200。**生产不受影响**（生产 env 独立维护）。

## 门禁结果

- 三 workspace `tsc --noEmit`：0 错误（需先重建 provider-sdk/database 包 + `db:generate`，旧 dist 与旧 Prisma client 是干扰项）
- products 域 vitest：51/51
- `packages/database/prisma/schema.prisma` 含 evidence v2 新增字段 → **有新增 migration，部署时 DB 不自动回滚，需留意**

## 手测问题清单（2026-09-03 01:20–01:55，铭哥实测 + DB 把关）

| # | 现象 | 定性 | 状态 |
|---|---|---|---|
| 1 | 详情页反复「状态暂时无法读取」 | 合并引入：parse-jobs schema 拒绝 v2 | ✅ 已修（d87f2a7c），DB 真数据验证 |
| 2 | PDF「没有图片内容」 | **UI 问题，不是内容问题**：98 块含 OCR/VISION 全在，类型排序把视觉沉底 | ✅ 已修（25a1161f），页序混排+类型计数 |
| 3 | 「解析中」+100%+「开始解析」并存矛盾 | 后端断裂投影：v2 不回写 PARSED，文件永停 READY | Luna 修回写中；UI 显示矛盾另派单修 |
| 4 | localhost 搜索 0 结果 | 环境/运行时差异（代码与云端一致） | Sol 诊断修复中 |
| 5 | 上传全败「没有读取成功」 | 环境：.env PHASE_ONE_ENABLED=false | ✅ 已修（会话注入），上传链恢复 |
| 6 | JPG 解析卡 25% + 重试 | API 热重启窗口的轮询失败，进度粒度粗非假进度 | 记录，暂不动 |

**验收纪律修正（铭哥拍板）**：tsc/单测绿只是前置条件，一律以界面可见内容与 DB 真实数据为验收；worker 报告的绿同样要主控用真实调用复核。

## 搜索 0 结果：已关闭（2026-09-03 02:29 铭哥界面验收）

根因：生产配置 `COMPANY_DISCOVERY_PROVIDER=outscraper`（Google 地图商户库），localhost 未配置 → 默认走 Apollo B2B 库 → 本地商户类查询（避孕套厂商/袋鼠肉）命中 0。Apollo 每次都被真实调用（计数 21→26），只是查错了库。修复=会话注入该变量。验收：「澳大利亚袋鼠肉」命中 3 家真实澳洲商户。

### localhost 必需环境覆盖（4 项，当前仅存于 tmux 会话，重启即丢——待铭哥决策是否固化进 .env）

```
PHASE_ONE_ENABLED=true
DATABASE_URL=$DATABASE_DIRECT_URL          # api/worker（.env 本值指向已死的 55432）
DATABASE_URL=…/aivoya_web                  # web 窗口（legacy 层）
COMPANY_DISCOVERY_PROVIDER=outscraper      # web 窗口（对齐生产）
unset HEYGEN_API_KEY                       # 缺 4 个数字人变量时避免 fail-fast
```

## 夜班战果（03:30–05:10，铭哥授权全权执行）

### 生成四链验收

| 链 | 结果 |
|---|---|
| **产品手册** | ✅ SUCCEEDED 100%：11 检查点全绿（证据视觉→gpt-image-2 真图 1.6MB→中英文案→中英 HTML→中英 PDF→清单），真实付费调用 |
| **海报** | ✅ SUCCEEDED 100%，内容资产落库（累计 2 个资产） |
| 工厂巡礼 | 入口通；业务校验要求工厂照片素材（`FACTORY_TOUR_IMAGES_REQUIRED`），非故障。另本地 `AIVO_MEDIA_PROVIDER=mock`，真实链需切 live |
| 数字人 | 缺真实账号配置（HEYGEN_VOICE_ID 等为 replace-with 占位符），不猜值，待铭哥提供 HeyGen 账号配置 |

### 为打通生成链落地的工程

1. **知识提炼层**（新）：evidence v2 快照 → LLM 七维知识 → `commitExtraction`，双层失败隔离，Sol 审核后修 console 违规与外层兜底；实测 2 条 FACTS 知识落库、界面「2 条知识点」上墙。适配真实模型怪癖：prompt 硬声明枚举（qwen 无视 json-schema enum）、幻写引用剔除而非整批失败、requestId UUID 兜底。
2. **LLM 通用大脑配置修复**：`.env` 的 LLM_* 从未配真值（llm.example 占位）→ 指向 DashScope qwen3.7-flash（国内直连，strict schema 实测 200）。
3. **OpenAI 代理修复**（生产同样受益）：Node 内置 fetch 不读代理变量；node_modules undici 的 ProxyAgent 与内置 fetch 版本不互通（invalid onRequestStart）；全局 FormData 进 undici fetch 退化 text/plain。→ 代理路径整体用 undici 自带 fetch+FormData（`OPENAI_IMAGE_PROXY_URL`/HTTPS_PROXY 触发）。
4. **僵尸 worker 连环案**：先后揪出 3 个残留 worker/API 进程（llm.example 时代、OpenAI 时代、8/30 旧 worktree）挂在同一 Redis 队列抢 job，导致"配置改了却复现旧错"。已清场；教训：每次重启必须确认唯一消费者。

### UI/体验补充完成
- 证据图片 lightbox 点击放大（自实现，Luna 单空转收回）
- Web 交互全景盘点落盘 `09-web-ui-interaction-audit-20260903.md`（433 行，19 跨页问题、8 优化候选）
- 详情页归档兜底/Knowledge 空隐藏/删除列表过滤（③②）

### 未完与待铭哥
- 上传同名产品检测（④）未实现（Luna 单空转被杀，未重派）
- 图片生成走了代理=本机 7892，生产此值为生产侧代理（.env 语义已有）
- 数字人 4 配置、工厂巡礼素材与 AIVO live 切换

---

## 2026-09-03 上午战役二：参考图闸门 + 租户批次 + Aivo 侦察（07:00–07:50）

### 已合并 PR（整合分支，均经真实验证）

| PR | 内容 | 验收证据 |
|---|---|---|
| #134 | 证据九宫格均衡（water-fill）+ 预览 h-56/flex-[3] + 刷新旋转 | 19 测试 + tsc 零输出 |
| #135 | 纯文档产品用证据图作生成参考图（修「产品不可用」假报错） | CORSAIR 纯 DOCX → POSTER 11 步全 SUCCEEDED，真实 gpt-image-2×5，zh/en PDF 可下载，封面标题来自内容蒸馏 |
| #136 | 10 个体验租户 trial-c01…c10（独立 tenant_admin，密码 Aivoya2026-c<nn>） | c01/02/05/10 登录 204，RLS 隔离实证（产品列表空）；清单在 `10-trial-tenant-accounts-20260903.md` |
| #137 | gitignore 凭据文件补丁 | — |

### #135 的深层修复链（Sol 初版绿灯≠可用，真实调用逼出 4 层）

1. DB `upload_check` 约束拒绝 uploadId=null 的 INPUT_IMAGE → migration 仅对 `input-evidence-image:` 前缀放行
2. contracts hydrate refinement 同样拒绝 → 与 DB 约束对齐
3. **contracts topology 既有缺陷**：pipeline 的 additionalImages 特性会把 spec 实际排版用到的输入图 cite 进 sources，topology 的 exact 断言没建模——单图时代恰好不触发，多图必然 `CONTENT_ASSET_PROVENANCE_INVALID`（11 步全绿却收尾 DEAD）
4. 未知任务异常被脱敏成 "Job execution failed" 无法定位 → job-errors 脱敏前打 stdout 遥测

### 基础设施根因（永久修复进 dev 脚本）

- **worker 必须用 `aivoya_worker` 角色**：`aivoya_app` 无 `app_private.list_active_tenant_ids()` EXECUTE 权限 → outbox dispatcher 第一步抛错被 loop 静默吞掉 → 所有任务永远 ACCEPTED。生产部署核查项：确认生产 worker 的 DSN 角色。
- tsx watch 不监听 workspace 包 dist 之外的变化；contracts 改动要 `npm run build` 后 API/worker 才生效（worker 会自动重启，API 需手动）。

### Aivo 资产侦察结论（Explore，完整报告见当次会话）

- **Aivo 项目 = `00_Engintel`**（aivo.szyqai.com）。手册旧管线完整：`data/产品手册/`（21 份范例 PDF + 三套毫米级模板 + 7 层提示词包 + 16→5 页压缩方案）+ `.worktrees/upload-formats-20260901/scripts/brochure-*.mts` 7 脚本；升级清单 `04-升级清单.md` 是铭哥亲审四条不足
- **数字人**：HEYGEN_API_KEY 有真值（.env:215 被注释）；`HEYGEN_VOICE_ID` 与 CDN 白名单**真值不存在**，需跑一次真实 HeyGen 调用抓取；8 张预置头像源文件在 Aivo `public/avatars/`；LLM_MODEL 白名单强制 gpt-5.6-luna
- **Aivoya 专用 Provider**：在 Aivo 仓库 remote 分支 `codex/aivoya-media-service-api-pr`（服务间 API + AIVO_INTERNAL_SERVICE_TOKEN），需 Aivo 侧合并部署 + 双边同步 token
- **人物授权文件**：全盘搜索**实体不存在**——只有 Aivo `avatar-library.ts` 的 "licensed portraits" 待办注释与 Aivoya 前端上传 UI 壳。需向铭哥确认原始出处
- ⚠️ **安全**：`codex/digital-human-live-activation-20260901` 分支 `.env.shared` 明文提交了真实 HeyGen/fal/aivo_live key（文件头却写"全为占位值"）——搬运前先轮换

### 待办移交

- 手册质量对齐（大项）：按侦察结论把 7 脚本提主干 + `04-升级清单.md` 四条改法，另行规划
- 产品名从内容蒸馏（挂到知识提炼层，蒸馏时同产建议名）
- 生产开通体验租户：生产机跑 `provision-trial-tenants.mts`（步骤在清单文档）
- `.env.shared` key 轮换（数字人分支明文泄露 + 此前已记录项）

---

## 2026-09-03 上午战役三：设计系统 + 协同批次（08:00–09:20）

### 已合并 PR

| PR | 内容 |
|---|---|
| #138 | 「公差场」设计系统移植（旧模板引擎直接复用，字体入库 base64 内嵌，模板版本 tolerance-field/1） |
| #139 | 协同批次：海报/手册分离、多角度生图、空白页合并、视频预检、缩略图+埋点 |

### 协同模式实录（4 线并行）

Sol×2（弹窗域四件、数字人链路）+ Luna×2（缩略图/埋点、工厂巡礼）+ 主控（多角度架构、空白合并、全部真实验收）。工人绿灯≠可用依然成立：本批主控真实调用又逼出 brochure 契约交叉校验 bug 与 database dist 陈旧两个工人测不出的问题。

### 关键工程事实（避免重复踩坑）

1. **worker 对 workspace 包一律走 dist**：packages/contracts、packages/database 的 src 修改必须 `npm run build` 才对 worker/API 生效；错误栈经 sourcemap 显示 src 路径但行号是编译时刻的旧行号（1340 vs 1344 之差就是这么来的）——判断"代码是否生效"看行号对不对得上当前文件。
2. **改 worker 代码前确认无 in-flight 任务**：tsx watch 重启会把跑到一半的任务杀成 BullMQ 死区（hash 存在但不在任何调度集合，DB reconciler 因 hash 存在而跳过）。处置：删 BullMQ hash，reconciler 下周期按 heartbeatStale 重新入队；provider-request 幂等保证已付费调用不重复扣费。
3. providers.test 的 live-mode 套件自代理改造起 fetch 按值捕获导致 mock 失效（12 个既有失败），修法是 lazy 引用，独立小修待办。

### 多角度生图落点

生图阶段 1 主图+≤3 视角（side/detail/context），伴生 artifact `generated-image:<angle>`，topology/manifest/store 钉主图放行伴生；概览页客户实拍优先、AI 视角补足并标注；单视角失败跳过。单图产品实测概览页 3 视角上墙、手册 4 页并为 3 页、页脚产品名来自内容识别（Anker Prime 便携式充电宝）。

### 视频双模块现状

- **工厂巡礼**：env 开关就位（首帧 openai + Ark），预检返回类型化 `FACTORY_TOUR_IMAGES_REQUIRED`（设计要求恰好 2 张图片文件）。有 2 图产品即可端到端验证。
- **数字人**：配置链全通（HEYGEN key/voice_id 真实抓取/头像/CDN 白名单 resource2.heygen.ai——官方文档确认），任务可入队执行，**最终卡在 LLM 供应**：脚本模型白名单锁 `gpt-5.6-luna`（Aivo 设计），该模型只在 Codex 订阅侧存在，本地回退 DashScope 无此模型 → `LLM_INVALID_RESPONSE`。**待铭哥决策**：a) 放宽白名单换可用模型（改一行+验证脚本质量）b) 走 Aivo 服务间 API（需 Aivo 侧部署+token 双边同步）c) OpenAI API 直连等价模型。

---

## 暂缓池（2026-09-03 铭哥拍板，后续有机会再做）

| # | 事项 | 暂缓原因 | 重启条件 |
|---|---|---|---|
| 1 | 中文海报（LLM 生成中文文案 + 按字符宽度调位 + 重叠/撞框/超框检测机制） | 面向海外客户英文优先；机器翻译长度不可控 | 英文海报跑顺、有中文市场需求时 |
| 2 | 手册视觉衔接自然度（图片重叠观感） | 需视觉识别回路 | 有视觉审查链路后 |
| 3 | providers.test 12 个 live-mode 既有失败（fetch 按值捕获致 mock 失效） | 不影响运行时 | 独立小修随手做 |
| 4 | .env.shared 历史真实 key 轮换（HeyGen/fal/aivo_live 曾明文入库） | 安全项 | 生产部署前必做 |
| 5 | 错误码从「现象级」升级「原因级」 | 先攒数据 | 错误样本积累后 |
| 6 | 额度/计费监控接通 | 未接正式收费服务 | 接收费前 |
| 7 | 线索池公海实现（06 文档旧方案已被 12 号文件取代：搜索自动进"我的线索"并同步"线索广场"，他人可浏览认领） | 内容管线优先 | 12 号设计文档出来后开战役 |
| 8 | 工厂巡礼/数字人入口 | 见下方"视频双模块 14:00 更新" | 效果满意后再开（Dialog 入口开关已做成配置） |
| 9 | 上传同名产品检测 | 前批遗留 | 随下批上传域改动 |

---

## 2026-09-03 中午更新：视频双模块 + Winston 反馈接入（12:00–14:10）

### 视频双模块 14:00 更新（覆盖上文"现状"）

- **数字人：后端已真实打通，UI 按铭哥决定隐藏。** 链路 OpenAI `gpt-5.6-luna`（正式 API key，经 undici 代理）→ HeyGen v3 语音+视频 → MP4 11.58 MB 落对象存储，DB/下载字节/SHA-256 一致（ContentAsset `9f5ff1d8-…c384e`）。途中修了 8 层：代理 fetch、strict schema 去 `uniqueItems`、输出上限 512→4096、160 词按句截断、知识 body 中英双语、HeyGen 超时 15s→90s、头像换真人像（Aivo 的 preset 是狐狸 logo，`No face detected`）、recovery 表 `provider_operation_id` CHECK 正则（migration `20260903114000`）。**铭哥拍板：效果不满意，先跑通、UI 不开放，存档**。PR #143 安全审查 BLOCK（三处 stdout 泄露知识正文/上游响应/DB 错误），Sol 修复中。
- **工厂巡礼：后端仍不通，缺口在 Aivo 侧，Aivoya 单方面做不完。** Sol 实测（隔离 PG `55433` + Aivo 服务分支 `1614e83` 于 `3102`）：service token 鉴权可过（`404 JOB_NOT_FOUND` 证明），但 `POST /api/v1/media/video-jobs` 在该分支不存在（HTML 404），generic `/jobs` 不支持 `storyboard`（`400 VALIDATION_ERROR`）；对照 Aivo HEAD 旧 public API 则 `401`。Aivoya 侧 provider 还没发 `X-AIVO-Workspace`。剩余动作全在 Aivo/运维：把 service auth 接入含 public video API 的发布线、补 `storyboard` 合同与 `/video-jobs`、跑 `sql/0032`、线上配 `AIVO_INTERNAL_SERVICE_TOKEN` / allowlist、人工同步 token 到 Aivoya。Aivoya 侧唯一改动：dev/test 允许回环 HTTP base URL（生产仍强制 HTTPS），已随 `be23780c` 入库。**UI 保持隐藏**。
- 本地 `.env` 被 Sol 写入了本地 Aivo token/host/端口（仅本机，token 已轮换、未回显）；Aivo `.env.local` 同。生产部署前需清理这些本地值。

### Winston 反馈接入（`~/Desktop/Bugs with aivoya.pdf`，13 项）

- 13 项已由 13 个 Luna 只读诊断（`/tmp/aivoya-p01…p13-*.log`），Sol 汇总中 → `project_context/11-winston-feedback-diagnosis-20260903.md`。
- 已确认的共性（5 份已读）：Unibox 的 `customerId` 实为 conversationId、`live-data.ts` 丢 `leadId`/`translated`；Web legacy runtime（`apps/web/src/server`）与 canonical `apps/api` 双轨并存（CSV 导入两套协议，前端谁都没接）；星标/翻译是 demo 残留的本地 state。
- 额度：Winston 修复 20 个 Codex（已用 1：汇总），主线 8 个（已用 3：#143 安全修复 Sol、预览浏览器实测 Sonnet、线索广场设计 Sol）。

## 2026-09-03 下午：新基线发布 + Winston 第一波（15:30–18:00）

### 发布
- 整合分支合入坚鹏哥 #141/#142/#144 → PR #104 合入 `main`（`3dcaf30e`）成为**新基线**，生产自动部署成功（10 条迁移、`/health/ready` 全 ok）。此后坚鹏哥从 `main` 拉取；Web 端由铭哥负责。节奏固定：修复 PR → 整合分支 → `main` → 自动部署。
- PR smoke CI 长期红的根因是两份 OFL 字体许可证原文的尾随空格，`.gitattributes` 豁免后全绿。
- 线上验收：真实 API 链路上传 PDF 25 MB + JPG → 解析 SUCCEEDED（55s / 23s）；铭哥手动生成产品图并在内容资产页看到卡片与预览；测试产品已归档。
- 生产开通体验租户 `trial-c01…c10`（默认密码见 10 号文档），`trial-c01` 登录实测通过。
- 生产 `.env` 经 SSH 补入数字人 9 键 + `FACTORY_TOUR_FRAME_PROVIDER`（备份 `.env.bak-dh-20260903112841`），worker 重启后 active；UI 入口仍隐藏。FAL/Aivo 公钥属 Aivo 侧，未推（知识库 `AIVOYA-STATUS-20260903-PROD-ENV-HIDDEN-FEATURES-001`）。
- 本地 `.env`：AIVO/S3 六键收进一个"工厂巡礼本地 e2e"注释块，`AIVO_MEDIA_PROVIDER=mock`。

### 主线 A 关闭情况
| 项 | 状态 |
|---|---|
| M5/M6/M7 预览与点击 | 关闭（#143） |
| M7b 封面自适应（宽度优先 cover，竖版 contain + 模糊底） | 关闭（#149）。注意数字人样片本身是 16:9 烧白边，根治在生成侧 |
| `.env` 整合 | 关闭 |
| 工厂巡礼 e2e / UI | 未关闭（Aivo 侧 `d0e3dfd` 未部署；铭哥倾向删分支留 bundle） |

### Winston 修复线
| 包 | PR | 状态 |
|---|---|---|
| A 上传闭环 P-01 | #145 | 已合整合分支 |
| C Unibox 身份 / 360 联动 P-07/08/09 | #146 | 已合 |
| E 去 Mock 后端（SECURITY DEFINER 只读函数 + 端点） | #147 | 已合；前端替换 Sonnet 进行中 |
| F 邮箱矩阵 + SSRF/TLS + actor 租户 + 生产 key fail-closed P-13 | #148 | 已合；**Outlook/M365 标不支持**（微软停用 Basic SMTP AUTH） |
| D 发送/翻译/星标 P-06/10/11 | — | Sol 进行中 |
| B 导入/网址/ImportYeti/CTA + 线索广场 P-02/03/05/12 | — | 待决策①（建议留 legacy 表加关系表，canonical 收敛另立项） |

### 未关闭清单（同步在知识库 `AIVOYA-STATUS-20260903-DEFERRED-AFTER-RELEASE-001`）
数字人封面生成侧修复、数字人/工厂巡礼入口开放、工厂巡礼 e2e（含约 $1.2 Fal 费用授权）、`.env.shared` 历史 key 轮换、既有测试/lint 债、线索广场实施、真实 SMTP 六类人工验收（需真实企业邮箱）、测试账号 `admin@szyqai.com` 与 root SSH 密码轮换、无生成图手册卡的占位文案、worker SIGTERM 不优雅退出（重启会打断在跑任务）。

## 2026-09-03 晚间更新：Winston 两轮合并与暂停部署（21:25）

- Winston 第一轮代码包已全部进入整合分支：A #145、C #146、E 后端 #147 + 前端 #152、F #148、D #157、B1 #158。
- 部署加固已直接合入整合分支：逐服务健康检查、失败诊断、worker 冷启动重试、稳定重启计数与 PR smoke 生产构建门禁。
- Winston 第二轮已完成并合入：R2-01 搜索结果用 `?job=` 刷新恢复；R2-02 关键联系人持久化与刷新回读；R2-03 用户界面去供应商名称随 B1 完成。
- 线索广场 / 我的线索已按本轮最小改动裁决落在 Web legacy schema：关系表、认领、退回、relation 过滤和真实 PostgreSQL 冒烟均完成；canonical 收敛另立项目。
- 正确 Web 数据库为独立 `aivoya_web`。D、B1、B2 三条 migration 已应用到本地正确库，schema diff 为零；CSV、裸域、square/mine/release/claim 真实冒烟通过且测试数据清零。
- 一次本地冒烟误将 Web migration 指向 canonical `aivoya`，只污染本机数据库，未影响生产或远端代码；删除性清理未获授权，已记录为 `AIVOYA-STATUS-20260903-LOCAL-CANONICAL-WEB-MIGRATION-POLLUTION-001`。
- 铭哥最新裁决：当前完成项只合入并推送 `integration/content-pipeline-test-20260901`，保持本地/远端一致；不合 `main`、不部署。当前生产仍是 `main@d845e568`。
- 邮箱方向改为自建托管：本轮只做托管邮箱服务；自动注册、有效性检测、垃圾标记检测与自动更换延期到后续版本或独立 MCP，见 `AIVOYA-DECISION-20260903-SELF-HOSTED-MAILBOX-001`。
- Winston 第一轮代码闭环已完成；仍需人工/真实环境验收的项目：实际 SMTP 收发（现有阿里邮箱授权失效）、逐供应商邮箱矩阵、翻译真实 provider、生产侧 B/D 最新代码（因暂停部署尚未上线）。

## 2026-09-04 演示前任务现状与预期（非执行计划）

> 本节只固定当前事实、范围边界和 2026-09-05 演示版本的目标状态，不定义实施顺序、任务调度或人员分配。

### 当前基线

| 层级 | 分支 / commit | 事实状态 |
|---|---|---|
| localhost | `integration/content-pipeline-test-20260901@4f569732` | Web、API、Worker 均从该 worktree 运行 |
| GitHub integration | `hackcrr/aivoya-pro:integration/content-pipeline-test-20260901@4f569732` | 与 localhost 一致，是最新开发基线 |
| GitHub main | `hackcrr/aivoya-pro:main@d845e568` | 落后于 integration |
| 生产网页 | `main@d845e568` | 是当前生产基线，不含 B/D、Winston 第二轮、线索广场及最新部署加固 |

当前存在两套基线：最新开发基线是 `integration@4f569732`，生产基线是 `main@d845e568`。二者尚未统一。

### 当前功能状态

- 主线 A 已完成：内容资产点击与预览、PDF 抽屉、图片 lightbox、视频封面、封面动态适配、环境整理、日志脱敏、隐藏功能开关和状态归档均已进入 integration。
- Winston 第一轮 P-01～P-13 已完成代码闭环。P-01、P-04、P-07、P-08、P-09、P-13 的基础版本已在生产；P-02、P-03、P-05、P-06、P-10、P-11、P-12 的最新版本仍仅在 integration。
- Winston 第二轮 R2-01～R2-03 已完成代码闭环并进入 integration：搜索结果按 `?job=` 恢复、关键联系人持久化与刷新回读、用户界面去底层供应商名称；均未部署。
- 线索广场 / 我的线索已在 integration 完成：搜索与导入关系、单 active 认领人、认领、退回、relation 过滤、幂等和跨租户隔离；尚未部署。完整 CRM 的商机阶段、自动分配、超时回收、区域公海、领取额度、负责人转移和审批审计未实现。
- 部署加固已进入 integration：逐服务健康检查、失败诊断、worker 冷启动重试、restart 稳定性判断、邮箱同步异常保护及 PR smoke 生产门禁；尚未经过生产发布验证。
- localhost 使用独立 Web 数据库 `aivoya_web`；D、B1、B2 migrations 已应用，schema diff 为零，CSV、裸域、square/mine/release/claim 真实 PostgreSQL 冒烟通过，测试数据已清理。

### SMTP 与托管邮箱现状

- Aivoya 已具备 SMTP 发信、IMAP 收信、邮箱账号保存、凭据加密、TLS、多租户绑定、发送错误处理和同步异常保护；当前问题不是缺少 SMTP 代码。
- 当前已保存企业邮箱的客户端授权码被服务商拒绝，因此该账号无法完成真实发送和 IMAP 登录；此失败不应阻塞上传、搜索、线索、内容资产及 Agents 等其它功能发布。
- 生产已配置 `EMAIL_CREDENTIAL_KEY`；缺失加密主密钥不是当前邮箱故障原因。
- 自建托管邮箱目前只有产品裁决，尚无基础设施实现。目标为 Aivoya 提供并代运营邮箱，可对定制前缀或后缀收费；当前范围只含基础托管。
- 自建基础设施尚缺：独立服务器与 IP、邮件子域名、PTR/rDNS、SPF、DKIM、DMARC、TLS、邮箱生命周期、配额限速、Bounce/Complaint、监控备份及 tenant/user 绑定。优先评估 Stalwart，但不作为 2026-09-05 演示版本前置条件。
- 自动注册、有效性检测、垃圾标记检测、自动更换邮箱及独立邮箱 MCP 明确延期。

### 当前发布阻断与风险

1. 当前生产部署脚本只自动执行 canonical migrations，尚未自动执行 Web legacy migrations。最新 Unibox、贸易快照和线索关系依赖 Web migrations；未补闭环前直接发布可能产生运行时代码已升级但数据库缺表/缺列的 500。
2. SMTP 授权失败只阻断真实邮件收发，不阻断应用部署；演示若必须展示真实邮件，需要有效客户端授权码及发送→收到→IMAP 回流证据。拿不到授权时必须明确显示未连接或认证失败，不得伪装成功。
3. 本地 canonical `aivoya` 曾误入三条 Web migration，只影响本机、不影响生产或远端；删除性清理尚未授权。正确 `aivoya_web` 已恢复。
4. 真实翻译 Provider、贸易数据刷新、联系人数据刷新及完整邮箱矩阵仍缺外部环境验收。
5. 数字人和工厂巡礼继续 `enabled:false`；生成侧白边、Aivo 侧部署和真实视频 e2e 不属于本次演示发布阻断。

### 2026-09-05 演示版本的预期

- localhost、GitHub integration、GitHub main 和生产网页最终对应同一个 release commit，不再存在“本地已修、线上仍旧”的双基线。
- 线上包含当前 integration 的 Winston 两轮修复、线索广场 / 我的线索及部署加固。
- 主要可演示路径包括：登录、产品资料上传与解析、证据与知识、内容资产预览、搜索、搜索刷新恢复、CSV 导入、裸域处理、线索广场、我的线索、认领退回、客户 360、真实联系人展示、Analytics / Agents 的真实数据或明确演示标识、Unibox 会话与持久化状态。
- 数字人和工厂巡礼入口继续隐藏；长期优化和完整 CRM 不要求在演示前完成。
- 邮箱具备有效授权时，预期完成测试连接、发送、收到和 IMAP 回流；没有有效授权时，预期安全降级为明确的未连接/认证失败状态，不影响其它业务链路。
- 生产发布必须覆盖 canonical 与 Web 两类 migration、数据库备份、服务健康、worker restart 稳定性及目标 commit 身份核对；发布失败不得把数据库回滚等同于代码 symlink 回滚。

### 演示后目标

- 自建托管邮箱作为独立基础设施工作包实施，优先验证独立 IP、独立邮件子域名和主流收件方送达率，再接入 Aivoya tenant/user。
- 完整 CRM、canonical Lead 收敛、邮箱自动化、数字人效果优化、工厂巡礼、历史密钥/密码轮换及既有 lint/test 债按已确认边界继续留在后续池。

## 2026-09-04 三阶段任务编排（只规划，未实施）

按“尽快测试，不以自建 SMTP 为部署前提”的裁决，后续工作拆成三个连续阶段，各自成文：

| 阶段 | 文件 | 目标 | 状态 |
|---|---|---|---|
| 一 | `project_context/14-demo-release-plan-20260904.md` | 演示版安全发布与线上验收，四处 SHA 对齐 | 本次唯一当前目标，尚未实施 |
| 二 | `project_context/15-managed-mail-hosting-plan-20260904.md` | 自建托管邮箱基础能力（Stalwart 为候选，非既定方案） | 待阶段一验收后启动 |
| 三 | `project_context/16-long-term-convergence-plan-20260904.md` | canonical Lead 收敛、完整 CRM、邮箱自动化与技术债 | 拆成四条独立 lane，待阶段二结论 |

### 编排要点

- 阶段一有两个发布阻断：Web legacy 迁移未进入部署链；SMTP/IMAP 认证失败未状态化，设置页可能误显示“已连接”。两者修复后才可合 main。
- 正式统一只能通过 integration 合入 `main` 产生的 merge commit `R`；直接部署 integration 会被下一次 main push 覆盖。
- 阶段二的 Stalwart 必须先在隔离实验室通过 submission、IMAP、queue 事件、DSN 重放、open-relay 拒绝、备份恢复和一次升级回退，才允许投产；失败则转 Postfix+Dovecot+Rspamd 评估。
- 阶段三禁止大爆炸迁移：两库之间没有分布式事务，只能用 durable outbox + 幂等 projector 影子双写，再按租户 flag 灰度；本阶段不物理删除 legacy 表。
- 阶段三存在一个未裁决的产品冲突：CSV 导入的 Lead 默认可见性，旧设计要求 `HIDDEN`，当前 B2 实现写 `LISTED`。需铭哥裁决后才能开始 canonical Lead 扩展。

### 已排除的路线（不重走）

1. 先自建 SMTP 再发布。
2. 用 workflow_dispatch 直接部署 integration 当作版本统一。
3. 只迁 canonical 数据库、不管 Web legacy 迁移。
4. 邮箱授权失败就暂停整个版本发布。
5. 一次性完成 canonical 收敛、CRM 与邮箱自动化。
6. 继续按 13 号作战计划或 `~/.claude/plans/eager-seeking-feigenbaum.md` 执行（均为历史阶段产物，不构成当前授权）。

### 目标状态记录

mission / daily / stage 已写入本工作树的 `.goal.md` 与 `.goal-log.jsonl`（lane=`release`）。这两个文件被 `.git/info/exclude` 排除，**只存在于本机**，不随仓库分发；跨机器或重装后需按本节重建。

### 工作树遗留

`apps/web/src/components/pages/content/ProductFolders 2.tsx` 与 `ProductFolders.test 2.tsx` 是未跟踪副本。实测：test 副本与正式文件内容完全一致（同 SHA-256），组件副本与正式文件不同。来源待确认，任何 Agent 不得提交或删除；release 验收使用另建的干净 worktree。
