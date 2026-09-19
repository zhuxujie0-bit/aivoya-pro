# Aivoya 现状记录 · 2026-09-19

本文件记录截至 2026-09-19 13:00（Asia/Shanghai）的可观察状态：代码库、云端 PR、本地环境、数据、
已合并的改动及其原因、以及未解决的问题。

沿用 `2026-09-08-current-state.md` 的规格：以 grep、命令输出、页面实测为依据；
无法证实的写「未确认」。与前一份冲突处以本文件为准，并标出差异。

---

## 1. 项目路径已变更

```
旧  …/NB 引擎数智/00_内部产品与系统/00_Aivoya
新  …/NB 引擎数智/00_软件产品与系统/01_Aivoya
```

2026-09-19 12:00 前后发生，非本次操作所致（谁改的未确认）。后果与处理：

- 全部 116 个 worktree 的 gitdir 指向旧路径而失联。
- `git worktree prune --dry-run` 提示要清掉 115 条登记。**未执行** —— 那些目录仍在磁盘上，
  其中 82 个带未提交改动，prune 只删登记会让它们脱离 git 管理。
- 改用 `git worktree repair <path>` 逐个修复。结果：116 个全部可被 git 识别，失联 0 个，
  82 个未提交改动全部保留。
- 旧路径上的 web/api/worker 进程随之失效，已按 PID 停止并在新路径重启。

`2026-09-08-current-state.md` 里记录的工作树路径（`/Users/eric-mingle-69/Documents/Local send/…`）
已不适用。

## 2. 代码库状态

| 项 | 值 |
|---|---|
| 工作树 | `…/01_Aivoya/.worktrees/main-20260919` |
| 分支 | `local/main-20260919`（跟随 `origin/main`） |
| HEAD | `adb3c709` |
| 工作区 | 干净（`git status --short` 输出 0 行） |
| remote `origin` | `https://github.com/winengintel/aivoya-pro.git` — 项目默认仓库 |
| remote `personal` | `git@github.com:hackcrr/aivoya-pro.git` — 迁移前的旧仓库 |
| remote `forge` | 本地 Forgejo `http://127.0.0.1:3000/owner/aivoya-pro.git` |
| 仓库访问权限 | 铭哥的**个人账号** `Ming-Sir-69`（不是工作账号 `Eric-Mingle-69`） |
| 分支数 | 175（清理前 289） |
| worktree 数 | 117 |

**GitHub 直连当前不通**，须走本地代理 `127.0.0.1:7897`：
```
git -c http.proxy=http://127.0.0.1:7897 push …
HTTPS_PROXY=http://127.0.0.1:7897 gh …
```
2026-09-18 之前情况相反（代理关闭、直连可用）。每次操作前实测，不要照抄。

## 3. 云端状态

`origin/main` = `adb3c709`。**开放 PR 数：0。**

2026-09-19 合并了 6 个 PR，共 32 个提交：

| PR | 内容 | 备注 |
|---|---|---|
| #6 | 客户库标题口径统一为「客户库」 | |
| #9 | 客户库其余用户可见文案统一为「客户」 | base 原为 #6，改回 main 后合并 |
| #17 | 客户库：整表拉取、筛选滚动穿透、验证态口径、分组管理、国家角标、评分 UI 关闭 | 与 #6/#9 有 2 处冲突，本地解决后推送 |
| #22 | 把 #2 的发送节奏设置适配到当前 3 步向导 | |
| #23 | 页名与页面操作移到顶栏，正文从内容开始 | 与 #17 有 1 处冲突，本地解决后推送 |
| #24 | 产品上传入口去重、跨文件夹累积选择、切板块不丢进度 | base 原为 #23，改回 main 后合并 |

**#2（winengintel，发送节奏）被 GitHub 自动标记为 MERGED** —— #22 合并时把它的提交一并带入 main。
作者的工作完整保留，未要求其返工。

已关闭且未合并：

- **#4**（winengintel，邮件自动跟进）：提交已全部在 main（`git merge` 返回 Already up to date），
  PR 本身无待合并差异。
- **#3**（LinkedIn 采集工具，185 提交）：现阶段触达渠道只做 Email，WhatsApp 与 LinkedIn 都不做。
  分支 `worktree-handoff-linkedin-local-board` 保留在远端。已验证：与 main 零冲突，
  对 `apps/` 0 个文件改动，不碰 prisma schema 与 migration，
  根 `package.json` 只新增一个 workspace 和 4 个 script，不改任何现有依赖版本。恢复时重开 PR 即可。

### 回退锚点

