# 交接文档：桌面采集器修复 + 导入 Aivoya 链路打通

**日期**：2026-08-26
**范围**：`apps/desktop/**`（主要）、`apps/api` 3 个文件、`.env` 1 处
**验证方式**：全部用真实数据 / 真实服务实测，非 mock
**测试**：`npm run test --workspace @aivoya/desktop` → 23 文件 / 124 用例通过；lint 干净

---

## 一、必须优先处理的三件（会影响生产）

### 1. 生产环境需要 `json({ limit: '16mb' })`

`apps/api/src/bootstrap.ts` 此前**没有配置请求体上限**，走 Express 默认 **100kb**。
而导入契约允许单批 500 条候选（`LeadImportPreviewRequestSchema.candidates.max(500)`），
实测每条含证据后约 20KB，满额约 10MB。**契约和服务端配置本身是矛盾的。**

实测边界（同一份数据，只改条数）：

| 载荷 | 结果 |
|---|---|
| 52–70 KB | 401（token 过期，但**请求到达了鉴权层**） |
| 167 KB | **500** |
| 396 KB | **500** |

超限请求在**路由和鉴权之前**就失败，所以：
- 返回笼统的 `Internal server error`，没有业务错误码
- **服务端日志里连这条请求都没有**（同批次的 login 201 有记录，preview 一条没有）

排查成本极高。生产部署必须带上这个配置。

### 2. 服务端 preview / commit 结果不一致（本质缺陷，尚未修复）

`desktop_leads` 有部分唯一索引：

```sql
UNIQUE (tenant_id, primary_domain) WHERE primary_domain IS NOT NULL
```

即**一个域名只允许一条线索**。但 `preview` 只与**库中已有**线索比对，**不检查本批内部冲突**。

实际后果：154 条候选中有 10 组同域重复（同一连锁的多家门店），
preview 全判为 `create: 151`，commit 到第二条同域时抛未捕获的 Prisma 异常：

```
PrismaClientKnownRequestError: Unique constraint failed on the (not available)
  at tx.lead.create() — packages/database/src/leads/lead-store.ts:85
```

→ HTTP 500，**整批回滚**。

（`(not available)` 是部分唯一索引的典型表现 —— Prisma 无法表达 partial unique index，拿不到约束名。）

**当前状态**：我在桌面端加了客户端兜底（见 §3.4），但**任何其它客户端仍会踩**。
建议服务端在 preview 阶段检测批内 `primary_domain` 冲突，标为 `conflict` 或自动合并，
而不是让 commit 抛未捕获异常。

### 3. `DESKTOP_LEAD_SYNC_TENANTS` 生产映射

同步器（`desktop-lead-syncer.ts`）、运行时、手动接口、适配器分支主 Claude 都已实现，
但 `.env` 中该变量为空 → 后台轮询不启动 → **同步从未运行过**。

本地已配置：

```
DESKTOP_LEAD_SYNC_TENANTS=00000000-0000-4000-8000-000000000001=default
                          canonical(aivoya-demo)      web(default)
```

生产需要对应的租户 UUID → webTenantId 映射。为空则同步永不运行，且**不会有任何报错**。

---

## 二、`apps/api` 的 3 个文件改动

### 2.1 桌面登录 500（契约漂移）

**文件**：`auth/desktop/password-login.repository.ts`、`auth/desktop/desktop-auth.service.ts`

PG 函数 `app_private.resolve_password_login_identity()` 返回的列是 `password_hash` + `algorithm`
（与 `password_credentials` 表一致），而 Zod schema 期望 `credential_hash`。
字段缺失 → `.parse()` 抛错 → **对已存在的账号一律 500**。

现象很有迷惑性：邮箱不存在返回正常的 401，邮箱存在才 500。

```ts
// 修正为函数实际返回的列
password_hash: z.string().min(1).nullable(),
algorithm: z.enum(['ARGON2ID']).nullable(),
```

