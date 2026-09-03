# 下一阶段作战计划（2026-09-03 15:30 铭哥口述整理）

> 状态：规划稿，尚未开工。三条线并行：**主线收尾 → 上云发布**、**Winston 13 项修复线**、**Aivo 工厂巡礼线**。
> 分线原则：主线与修复线分开分支、分开 PR；每完成一个部分先在本地提交并记录，再进入下一部分。

## 0. 铭哥 15:25 验收结论（内容资产页，本地）

| 项 | 结论 |
|---|---|
| M5 PDF 抽屉内预览 | ✅ 关闭 |
| M6 手册卡点击进 PDF 而非 lightbox | ✅ 关闭 |
| M7 数字人卡封面 | ✅ 关闭；**新需求 M7b**：视频是竖版、卡片框是横版，封面要放大/拉宽占满框（object-cover 填充，不留灰边） |
| 工厂巡礼（前端可见 / 端到端） | ❌ 均未关闭 |
| 本地 `.env` 遗留 | 待主控最后整合 |

---

## 1. 主线 A：本轮收尾（先做，全部本地提交后再分线）

| # | 任务 | 执行 | 验收 |
|---|---|---|---|
| A1 | 提交 Sonnet 的 M6/M7 改动（AssetCard 点击映射、视频首帧封面） | 主控 commit | 工作树干净，推到 PR #143 |
| A2 | **M7b 视频封面占满卡片**：竖版视频在横版框内 `object-fit: cover` 居中裁切；保持 hover 不自动播放；海报/手册封面同一规则 | Sonnet | 浏览器截图：数字人卡无灰边；typecheck + content 目录 vitest |
| A3 | 本地 `.env` 整合：把 Sol 写入的本地 Aivo token/端口/allowlist 收进注释块并标注"仅工厂巡礼本地 e2e 时启用"；`S3_PUBLIC_ENDPOINT` 保持停用；核对 `.env.bak-s3public-*` 后删除多余备份；写一份 `.env` 键位说明到 08 runbook | 主控 | `grep` 无未注释的 `.invalid`；API/worker 重启后内容资产页预览/缩略图正常 |
| A4 | PR #143 第二轮独立安全审查（针对 `c093aa44`…`941fc4e0`），要求 `VERDICT: PASS` | Sol | 审查报告落 `/tmp/sol-review-143-r2.log` |
| A5 | 合并 PR #143 → `integration/content-pipeline-test-20260901` | 主控（gh） | 整合分支 CI 绿 |
| A6 | 未关闭项归档：把工厂巡礼、线索广场、暂缓池、Winston 决策项写入 05 决策日志"未关闭清单"节 | 主控 | 05 文档更新 |

**A 线完成定义**：整合分支包含全部本轮内容管线成果；本地 localhost 与整合分支一致；工作树干净。

---

## 2. 主线 B：上云发布（A 线完成后开启，预计是最大的一块）

目标：整合分支部署到生产（`aivoya.szyqai.com`），发布站点可看到本轮全部效果。

### B0 前置约束（已知事实）
- push `main` = 立即生产部署，且**不推 main、不替坚鹏哥合并 main**；生产部署走 `deploy-production.yml` 的 `workflow_dispatch`，ref 选整合分支。
- 只有一台生产机；坚鹏哥 push main 会覆盖回来 → **必须先协调部署窗口**。
- DB migration 不自动回滚（有 pg_dump 备份，恢复手工）。

