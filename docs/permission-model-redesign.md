# 权限体系调研与重构方案

> 2026-09-23。调研来自代码，每条结论标了出处。**这是方案，尚未实施**，其中三处需要铭哥拍板。

## 一、现状：三层模型

```
左侧栏页面  ──PATH_FUNCTIONS──>  功能(WorkspaceFunctionId)  ──FUNCTION_PERMISSIONS──>  权限键(PermissionKey)
   /content                          content                      content.read / content.manage
```

- **功能**（11 个）：`packages/contracts/src/auth/members.ts:16-28`，管理员在「团队与权限」里勾选的东西
- **权限键**（24 个）：`packages/contracts/src/auth/permissions.ts:1-26`，服务端真正校验的东西
- **映射**：`FUNCTION_PERMISSIONS`（同文件 :45-62），管理员勾功能 → 后端翻译成权限键 → 落成每成员自定义角色

设计本身是合理的（功能面向用户、权限键面向实现）。问题出在**映射关系与实际产品已经漂移**。

---

## 二、问题 A：读写权限不统一（铭哥反映的那条）

### A1. 同一资源，读列表要 `content.read`，下载却要 `content.manage`

`apps/api/src/assets/assets.controller.ts`：

| 端点 | 权限 |
|---|---|
| `GET /assets` 列表 | `content.read` |
| `GET /assets/:id` 详情 | `content.read` |
| `GET /assets/:id/versions` | `content.read` |
| **`GET /assets/:id/download`** | **`content.manage`** ← 唯一的例外 |
| `POST/PATCH/DELETE` 写操作 | `content.manage` |

**下载是读动作，却被归进了写权限。** 结果就是铭哥说的现象：能看见资产，却不能拿来用。

### A2. `content-assets` 整个 controller 一刀切要 `content.manage`

`apps/api/src/content-assets/content-assets.controller.ts:32` 是 controller 级
`@requirePermission('content.manage')`，覆盖了下面所有端点，包括两个**纯读**的：

- `GET artifacts/:assetId/content`（读产物内容）
- `GET jobs/:jobId/poster/:locale`（读海报）

也就是说「只读内容资产」这个授权意图**目前根本无法表达**——要么什么都看不了，要么给了 manage 等于给了写。

### A3. 反方向的问题：`composer-assets` 完全绕过了功能权限

`apps/web/src/server/composer-assets-api.ts` 是 web 运行时自己实现的一套资产列举 + 下载
（统一回复里「从素材库选附件」走的就是它）。它：

- **强制登录**（`composer-assets-runtime.ts:15` 会抛 `AuthRequiredError`）；
- **但没有任何 `actorCan` 校验**，只按 `tenantId` 隔离；
- 直接 SQL union 三张表：`content_asset_workflow_artifacts` + `product_files` + `content_assets`，
  再用 objectKey 从对象存储取内容。

**后果：任何已登录成员，无论有没有勾 products / content 功能，都能列出并下载本租户的全部产品文件与内容资产。**

所以同一批资产存在两条路径，一严一松：

| 路径 | 校验 | 实际效果 |
|---|---|---|
| 正门 `GET /api/v1/assets/:id/download` | 要 `content.manage` | 过严，只读成员用不了 |
| 侧门 `GET /api/v1/composer-assets/:id/content` | 无功能校验 | 过松，无权限成员也能下 |

**这两条必须一起修**，只修一边会让问题从「用不了」变成「谁都能用」。

---

## 三、问题 B：功能清单与左侧栏对不上

左侧栏实际入口（`apps/web/src/components/layout/AppLayout.tsx:48-70`）只有 8 个。
对照 11 个可勾选功能：

| 功能 ID | 勾选框标签 | 左侧栏入口 | 路由现状 | 判定 |
|---|---|---|---|---|
| `leads` | 客户库 | ✅ 获客 | `/leads` | 一致 |
| `campaigns` | 客户开发 | ✅ 执行 | `/campaigns` | 一致 |
| `inbox` | 统一回复 | ✅ 执行 | `/inbox` | 一致 |
| `products` | 产品资料库 | ✅ 资产 | `/products` | 一致 |
| `content` | **内容生成** | ✅ 资产「**内容资产**」 | `/content` | **标签不符** |
| `discovery` | 客户发现 | ❌ 无 | **`/search` 已重定向到 `/`** | **僵尸勾选框** |
| `analytics` | 数据分析 | ❌ 无 | `/analytics` 页面仍在 | 有页面无入口 |
| `integrations` | 集成配置 | 设置子页 | — | 子页，非模块 |
| `billing` | 账单与用量 | `/pricing` + 设置「用量」 | — | 一个功能横跨两处 |
| `compliance` | 合规与安全 | 设置子页 | — | 子页，非模块 |
| `team` | 团队管理 | 设置子页 | — | 子页，非模块 |

**铭哥说的「已经被去除依旧存在按钮」= `discovery`**：
`apps/web/src/App.tsx:39` 已经是 `<Route path="search" element={<Navigate to="/" replace />} />`，
页面没了，但 `function-access.ts:25` 的路径映射和设置页的勾选框都还在。

**但 `discovery` 不能直接删**：它映射的 `job.create` 仍被
`apps/api/src/agent-runs/find-customers.controller.ts:52` 使用（找客户 Agent）。
删掉勾选框会让成员失去发起找客户任务的能力。这条要重新定位，不是简单移除。

