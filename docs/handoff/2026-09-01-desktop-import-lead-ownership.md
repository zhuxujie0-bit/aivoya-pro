# 交接：桌面导入的线索要带上「归属人」

**日期**：2026-09-01
**范围**：`apps/web/src/server/desktop-lead-syncer.ts`（web 侧，**不是** `apps/desktop`）
**优先级**：高——不改的话，销售用自己的账号导入线索后**在线索池里看不到自己导的线索**

---

## 现象

销售账号（`ljp@szyqai.com`，角色 `member`）在桌面端导入成功、桌面端显示「已新建 1」，但登录 Web 线索池只看到 1 条无关线索。管理员账号能看到全部。

## 根因

可见性规则本身是对的（成员按归属隔离、管理员看全部），**缺的是导入链路没有把「谁导入的」写进 `Lead.ownerMemberId`**：

| 环节 | 有没有归属信息 |
|---|---|
| `lead_import_batches.created_by_id` | ✅ 记录了导入者的 canonical user id |
| `desktop_leads` | ❌ 表里根本没有归属列 |
| `Lead.ownerMemberId`（web 客户池） | ❌ 同步器写入时是 NULL |

生产实测：144 条桌面来源线索，**全部 `ownerMemberId IS NULL`**。

## 要建立的映射链

```
desktop_leads.id
  → lead_import_items.committed_lead_id
  → lead_import_items.batch_id
  → lead_import_batches.created_by_id        （canonical user id）
  → "WorkspaceMember".userId
  → "WorkspaceMember".id                     （形如 crm-workspace-member-<sha256>）
  → "Lead".ownerMemberId
```

生产验证过这条链是通的：138 条桌面线索能追溯到导入者（admin 136 条 / ljp 2 条）。

## 改哪里

### 1. `readDesktopLeads()`（约 70 行）——顺带把导入者读出来

现在只 `tx.lead.findMany(...)`。需要在**同一个 `$transaction` 内**补一次查询，拿到每条 desktop lead 对应的导入者 user id。

**必须在同一个事务里**：`lead_import_items` / `lead_import_batches` 和 `desktop_leads` 一样是 **FORCE RLS**，只有在那个已经 `set_config('app.tenant_id', …)` 的事务里才读得到。在事务外用另一个 client 查会静默返回 0 行（这个坑我今天踩过一次，误判成"表是空的"）。

用 Prisma 模型（`tx.leadImportItem` / `tx.leadImportBatch`）或 `tx.$queryRaw` 都行，产出 `Map<desktopLeadId, importerUserId>`。

### 2. 查 `WorkspaceMember` ——**必须走 web 的 client，不能跨库 JOIN**

`WorkspaceMember` 是 web 侧的表（PascalCase，属主 `aivoya_bootstrap`）。

⚠️ **生产上 canonical 和 web 共用同一个 `aivoya` 库，但本地开发是两个库**（`aivoya` vs `aivoya_web`，见 `CANONICAL_DATABASE_URL` 与 `DATABASE_URL`）。所以**绝不能**把 `WorkspaceMember` 和 `lead_import_*` 写进同一条 SQL —— 本地会直接报表不存在。

正确做法：canonical 事务里拿到 `importerUserId`，退出事务后用 web 的 client 查 `WorkspaceMember`（按 `tenantId` + `userId`），得到 member id。建议在一轮同步开始时一次性把该租户的 `WorkspaceMember` 全查出来做成 `Map<userId, memberId>`，避免每条线索查一次。

### 3. `upsertLead` ——**已核实：现状不支持，且不能走捷径**（主终端 2026-09-01 下午核实）

`apps/web/src/server/search-leads-prisma-repository.ts` 实测结论：

- 入参类型是 `Omit<LeadRecord, "id" | "createdAt" | "updatedAt">`，而 `LeadRecord` 读侧已有 `ownerMemberId`（`toLeadRecord`，约 1041 行）——所以**编译上现在就能传，但会被静默丢弃**：写入走 `leadData()`（约 866 行），字段映射表里没有 `ownerMemberId`。别被"类型能过"骗了。
- **禁止**图省事把 `ownerMemberId` 直接加进 `leadData()`：`upsertLead` 的 update 分支整体 spread `leadData(input)`，而同步每 30 秒轮询、最新一条每轮重同步（见边界 2）——加进去就等于每 30 秒把手动改派覆盖回导入者。
- 正确改法（两处分开）：
  1. create 分支的 `data` 里带 `ownerMemberId: input.ownerMemberId ?? null`；
  2. update 分支**单独**处理：仅当 `existing.ownerMemberId == null && input.ownerMemberId` 时才在 update data 里补 `ownerMemberId`。
- 同文件还有个现成参照：`assignLeadOwner`（归属改派接口）就在这个 repository 里，写法可以对齐。

调用处（desktop-lead-syncer.ts 约 204 行）：

```ts
await repository.upsertLead({
  companyId: company.id,
  contactId,
  stage: "new",
  sourceIds: [sourceId],
  evidenceIds: [evidenceId],
  scores: { … },
  verificationStatus: "unknown",
  // 新增：
  ownerMemberId,   // 查不到导入者或该用户没有 WorkspaceMember 记录时传 undefined
})
```

---

## 四个必须处理的边界

1. **导入者没有 `WorkspaceMember` 记录**——生产上 `admin@szyqai.com` 就没有（表里只有 sales-demo / ljp / winston 三条）。查不到时**保持 NULL、正常同步**，不要抛错、不要跳过这条线索。