### B1 差异盘点（只读，Sol）
| 项 | 内容 |
|---|---|
| 迁移 | 整合分支相对生产新增的 `packages/database/prisma/migrations/*`（至少：evidence_input_image_artifacts、digital_human_recovery_provider_check、以及 09-01 以来所有）；逐条标注是否可逆 |
| 环境变量 | 生产 `.env` 缺的键：`OPENAI_*`/`DIGITAL_HUMAN_LLM_*`、`HEYGEN_*`（含 `HEYGEN_REQUEST_TIMEOUT_MS=90000`）、`PRODUCT_VISION_*`、`S3_PUBLIC_ENDPOINT`（真实 HTTPS）、`AIVO_*`（工厂巡礼，可先留空 fail-closed）、`COMPANY_DISCOVERY_PROVIDER`、`PHASE_ONE_ENABLED=true`、代理相关 |
| 运行角色 | 生产 API 用 `aivoya_app`、worker 用 `aivoya_worker`（`list_active_tenant_ids()` EXECUTE 授权）；DIRECT 只做 migrate |
| 构建 | `packages/*` dist 在部署流水线里是否 build（本地 tsx 走 dist 的坑不能带上线） |
| 安全 | `.env.shared` 历史真实 key 轮换（暂缓池 #4）**上线前必做**；日志泄露修复已入 #143 |
| 租户 | 10 个体验租户 `trial-c01…c10` 在生产执行 `provision-trial-tenants.mts`（凭据文件 0600，不入库） |

### B2 部署执行（主控 + Sol）
1. 与坚鹏哥约定窗口（铭哥出面）。
2. 生产 pg_dump 备份 → `DATABASE_URL=$DATABASE_DIRECT_URL npm run db:deploy`。
3. 生产 `.env` 补键（铭哥在自己终端写入，不经聊天传 key）。
4. `workflow_dispatch` 部署整合分支；检查 release symlink、PM2/systemd 状态。
5. 体验租户开通。

### B3 线上验收（主控用真实浏览器 + Sol 只读核验）
| 路径 | 验收点 |
|---|---|
| 登录 | trial 租户能登录、租户隔离（互看不见） |
| 上传解析 | JPG/PDF/DOCX 上传 → 解析 SUCCEEDED → 证据页九宫格 |
| 海报 | 生成英文 PNG，可预览、下载字节/SHA 一致 |
| 手册 | 公差场 PDF，无空白页，抽屉内可滚动预览 |
| 内容资产页 | 卡片等高、缩略图、lightbox、下载仅按钮 |
| 搜索 | Outscraper 真实结果 |
| 数字人/工厂巡礼 | 入口不可见 |
| 日志 | 无 key/正文泄露 |

### B4 回滚预案
symlink 切回旧 release；DB 若已迁移则按备份手工恢复；记录到 08 runbook。

---

## 3. 修复线：Winston 13 项（与主线分离，独立分支 `fix/winston-*`，19 个 Codex 额度）

### 3.1 决策默认值（如无异议按此执行；改动需在派工前说明）
1. 线索真源切 canonical `desktop_leads` + `user_lead_relations`（12 号文档）；985 条 legacy 回填。
2. 裸域名接受，服务端补 `https://` 存绝对 URL，一个合同覆盖前后端/legacy/canonical。
3. 认领：同一线索同时 1 个 active 认领人，搜索者/导入者关系永不转移；广场显示"已被认领"不显示人；CSV 导入默认进导入者"我的线索"、不公开。
4. 缺联系人名显示"未识别联系人 · 公司名"；星标每用户私有；翻译按需生成 + 缓存（现有 OpenAI 通道）；未接通的 Analytics/Agents 模块显式标"演示"；邮箱首期只承诺应用密码 SMTP，OAuth 不做。

### 3.2 工作包与派工（依 11 号文档 4.x，按域串行、跨域并行）

| 包 | 覆盖 | 执行者 | 额度 | 依赖 | 分支 |
|---|---|---|---|---|---|
| A | P-01 上传闭环（先查生产 `S3_PUBLIC_ENDPOINT`；错误分层；UI 失败态） | Sol → Sonnet | 2 | 无 | `fix/winston-a-upload` |
| E | P-04 去 Mock（真实查询 + 演示标签） | Sol + Luna + Sonnet | 3 | 无 | `fix/winston-e-analytics` |
| F | P-13 邮箱矩阵 + 生产硬化（支撑 P-06） | Sol + Luna | 3 | 无 | `fix/winston-f-mail` |
| C | P-07/P-08/P-09 Unibox 身份合同 + 客户 360 deep link | Sol → Sonnet + Luna | 3 | 无（与 B 同改 `Leads.tsx` 需排队） | `fix/winston-c-unibox-identity` |
| B | P-02/P-03/P-05/P-12 线索导入/网址/ImportYeti/CTA | Sol → Luna + Sonnet | 4 | 决策 1–3；与线索广场共用数据模型 | `fix/winston-b-leads` |
| D | P-06/P-10/P-11 发送/翻译/星标 | Sol → Luna → Sonnet | 3 | C 之后；SMTP 实收依赖 F | `fix/winston-d-unibox-actions` |
| 复审 | 每包合并前 Sol 独立审查 | Sol | 1（合批） | — | — |