另外**「增长工作台」没有对应功能**——它是 always-accessible 的（`function-access.ts` 的
`PATH_FUNCTIONS` 里没有 `/`），这个设计是对的，保留。

---

## 四、方案

### 原则

1. **功能 = 左侧栏模块**，一一对应，用户在设置里看到的勾选项＝他在左边看到的入口；
2. **读写分档**：每个模块两级——「查看」与「管理」，管理隐含查看；
3. **同一资源同一档**：下载/读内容一律归「查看」，创建/修改/删除/审批归「管理」；
4. **设置内的子页**（集成、合规、团队）不是模块，单独成组，保持 admin-only。

### 新的功能清单

**业务模块（左侧栏，可分配给成员）**

| 功能 ID | 标签 | 查看档权限 | 管理档权限 |
|---|---|---|---|
| `products` | 产品资料库 | `product.read` | `product.manage` |
| `content` | **内容资产**（改名） | `content.read` + `product.read` | `content.manage` |
| `leads` | 客户库 | `lead.read` | `lead.manage` + `job.create` + `job.read` |
| `campaigns` | 客户开发 | `campaign.read` | `campaign.manage` |
| `inbox` | 统一回复 | `inbox.read` | `inbox.manage` |
| `analytics` | 数据分析 | `usage.read` + `campaign.read` | —（本就只读） |

**管理模块（admin-only，设置内）**：`integrations` / `billing` / `compliance` / `team` 保持不变。

**`discovery` 的处置**：取消独立功能，把 `job.create` / `job.read` 并入 `leads` 的**管理档**
——「找客户」本来就是在客户库里发起的动作，独立成一个没有入口的功能只会制造困惑。

### 要改的地方

**后端（apps/api）**
1. `assets.controller.ts:81` — `download` 从 `content.manage` 降为 `content.read`
2. `content-assets.controller.ts` — 去掉 controller 级 `content.manage`，改为逐端点标注；
   两个纯读端点（`artifacts/:id/content`、`jobs/:jobId/poster/:locale`）降为 `content.read`
3. `packages/contracts/src/auth/members.ts` — 重写 `WORKSPACE_FUNCTION_IDS` 与 `FUNCTION_PERMISSIONS`，
   引入两档结构；`permissionsForFunctions` / `functionsForPermissions` 同步改

**后端（apps/web 运行时）**
4. `composer-assets-api.ts` — **补上功能校验**：列举与下载要求 `product.read` 或 `content.read`
   （按 source 分别判定：PRODUCT_FILE 看 product.read，CONTENT_ASSET / WORKFLOW_ARTIFACT 看 content.read）

**前端**
5. `function-access.ts` — 删掉 `/search` 映射；`/agents` 当前挂在 `campaigns` 上，确认是否保留
6. 设置页功能勾选 UI — 从单列勾选框改成「模块 × 查看/管理」两列
7. `settings.ts` i18n — `content` 标签「内容生成」→「内容资产」；移除 `discovery` 标签
8. `/analytics` — 见下方待定项

### 迁移与兼容

现有成员的权限存在数据库里（每成员一个自定义角色的 rolePermission）。改映射后：

- **不需要数据迁移**：权限键本身不变，变的只是「功能→权限键」的映射和 UI 呈现；
- 但 `functionsForPermissions` 的反解会变，现有成员在 UI 上的回显可能变化。
  需要一个核对脚本：改动前后跑一遍全部成员，对比反解结果，确认没有人**实际权限**被放大或缩小。
  这一步不能省——权限放大是安全问题，缩小是线上故障。

---

## 五、需要铭哥拍板的三件事

### 决策 1：读写分档做到什么粒度？

- **A（推荐）每模块两档「查看 / 管理」**：语义清楚，能表达「给销售看内容资产但不许改」。
  代价是勾选框从 11 个变成约 16 个，UI 要重做成两列。
- **B 保持单档，只修 bug**：改动最小，但「只读授权」这个意图永远表达不了，
  以后还会回来问同样的问题。

### 决策 2：`/analytics`（数据分析）怎么办？

页面还在、功能勾选框还在，但左侧栏没有入口，只能靠命令面板或直接输地址进。

- **A 加回左侧栏**（放「总览」组，跟增长工作台并列）
- **B 并入增长工作台**，删掉独立页面和 `analytics` 功能
- **C 保持现状**（有页面无入口），但在方案里记一笔

### 决策 3：`/agents`（AI Agent 中心）归属

现在挂在 `campaigns` 功能下（`function-access.ts:31`），左侧栏也没有入口，
但设置页有「AI Agent 中心」这个子页（见图右侧二级导航）。需要确认它是独立模块还是 campaigns 的一部分。

---

## 六、我没有验证到的

- **铭哥遇到的具体 403 出现在哪一步没有复现**。按代码读，统一回复里选附件走的是
  `composer-assets`（无功能校验，应该能用）；而「内容资产」页面里的下载按钮走
  `/api/v1/assets/:id/download`（要 `content.manage`，会 403）。
  **两者现象不同，需要铭哥确认是在哪个界面、点哪个按钮时被拒的**，以免修错地方。
- 没有用非管理员账号实际登录验证过任何一条路径。
- 现有成员的实际权限分布没查（需要生产库访问）。