2. **不能覆盖已有归属**。同步是每 30 秒轮询的，而且因为 JS `Date`(ms) 与 Postgres(µs) 的精度差，**最新一条每轮都会被重新同步**。如果用户后来手动把线索改派给了别人，重新同步不能把它改回去。→ 只在 `ownerMemberId IS NULL` 时写入。

3. **一条 desktop lead 可能出现在多个导入批次里**（重试、去重合并）。取**最早**那次的导入者，语义上"谁先导进来算谁的"。

4. **`committed_lead_id` 可能为 NULL**（预览过但没提交、或提交失败）。这类没有归属，跳过即可。

---

## 存量数据

**已经回填过了，不用再处理。** 我在生产上按同一条链跑了一次精确回填（单事务）：

- 更新 2 条（都归 `ljp@szyqai.com`：Spartan Mosquito、Mosquito Magnet）
- `admin@szyqai.com` 导入的 136 条因为没有 `WorkspaceMember` 记录未回填，留在未分配状态——admin 本来就看得见，不影响
- 当场核对了**另外 16,987 条非桌面来源的未分配线索一条没动**

判据是 `Lead.sourceIds::text LIKE '%desktop:%'`（同步器写入的是 `sourceIds: ["desktop:<desktopLeadId>"]`）。

---

## 怎么验证

改完后本地跑一次同步，然后：

```sql
-- 桌面来源线索的归属分布，期望不再全是「未分配」
SELECT COALESCE(wm.email, '(未分配)') AS owner, count(*)
FROM "Lead" l
LEFT JOIN "WorkspaceMember" wm ON wm.id = l."ownerMemberId"
WHERE l."sourceIds"::text LIKE '%desktop:%'
GROUP BY 1 ORDER BY 2 DESC;

-- 回归守卫：非桌面来源的未分配线索数量必须不变
SELECT count(*) FROM "Lead"
WHERE "ownerMemberId" IS NULL AND "sourceIds"::text NOT LIKE '%desktop:%';
```

端到端：用**销售账号**（非管理员）在桌面端导入一条 → 等一轮同步 → Web 线索池应当能看到它，归属显示该销售。

建议补一条单测覆盖「导入者没有 WorkspaceMember 记录时不写归属、也不中断同步」。

---

## 生产环境相关（已完成，供参考）

同步器此前**从未运行过**。今天在 `/opt/aivoya/shared/.env` 补了四个变量并重启了 `aivoya-web-runtime`（原 `.env` 备份在 `.env.backup-20260901-061818`）：

```
CANONICAL_DATABASE_URL=<与 DATABASE_URL 相同，生产两边共用同一个库>
DESKTOP_LEAD_SYNC_ENABLED=true
DESKTOP_LEAD_SYNC_TENANTS=00000000-0000-4000-8000-000000000001=00000000-0000-4000-8000-000000000001
DESKTOP_LEAD_SYNC_INTERVAL_SECONDS=30
```

注意 **`DESKTOP_LEAD_SYNC_ENABLED=true` 是必需的**——2026-08-26 的交接文档只提了 tenants 映射，光配映射同步器不会启动（`desktop-lead-sync-runtime.ts:64` 直接 return null）。

---

## 别和这些撞车

`apps/desktop` 目前有一大批**未提交**的改动（爬虫层重构、地图卡片提取、Excel 导出、导入分批与失败隔离等，30+ 文件）。本次改动只碰 `apps/web`，正常不会冲突，但如果要动 `packages/contracts` 请先同步一下。

---

## 主终端补充（2026-09-01 下午，动手前必读）

今天上午 main 合入了 #87–#93 共 7 个 PR 外加若干直推 commit，**开工前先拉最新 origin/main**，不要基于旧基线改。

1. **⚠️ `POST /api/v1/desktop-leads/sync` 已挂登录闸门**（#91 当天合入）：匿名调用现在返回 401。这**不影响**同步器本体——真正的同步走进程内 `startDesktopLeadSyncPoll`，不经过 HTTP 中间件；本地 dev 的 actor resolver 永远放行，本地 curl 触发也不受影响。只有**生产上用 HTTP 手动触发**才需要带会话 cookie。验证时别把 401 误判成同步器坏了。

2. **测试基线**：`apps/web` 全量 `vitest run` 目前有 **~33 个既有失败文件**（与本改动无关，勿因此恐慌，也不得新增）。跑测试前 `export PATH="/opt/homebrew/opt/node@24/bin:$PATH"` 并 `set -a && . ../../.env && set +a`（Node 24 必需，测试要读 .env）。

3. **提交纪律**：commit 只加自己改的文件。工作区里有大量他人未提交的 desktop 改动和杂散文件（`ONBOARDING.md`、`apps/web/aivoyaclaude.txt`、`.claude/worktrees/`、根目录若干会话 `.txt`），**不要 `git add -A`**。当前本地分支 `desktop/channels-login-local-planner` 与 main 有分叉，推荐做法：本地提交后用临时 worktree 从 origin/main cherry-pick 再推 main（今天已用此流程推过 3 个 commit，可参考）。

4. **验证 SQL 直连生产**：`ssh -i ~/.ssh/aivoya_prod root@217.15.164.253`，`sudo -u postgres psql aivoya`。改派参照接口 `assignLeadOwner` 已在生产可用（管理员限定）。