执行顺序：**第一波** A、E、F、C 并行 → **第二波** B（含线索广场 Sol 包）→ **第三波** D。每包：独立 PR → Sol 审查 PASS → 合入整合分支 → 本地真实点一遍 → 记 05 日志。

---

## 4. Aivo 工厂巡礼线（铭哥拥有 Aivo 权限，主控直接推进）

| # | 任务 | 状态 |
|---|---|---|
| F1 | Aivo 分支 `codex/aivoya-factory-tour-service-20260903`（`d0e3dfd`）回灌主仓并 push、开 PR 到 main（不直接 push main） | 待铭哥点头 |
| F2 | Aivo ECS `/opt/engintel/.env`：`AIVO_INTERNAL_SERVICE_TOKEN`、`AIVO_INTERNAL_SERVICE_ACCOUNT_ID=aivoya-service`、`AIVO_SERVICE_ALLOWED_INPUT_HOSTS=<Aivoya 公网对象存储 host>`；执行 `sql/0032_service_media_jobs.sql`；确认无 running job 再 reload | 铭哥/主控 |
| F3 | Aivoya 侧：`AIVO_MEDIA_PROVIDER=live`、`AIVO_API_BASE_URL`、`AIVO_SERVICE_TOKEN`、`S3_PUBLIC_ENDPOINT`（真实 HTTPS）、`AIVO_PUBLIC_MEDIA_INPUT_HOSTS`、`AIVO_PUBLIC_MEDIA_OUTPUT_HOSTS`（含 `v3b.fal.media`/`storage.googleapis.com` 实际值） | 随 B 线 |
| F4 | 真实 e2e 一次（Veo 3.1 Fast 8s ≈ $1.20），验收 Job/ContentAsset/MIME/字节/SHA + Aivo job 记录 | 需铭哥授权费用 + 提供公网对象存储域名 |
| F5 | 效果满意后再开 UI 入口 | 保持 `enabled:false` |
| F6 | 已知风险：PM2 reload 期间 `fal.subscribe` 中断会遗留 running job → 需持久化 Fal request ID + reconciler | 后续 |

---

## 5. 未关闭 / 暂缓清单（归档，后续继续）

| 项 | 来源 | 重启条件 |
|---|---|---|
| 线索广场实施（12 号设计） | 主线 | 决策 1/3 确认 → 并入修复线 B 包 |
| 工厂巡礼端到端 + UI | 主线 | 第 4 节 F1–F5 |
| 数字人效果打磨（脚本/形象/时长） | 主线 | 有客户需求时 |
| 中文海报、手册视觉衔接、原因级错误码、额度监控、同名产品检测、providers.test 既有失败 | 05 暂缓池 | 原条件不变 |
| `.env.shared` 历史 key 轮换 | 安全 | **上云 B 线前必做** |
| `ProductFolders.test.tsx` 2 个既有失败 | 测试债 | 随内容域下次改动 |
| Web/Worker 全量 lint 既有错误（worker 4、web 18） | 技术债 | 独立小 PR |
| Aivoya legacy runtime ↔ canonical 双轨收敛 | 架构 | 修复线 B/C 之后专门立项 |

---

## 6. 额度台账

| 线 | 预算 | 已用 | 剩余 |
|---|---|---|---|
| 主线（Luna/Sol/Sonnet） | 8 | 5（Sol 安全修、Sonnet 预览、Sol 线索设计、Sol Aivo、Sonnet 点击/封面） | 3 → A2、A4 + 1 机动 |
| Winston 修复线 | 20 | 1（汇总） | 19（按 3.2 分配） |
| 上云 B 线 | 未定 | 0 | 需铭哥另批 |
