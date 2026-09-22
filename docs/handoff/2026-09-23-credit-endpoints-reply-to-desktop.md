# 回坚鹏：credit 扣费端点核实结果

> 2026-09-23 02:00。针对桌面端 1.0.10 接入扣费时的实测反馈。
> 全部结论附生产实测数据，可自行复核。

## 结论先行

**你的两个技术判断都是对的，我这边更正了文档。** 同时澄清一处误会：
你测的那 4 个路径，`docs/credit-charging-endpoints.md` 里从来没有列过。

---

## 一、关于「专用扣费端点不存在」

你测的四个：

| 端点 | 实测 |
|---|---|
| `POST /api/v1/credits/spend` | 404 |
| `POST /api/v1/quota/spend` | 404 |
| `POST /api/v1/credits/charge` | 404 |
| `POST /api/v1/entitlements/spend` | 404 |

**确实全部 404，你没测错。** 但这四个路径不在我们给的清单里——可以搜那份文档，一个都找不到。

原因是**这套架构里根本没有「通用扣费端点」这个东西**。扣费一律**内嵌在业务动作里**：
搜一次客户扣一次 `lead.search`、发一封邮件扣一次 `lead.outreach`，
而不是「先调业务、再调 `/credits/spend` 记一笔账」。

这是有意的设计，好处是扣费与业务成败天然绑定——业务失败会自动 release，
调用方不需要自己做冲正（详见文档第七节的 reserve → commit/release 三段式）。
代价就是你遇到的这个：**调用方必须走真实业务端点，没法单独「扣钱」**。

## 二、清单里的端点是真的（附实测）

未认证请求，**401 = 端点存在**（在认证层被拒），404 = 不存在：

```
POST /api/v1/search-jobs                              401
POST /api/v1/leads/{id}/verify                        401
POST /api/v1/leads/batch-verify                       401
POST /api/v1/leads/{id}/contacts/refresh              401
POST /api/v1/leads/{id}/buyer-report                  401
POST /api/v1/products/{id}/files/{fid}/parse          401
GET  /api/v1/assets/{id}/download                     401
POST /api/v1/content-assets/generations               401
POST /api/v1/agent-runs/find-customers                401
POST /api/v1/digital-humans/train                     401
GET  /api/v1/composer-assets                          401
```

**但有一条是我们列错的**：`POST /api/v1/content/generate-text` 实测 **404**。
Controller 和模块注册都在代码里，但线上返回的是**空 body 的 404**——
空 body 说明是 nginx 层拦的，不是 NestJS 返回的
（对照 `/api/v1/content-assets/generations` 返回 `{"code":"AUTH_REQUIRED"}`，那才是应用层）。
**该端点目前公网不可达，不要接**，原因在反向代理路由表，我们这边跟进。

## 三、你说的「contacts/refresh 返回 200 但 used 没变」——完全正确

根因在 `apps/web/src/server/search-leads/routes.ts:1161`：

```ts
if (!force && (isFreshTimestamp(latestContactEnrichment, now, 7天) || recentRefresh)) {
  return jsonResponse({ ok: true, ... })   // 200，一分没扣
}
```

`CONTACT_ENRICHMENT_FRESHNESS_WINDOW_MS = 7 天`，`force` 取自请求体
（`routes.ts:1121`：`readJsonBody(request).force === true`）。

**要真实扣费必须发 `POST {"force": true}`。** 这个条件我们原文档漏写了（buyer-report 那条写了、
这条没写），已补。

另外同进程有一把并发锁（`routes.ts:1127-1135`）：两个请求同时到达时后到的会被强制
`force = false`，注释写着「两次同时的显式刷新在现实里是一个用户动作，不要买两次」。
所以并发重试不会重复扣。

## 四、你说的「端点都绑 web lead id，桌面端用不了」——也正确，这是真实的架构缺口

清单里的扣费端点**全部需要 web 侧的 `Lead` 记录**：`/leads/{id}/verify`、
`/leads/{id}/contacts/refresh`、`/leads/{id}/buyer-report` 都要先有 lead id。

而桌面端解锁的是 **MCP 线索**——还没导入 web 库、没有 web lead id。所以：

- 拿不到可用的 `{id}`；
- 即便凑一个 id 调 `contacts/refresh`，也会因为 7 天新鲜期短路返回 200 不扣费
  （你实测到的正是这个）。

**所以「桌面端解锁一次邮箱 → 扣 1 个 `lead.enrich`」用现有端点做不到。你等云端加端点的判断是对的。**

这不是接口是假的，而是现有端点都是为 web 工作流设计的，桌面端这条路径当初没被覆盖。

### 建议方案（待铭哥定）

| 方案 | 做法 | 代价 |
|---|---|---|
| A. 先导入再扣费 | 解锁前先把 MCP 线索写进 web 线索池拿 lead id | 不改云端契约；但会把未确认线索灌进客户库，污染数据 |
| **B. 新增桌面专用扣费端点（倾向）** | 不绑 lead id，入参「动作类型 + 幂等键」，内部走同一套 `reserveCredit` | 契约变更，但语义最干净 |
| C. 桌面端自己计量 | 不接 web 额度体系 | 两套额度对不上，用户看到的余额不一致，不推荐 |

**B 实现上没有新机制**：`reserveCredit` 本身只要
`tenantId + actorId + entitlementKey + amount`，不需要 lead id
（`apps/web/src/server/quota-gate.ts:90`）。缺的只是一个暴露出去的入口——
加一个路由、校验会话、按 `Idempotency-Key` 幂等、调 `reserveCredit` 然后立即 commit。

**如果走 B，请确认这几点，我们照着实现：**

1. 桌面端需要扣哪几个 `entitlementKey`？目前看到的是 `lead.enrich`（解锁邮箱）
   和 `lead.verify`（海关验证），还有别的吗？
2. 幂等键用什么？建议用桌面侧的业务 id（如 MCP 线索 id + 动作类型），
   这样重试天然不会重复扣。
3. 需不需要「先查余额再决定要不要弹额度不足」？如果要，`/api/v1/me` 的
   `entitlements` 已经够用（`limit`/`used`/`reserved` 都是字符串，余额 = limit − used − reserved）。

## 五、你桌面端现有的策略是对的，不用改

- **402/409 → 拦截不执行**：对。注意**两个状态码都要处理**——
  web 运行时回 402、canonical API 回 409，只判一个会漏一半接口。
- **端点 404/网络异常 → fail-open 放行**：对，和服务端 quota-gate 的立场一致
  （`quota-gate.ts:96-103,143-149`：没配 canonical 库、非法 UUID、租户没有该桶，一律放行）。
  宁可漏扣，不能因为计费层把产品卡死。

## 六、我们这边没验证到的

- 端点存在性已实测，但**扣费效果没实测**——我们没有可用凭据，所有请求都停在 401，
  没真正跑通一次扣减并观察 `used` 变化。
- 你用 `ljp@szyqai.com` 跑出来的结果比我们的代码推断更有分量，文档已按你的实测更正。

完整文档：`docs/credit-charging-endpoints.md`（已更新，含第九节专门讲桌面端缺口）。