| 标签/分支 | 指向 | 用途 |
|---|---|---|
| `rollback/before-merge-20260919` | `0575555f` | 合并前的 main，已推送到 origin |
| `archive/forge-main-before-sync-20260919` | Forgejo | 同步前的 forge/main |
| `.worktrees/branches-before-cleanup-20260919.txt` | — | 清理前 288 个分支的名称+SHA |
| `.worktrees/worktrees-removed-20260919.txt` | — | 被移除的 worktree 路径清单 |

各 PR 的原分支均以 `--delete-branch=false` 保留。

## 4. 三层一致性

| | HEAD | 与云端代码差异 |
|---|---|---|
| 云端 `origin/main` | `adb3c709` | 基准 |
| 本机 `main` | `adb3c709` | 0 个文件 |
| `forge/main` | `daca04ed` | 3 个文件 |
| `forge/github-main` | `adb3c709` | 0 个文件 |

forge 的 3 个文件差异是它独有的一份交接文档（`knowledge/pending/spp-aivoya-handoff-81eb7383.json`
与 `project_context/03-`、`04-codex-controller-*`），代码部分逐字节一致。
Forgejo 同步一律用**合并**而非覆盖，以保留这份文档。

## 5. 本地运行环境

三服务均从新路径启动，脚本在 `/tmp/start-aivoya-{web,api,worker}.sh`：

| 服务 | 端口 | 健康判据 | 数据库身份 |
|---|---|---|---|
| web | 3344 | `/` 返回 200 | `aivoya_web` ← **必须覆盖 DATABASE_URL** |
| api | 3355 | `/api/v1/me` 返回 **401**（未认证的正确响应；000 才是没起来） | `.env` 里的 DATABASE_URL（`aivoya`） |
| worker | — | 日志出现 `Aivoya worker runtime started` + `model_egress_probe: reachable` | `aivoya_worker` 角色 |

依赖容器：`aivoya-postgres-1`、`aivoya-redis-1`、`aivoya-minio-1`、`aivoya-mailpit-1`，均 healthy。

### 启动的三个坑（每条都实际踩过）

1. **必须注入 .env**。直接 `npm run dev:worker` 会在 config 阶段退出，日志只给
   `WORKER_CONFIG_INVALID` 不说缺什么。做法同 `scripts/dev-local.sh`：`set -a; . ./.env; set +a`，
   另需 `NODE_USE_ENV_PROXY=1` 与 `AGENT_POLICY_DIR=<repo>/packages/agent-contracts/agents`。

2. **web 必须覆盖 `DATABASE_URL` 指向 `aivoya_web`**，并置 `VITE_API_BASE_URL=""`。
   漏掉会连到 canonical 库 `aivoya`，页面报
   `relation "UserLeadRelation" does not exist`、客户库显示 0 条。

3. **端口是 5432**。`scripts/dev-local.sh` 里的 `55432` 是过时的兜底默认值，照抄连不上。

### 两条进程管理注意事项

- `apps/api` 与 `apps/worker` 的 dev 命令**都是** `tsx watch src/main.ts`。
  用 `pkill -f "tsx watch src/main.ts"` 停 worker 会把 api 一起杀掉（已发生过一次）。
  停单个服务先用 `ps aux | grep tsx` 取具体 PID。
- 用 `nohup <脚本> & disown` 启动。挂在会话前台会被后台任务的内存配额杀掉，
  表现为「服务莫名死掉」，而系统内存其实充足。

### node_modules 的跨 worktree 依赖

各 worktree 的 `node_modules` 是指向 `m7-leads-20260914/node_modules` 的软链，
而 `@aivoya/*` 由该处解析到 **m7-leads worktree 的 packages 目录**。

后果：在自己的 worktree 里 `npm run build --workspace @aivoya/contracts` 产出的 dist，
运行时读不到。曾因此出现 api 启动报
`Cannot find module '@aivoya/contracts/dist/pricing/public-catalog.js'`。
当时的处理是把构建好的 `dist` 与 `src/generated` 同步到 m7-leads 对应目录（两者都被 .gitignore）。
**永远不要在 worktree 里跑 `npm install`**，会破坏这套软链。

## 6. 本地数据

`aivoya_web` 库：

| 表 | 行数 |
|---|---|
| Lead | 115（其中 108 条来自采集脚本） |
| Company | 80 |
| Contact | 89 |

采集脚本：`scripts/seed-real-leads-20260917.mjs`，幂等，回退 SQL 写在文件末尾。

**数据形态是「刚爬取下来」的原始状态**：`verificationStatus` 全部 `unknown`、
`verificationSource` / `verificationCheckedAt` / `emailVerifiedAt` 全空、`VerificationResult` 零行、
`stage` 全为 `new`。验证是用户在产品里自己触发的动作，不是数据自带的属性。