**这个 bug 的连锁影响**：桌面端一直登录不上 → 始终处于访客模式 → 走不做翻译的
`local-planner` → 中文检索词原样进 Google（见 §3.1）。两个看似无关的问题是同一个根因。

**未受影响**：web 的 dev-login 走 `resolve_dev_login_identity()`，是独立路径。

### 2.2 请求体上限

**文件**：`bootstrap.ts` — 见 §1.1。

---

## 三、`apps/desktop` 的改动

### 3.1 检索词：中文原样进 Google → AI 生成英文商业意图检索式

**新增**：`main/planner/query-generator.ts`（+ 测试）
**改动**：`main/planner/local-planner.ts`、`main/ipc.ts`

`local-planner` 的注释写明"不做服务端 AI 翻译/扩词"，字段名叫 `englishQuery` 却装着中文原文。
库里实证：`search_tasks.query = '汽车冲压件'`。

改为用桌面设置里已配置的 DeepSeek 通道（与 `ai-cleaner.ts` 同一模式）生成检索式。
**实测输出**（`汽车冲压件` + 澳大利亚）：

| 角色 | 生成结果 |
|---|---|
| 找采购商 | `"supplier registration" automotive stamping parts` / `"become a supplier" pressed metal components` / `"procurement portal" metal stamping parts` |
| 找制造商 | `automotive stamping parts manufacturer` / `metal stampings factory` / `pressed metal components OEM` |
| 找经销商 | `automotive stamping parts distributor` / `metal stampings wholesaler` / `auto stampings trading company` |

**两处非显然的设计**：

1. **角色意图词必须强制**。第一版只给模型一句角色描述，实测「找经销商」仍生成
   manufacturer/factory/OEM —— 模型直接忽略角色。改为给每个角色一组**必须原样命中**的意图词。

2. **「找采购商」不能搜 buyers**。搜 `buyers`/`sourcing` 返回的仍是卖家，因为为这些词做 SEO 的
   就是供应商本身。改为打**采购方自己发布的页面**（supplier registration / become a supplier /
   procurement portal / RFQ）—— 只有真正在采购的企业才会发布这类页面。

**确定性收口** `sanitizeQueries()`：剥整句引号（保留 `"metal stampings" supplier` 这种核心术语引号）、
拒 `site:`/`filetype:` 等过窄语法、拒仍含 CJK 的（说明没翻译成功）、去重、限长 90 字符。
全部不合规返回 `null` 回落原始输入 —— 宁可退化，不能污染检索。

**计划扇出**：N 条检索式 → N 个任务，目标数量在它们之间**平摊**（60 家 / 3 条 = 每条 20），
而不是每条各抓 60 造成 N 倍抓取量。地名由程序拼接，prompt 明确禁止模型生成地名。

### 3.2 官网判定与候选过滤

**改动**：`extraction/official-site-ranker.ts`、`extraction/site-enricher.ts`、
`automation/collection-orchestrator.ts`

**原缺陷**：`listedWebsiteUrl` 值 +100 分（含义是"地图明确列出的官网"），但搜索路径下
`candidate.websiteUrl` 只是搜索结果链接，也拿到了这 +100。而目录站/社媒的惩罚正好是 −90，
`100 − 90 = 10`，正好压在 `possible_official` 门槛上 —— **黑名单从未生效**。

更讽刺的是：标题 `Foo Ltd - Wikipedia` 里的 "Wikipedia" 会与域名 `wikipedia.org` token 匹配，
倒扣的 90 分又被"名字里的垃圾"反手加回 18 分。

**修复**：
- 拆分信号：`listedWebsiteUrl`（+100，仅地图面板读出）/ `ownWebsiteUrl`（+40，候选自身链接）
- 黑名单从"扣分"改为**硬排除**，优先于一切加分，名单从 6 条扩到 40+ 条
- 候选阶段接入过滤（此前排除名单**只管爬不爬官网，不管收不收候选**，所以 `au.linkedin.com` 照样进候选列表）
- 榜单页识别（`Top 14 … Manufacturers`），需**有数字或复数公司名词**才算，避免误伤真实公司名
  （第一版误伤了 `Best Bar Reinforcements` —— 澳洲真公司）

**注意 `ownWebsiteUrl` 的必要性**：去掉 +100 后，搜索路径唯一的正向信号是"公司名↔域名 token 重合"，
而名字恰恰常是坏的（如 `About us`）→ 名字坏 → 不认域名 → 不爬官网 → 学不到真名字，形成死锁。
`ownWebsiteUrl` 解开这个死锁，且**受排除名单硬否决**（有专门测试锁死）。

**实测回放**（35 条真实候选）：保留 25、拦下 10，零误杀。拦下的是 LinkedIn、YouTube、
B2B 目录（ensun/exporthub/dnb）、市场研究（imarcgroup/mordorintelligence/grandviewresearch）、
"Top … Manufacturers" 榜单页。

### 3.3 联系方式提取与清洗

**改动**：`extraction/contact-extractor.ts`、`storage/contact-cleanup.ts`、`automation/browser-host.ts`
**新增依赖**：`libphonenumber-js@1.13.11`

| 问题 | 根因 | 修复 |
|---|---|---|
| 社媒抓不到 | `if (href.protocol !== 'https:') continue` 在社媒判定**之前**，`http://` 一律丢弃 | 先升级为 https 再判定 |
| 域名变体漏判 | 写死 `.com` | 改为正则，支持 `pinterest.de` / `linkedin.cn` / `fb.me` |
| 分享链接被当账号 | 旧规则 `\/share(?:[/?]\|$)` 要求 share 后紧跟分隔符，LinkedIn 实际用 `/shareArticle`（字母 A）整个漏过 | 改为判断路径首段 `^share`。真实数据里一家公司被塞进 **5 条**分享链接 |
| 同账号重复 | `normalizedValue` 只清 hash 不清 query | 收敛成规范账号 URL；LinkedIn 数字 ID 与 slug 视为同一账号（保留 slug） |
| YouTube 视频当频道 | 无过滤 | 只认 `/channel/`、`/c/`、`/user/`、`/@handle` |
| 电话规则粗糙 | 只有"7–15 位数字、无字母" | 接入 `libphonenumber-js`，按真实号码规划校验，归一成 E.164 |

**电话地区推断三级兜底**（这是关键设计）：
1. **页面 ccTLD** —— 抓 `harringtonindustries.com.au` 按澳洲解析（最可靠）
2. **计划的目标国家** —— 官网是 `.com` 推不出 ccTLD 时兜底。国家名→ISO 用 `Intl.DisplayNames` 反查，中英文都认
3. 只认 `+` 国际格式 / NANP

第 2 级是被一条失败测试逼出来的：`0621 3905 1000`（德国曼海姆）在只有 ccTLD 推断时会被拒 ——
意味着**用 `.com` 域名的德国公司电话会被整批误杀**。

**存量清洗实测**（两次启动累计）：

| | 前 | 后 |
|---|---|---|
| 电话 | 1024 | 781（清掉 243 条畸形号） |
| 未归一电话 | 11 | **0** |
| youtube | 84 | 65 |
| linkedin | 74 | 56 |
| **邮箱 / 联系页** | 707 / 369 | 707 / 369（**零误伤**） |

### 3.4 导入前同域合并（客户端兜底 §1.2）

**新增**：`storage/import-batch.ts`
**改动**：`extraction/deduplicator.ts`（按可注册域比较）、`extraction/registrable-domain.ts`（新增）

采集阶段收候选时，地图渠道的 `websiteUrl` 还是 `google.com/maps/place/…`，`primaryDomain` 为空 ——
**去重发生在域名已知之前**。等富化阶段解析出官网，同一连锁的多家门店才暴露同域
（`doitbest.com` ×4、`tractorsupply.com` ×3）。

`dedupeForImport()` 在发出前按可注册域合并，保留联系方式最全的一条为主体、其余并入。
实测日志：`[import] merged 18 same-domain candidates before import`。