数据来源与边界（可复核）：公司信息与邮箱取自各公司官网 Kontakt / Impressum / Contatti 页原文，
不按 `firstname@domain` 之类规则拼接；联系人姓名只在官网明确把「姓名 ↔ 邮箱」对应时才写，
其余留空由 `contactDisplayName` 降级显示邮箱；23 条只有公司没有联系方式，邮箱留空照样入库。
覆盖 PL / DE / GB / NL / IT / SE / CZ / ES 八国，行业为虫害防治与防虫用品的海外进口批发商。

`Lead.scores` 保留了评分，因为本地既有的爬取数据同样带分，说明打分发生在采集阶段而非验证之后；
但 reasons 只写采集当时页面上看得到的事实，不含任何验证结论。

### 库里有 3 条编造的联系人

`contact-test-*`，姓名为 Alex Chen / Jordan Lee / Ming Yang，邮箱都是铭哥本人的
`1254406948@qq.com`，`verificationStatus=verified`、`verificationSource=local-connected-mailbox`。
非本次写入，疑似邮箱连接功能或桌面端同步流程的产物。**铭哥指示先留着不清理。**

### 登录

localhost 登录用 `admin@aivoya.local`，密码是 `.env` 里的 `DEV_SEED_PASSWORD`
（当前值 `replace-with-at-least-12-characters`，种子默认值未替换）。

**开发态的身份解析与登录的是谁无关**：`apps/web` 的内嵌后端走 `developmentActorFromEnv`，
actor 固定为 `tenant=default` / `user=development-user`（`.env` 里的 `DEVELOPMENT_TENANT_ID`
与 `DEVELOPMENT_USER_ID`）。往库里写数据必须用这两个值，否则界面上一条都看不到。

## 7. 本次合并改动的要点与原因

只记录「为什么这样做」，实现细节见各 PR 与提交信息。

**性能**：`useNotifications` 是布局级 hook，每页都跑，却为 3 条通知把整张客户表拉下来
（当时 23,799 行）；仪表盘用 `listTask3Leads().length` 数总数。两处改为 `/leads/page` 带
`pageSize` 读 `page.total`。全表拉取由 2 处降到 0 处。

**国家角标**：原先是 `country.slice(0, 2).toUpperCase()` 只给 United States 开特例。
英文名恰好以 ISO 代码开头的碰巧正确（Italy→IT、Czechia→CZ），其余一律错：
Poland→PO、Germany→GE（GE 是格鲁吉亚）、Spain→SP、Sweden→SW、United Kingdom→UN。
本地原先只有澳大利亚和加拿大，AU/CA 正好蒙对，所以长期没露头。
现统一到 `lib/country-iso.ts`（60+ 国映射表），认不出返回 `--` 而不是猜——
角标写错比不写更糟，错值还会一路带到点阵地图。

**评分不对外展示**：三维评分（可信度/成熟度/优先级）目前的算法是采集阶段按证据条数加出来的，
没有校准。已关闭全部前端出口：页头平均值、「高优先级（≥80）」、评分区间筛选、
受众行的 `P43` 角标、详情抽屉的三维仪表、CSV 导出的三列。
`Lead.scores` 继续写库，服务端 summary 照常返回。评分标准定下来后把注释放回即可。
（「高优先级（≥80）」是额外一并隐藏的：当前打分上限约 55 分，这个数永远到不了 80，恒显示「0 条」。）

**页名只出现一次**：此前侧栏高亮、顶栏标题、顶栏面包屑末节、正文 H1 共四处重复同一个词，
且顶栏那两行紧挨着渲染。现在面包屑整体移除，页名与副标题、页面级操作按钮统一显示在顶栏
（由 `PageHeader` 经 `PageHeadingProvider` 上报，因为副标题是页面算出来的动态文案），
正文直接从内容开始。每页 `<h1>` 从 2 个降为 1 个。

**上传入口**：产品资料库原有三个入口做同一件事——「批量导入」「上传资料」两个按钮的 `onClick`
都是 `triggerUpload`，而它打开的正是拖拽框的文件选择器。「批量导入」没有任何独立的批量或
CSV 逻辑，已删除。保留的「上传资料」移到「上传与解析」卡的标题行右侧。

**跨文件夹选文件**：`openConfirmation` 里 `setPendingFiles(accepted)` 直接覆盖，
于是切到另一个文件夹再选，第一批就没了。根子上是浏览器的 `<input type="file" multiple>`
一次只能选中同一个文件夹里的文件。现改为累积（同名+同大小+同修改时间去重）、
可逐个移除、加「继续添加」，与 Google Drive / Dropbox / Notion / WeTransfer 一致。