**`registrableDomain()` 的坑**：不能简单取末两段 —— `harringtonindustries.com.au` 会退化成
`com.au`，把所有澳洲企业判成同一家。带多段公共后缀表（`com.au`/`co.uk`/`com.cn`/`co.jp`…），
并有专门测试守这条底线。

### 3.5 公司名修复

**新增**：`extraction/company-name.ts`、`storage/name-repair.ts`
**改动**：`site-enricher.ts`、`collection-orchestrator.ts`、`ai-cleaner.ts`、`browser-host.ts`

**三个原缺陷**：
1. 名字在最不可靠的环节（搜索结果锚文本）被一次性定死 —— `mergeCandidates` 显式
   `displayName: left.displayName`，`mergePage` 爬完官网后完全不改名，AI 清洗的词表只有
   `startseite|home|首页|主页|index`
2. 搜索引擎结果页顶部的类型标签栏（`Web`/`News`/`Maps`/`Images`/`Videos`/`Books`/`Forums`/
   `Shopping`/`AI Mode`）被整排采成"企业"
3. 多行商品标题型脏名整串写进 `display_name`
   （`Simple Treasures for sale\nVictoria Secret … 3.4 fl …\nIn stock`）

**修复**：占位词表按真实脏数据重建（同时守住 `Website Design Co`、`Central Steel`、
`News Corp Australia` 不被误伤）；名字兜底链 = Organization JSON-LD → 页面标题 → 域名反推；
`cleanCompanyName` 取首行；`browser-host` snapshot 取文本时也取首行（`publicPage` 早就做了归一，
snapshot 这边漏了 —— 这是根源）。

**存量修复**：占位名 29 条、多行名 27 → **0**（`Website` → `Chicago Tire MCCook`）。
另清理全库 41 条界面元素误采。

> ⚠️ `name-repair.ts` 第一版**让应用起不来**（`no such column: page_title` —— 我凭想象写了列名，
> 实际标题存在 `payload_json` 里）。现已加 try/catch：**存量修复是增强项，任何失败都不该阻断启动**。

### 3.6 行业相关性判定（已接入，未在真实采集中跑过）

**新增**：`extraction/industry-relevance.ts`

域名黑名单拦不住"是真公司、但不是目标行业"的混入：`dentons.com`（全球最大律所）
因为写了一篇《澳洲汽车市场》报告被当成线索，还抓走 12 个律师邮箱。

也不能只看 AI 简介：`ensun.io`（B2B 搜索平台）被简介成"一家提供金属冲压服务的公司" —— 幻觉。
所以把**目标行业**作为输入显式判定，分四类：`target` / `directory` / `media_or_research` /
`unrelated_industry`，非 target 从库中移除并输出 `[relevance] dropped N …` 汇总日志。

**35 条真实候选验证**：7 个目录站、4 个媒体/研究、律所全部命中。

> ⚠️ 第一版**误杀了两条真线索**（`precisioncomponents.com.au`、`keyflex.com.au`），
> 因为把 `target` 理解成"主营必须逐字等于目标产品"。收敛口径后（明确"同一产业领域即可"，
> 并写明"漏掉真实客户的代价高于多留一条待确认线索"）两条都正确保留。
>
> 已知惯犯（`tradeford.com` 等 B2B 撮合平台）用**确定性名单**堵，AI 只负责长尾 —— 两层叠加。

### 3.7 UI（仅用户点名的三处）

`BrowserPane.tsx`：标签条按渠道去重（内嵌浏览器只有一个 `WebContentsView`，
7 条检索式渲染 7 个「Google」但只能开一个），多条检索式用角标显示。

`LiveResults.tsx` / `ResultsTray.tsx`：移除两个审核按钮，改为"已汇入线索池"提示
（导入统一走线索池的「导入 Aivoya」）。

`LeadPoolPage.tsx` + `index.css`：社媒改为纯图标承载链接；来源页面标签不再竖排。

> ⚠️ **改 UI 必须知道的硬约束**：内嵌浏览器是 Electron 原生 `WebContentsView`，
> 靠 `use-browser-bounds.ts` 上报 DOM 元素的 `getBoundingClientRect()` 定位。因此：
> 原生视图渲染在**所有 HTML 之上**，不能设计任何浮在浏览器区域上方的下拉/弹窗/Toast；
> 承载元素及其祖先链不能加 `transform`/`filter`/`position:fixed`/布局动画，否则浏览器错位。

---

## 四、`.env` 改动

```diff
-DESKTOP_LEAD_SYNC_TENANTS=
+DESKTOP_LEAD_SYNC_TENANTS=00000000-0000-4000-8000-000000000001=default
```

改前已备份到 `/tmp/.env.backup-*`。

---

## 五、端到端验证结果

```
桌面本地线索池       154 条
  ↓ 导入前按域名合并（18 条连锁门店重复）
aivoya.desktop_leads 137 条    ← 6 批 preview 201 / 6 批 commit 201，零失败
  ↓ 同步（scanned 112 / created 109 / merged 3）
aivoya_web 客户库    456 条    ← 347 + 109
```

来源标记：`outscraper` 219 / **`desktop` 137** / `apollo` 71。
桌面来源在客户列表显示「最近活动：桌面采集入池」、「来源：桌面采集」。

**采集质量对比**（同一输入 `汽车冲压件`，真实数据）：

| | 修复前 | 修复后 |
|---|---|---|
| 下发 Google | `汽车冲压件`（中文原样） | 7 条英文商业意图检索式 |
| 候选 / 已爬官网 / 有联系方式 | 44 / 6 / **0** | 35 / 32 / **29** |
| 候选实质 | 搜狐、技术邻、汽车之家、eet-china 文章 | 真实澳洲冲压厂（formero / precisioncomponents / harringtonindustries / ddsmith…） |

---

## 六、构建注意事项（曾导致误判"没修好"）

`packages/database` 的 Prisma client 生成到 `src/generated/prisma`，
**只有 `tsc` 才把它编进 `dist/`**，而 API 通过 `@aivoya/database` 导入的是 **`dist`**。

因此 `prisma generate` 之后**只重启 API 是不够的**，必须：

```bash
npm run build --workspace @aivoya/database   # generate + tsc
# 然后才重启 API
```

集成测试能过、真机却红，就是因为 vitest 配了别名直接走 `src`，绕开了 `dist`。
（`dev-local.sh` 已由主 Claude 修好，会自动带上这步。）

---

## 七、未完成事项

| | 说明 | 建议归属 |
|---|---|---|
| 服务端 preview/commit 不一致 | §1.2，我只做了客户端兜底 | 主 Claude |
| 生产 `16mb` + 同步租户映射 | §1.1、§1.3 | 主 Claude / 运维 |
| 行业相关性判定的真实验证 | 已接入未跑过真实采集 | 我 |
| UI 整体方向 | 只做了点名的三处，大改方向未定 | 待产品决策 |
| ranker 对中日韩公司名失效 | `normalizedTokens` 清空非 a-z0-9，中文公司名的域名匹配信号恒为 0。搜英文市场不受影响 | 我 |
| `User.devCredentialHash` 命名统一 | schema/seed/dev-login/测试四处 | 主 Claude（已确认） |

---

## 八、方法论备注

本轮多个 bug 是**单元测试无法发现**的类型，都靠真实数据/真机暴露：

- `tx.leadImportBatch` undefined —— 集成测试用 vitest 别名走 `src`，真机走陈旧的 `dist`
- LinkedIn 去重失效 —— 跨条目收敛写在了 `if (!dirty) continue` **之后**，是死代码；
  单测测函数本身，bug 在调用顺序上
- 电话残留 11 条 —— `dirty` 只在"丢弃/重复"时置位，**归一值变化不触发重写**
- 批内同域冲突 —— 只有真实连锁门店数据才会触发

建议后续涉及数据管线的改动，都用**真实库回放**作为验收的一部分，而不只看测试绿。