**解析进度不随切板块丢失**：解析跑在后端（`ParseJob`，状态 ACCEPTED/QUEUED/RUNNING），
前端每 1.5 秒 `poll()` 一次，人离开不会中断它，丢的只是可见性。
原因是队列 state 与轮询守卫都在 `UploadPanel` 内部，面板一卸载 `mounted.current` 置 false、
所有 poll 直接 return。现把两者提到应用级 `UploadQueueProvider`（挂在 `AppLayout`）。
**应用级 alive 绝不能在组件卸载时置 false**，否则等于又把轮询停了。
没有 Provider 时退回组件内 state，行为与以前一致，`UploadPanel` 那 1249 行轮询逻辑一行没搬。

**曾考虑并排除**：禁止解析期间切换页面。排除理由是解析在后端、切页面不中断，
锁住导航拦不住任何事故，只是把人按在页面上干等；Google Drive / Dropbox / Figma / Vercel
的做法都是不阻断导航。真正会中断的只有「文件还在从浏览器往服务器传」的阶段。

## 8. 测试基线（重要）

`apps/web` 全量：**2479 个测试中 175 个失败，28 个文件失败**。这是 main 的既有状态。
合并前基线是 178 个，现在少 3 个（`email-rotation-send.test.ts` 经 #22 修好）。

失败分两类：

**（a）环境问题，不影响产品。** 大部分是需要真实测试库的集成测试。
例如 `crm-prisma-repository.test.ts` 实际是 `11 skipped`，报
`ENOENT: prisma/migrations/20260723063040_init_task4/migration.sql`。

**（b）7 个 UI 测试，指向真实的功能缺失——未解决，见第 9 节。**

判断自己的改动是否引入回归，要与这个基线对照，不能只看「有没有红的」。
另外 `ProductCombobox.tsx` 有一条既有的 `react-hooks/set-state-in-effect` lint 告警。

## 9. 未解决的问题

### 9.1 统一回复页缺三个入口（待查清成因）

`Inbox.test.tsx` 断言的三个元素在产品组件里**一处都不存在**：

| 断言的元素 | 组件中出现次数 |
|---|---|
| 创建报价任务 | 0 |
| 查看客户信息 | 0 |
| 三维评分 | 0（该词在别处有 3 处，Inbox 里没有） |

但 i18n 字典里 `inbox.createQuoteTask: "创建报价任务"` 仍在，测试也仍在断言。
即文案与测试都认为该有，UI 却没有。由此产生 4 个失败（另 3 个来自 `AdminBilling.test.tsx`，
运营台套餐标签本地化，同类性质）。

已确认属 **`apps/web` 网页端**（测试文件为 `apps/web/src/pages/Inbox.test.tsx`），
铭哥已明确「网页端我们自己决策」。

**未确认**：这三个入口是当初有意砍掉（则应清理孤儿文案与过期断言），
还是某次重构中丢失（则是功能回归，应补回）。`Inbox.test.tsx` 最后一次改动是
`28638867`（2026-09-15，全局改名）。下一步是用 git 历史定位它们消失于哪次提交。

### 9.2 上传进度浮层的范围（已定，无需改动）

队列现已跨板块存活，但仍渲染在产品资料库页内，在内容资产页看不到。
铭哥 2026-09-19 指示：**浮窗就放在产品资料库中，内容资产不加入**。
即当前形态即为目标形态，不需要做常驻浮层。

### 9.3 其他

- 本地 `.worktrees` 占用约 14G（清理前 17G），117 个 worktree 中 82 个带未提交改动，
  未逐个甄别其价值。
- 生产部署状态本次未涉及，见 `2026-09-08-current-state.md` 及 deploy 相关文档。

## 10. 协作约定（来自铭哥，2026-09-19）

冲突处理按来源分三类：

1. **我方自己造成的冲突**——自己决策自己修复，以用户体验和 UI 效果为准。
2. **我方与他人共同造成的冲突**——在不改动或极少改动对方的前提下，调整我方代码去适配。
3. **纯他人的冲突**——先拉到本地改、测通，确认符合原作者设计思路后提 PR 给对方，再本地合并。

以及：**与他人冲突时以他人为准，改我方来兼容。**

本次 #22 即按第 3 类处理：查明 main 的 `f5a12008`（Customer Development — email-only,
no approval step）把向导从 4 步收成 3 步、删掉审核授权步，而 #2 基于 4 步结构开发；
适配时保留 #2 的节奏控件并放进第 2 步（那一步本就是「设置跟进节奏」，与 #2 本意一致），
丢弃被一并带来的授权步区块，`Agents.tsx` 取 main 版本，
`campaigns.ts` 里 #2 新增的文案一个字未动。

当前阶段优先级：**稳定性第一，其次优化 UI 与使用逻辑，不加新功能。**
触达渠道只做 Email，WhatsApp 与 LinkedIn 都不做。
