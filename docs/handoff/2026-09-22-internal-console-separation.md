# 内部运营后台与客户应用的分离 · 2026-09-22

起因：铭哥接手内部后台后发现，用运营主账号从正常登录入口进去，**直接落在了运营控制台**
而不是客户工作台；随后又指出两个登录页的地址只差一段路径
（`/system/#/login` 与 `/system/#/admin/login`），"这里搞错了"。

他的判断是对的，而且比"命名不好"更严重。本文记录查证结论、已实施的改动，以及**还需要他操作
的那部分**。

---

## 一、先澄清一件事：不是瘦身导致的

登录后按权限分流那行是 **winstonsu 于 2026-09-08 提交的**（`5b4379b8`），注释原文：
「内部运营账号（system.admin）直达运营后台，绕过客户仪表盘」。仓库瘦身在 9-19，晚了 11 天。
这是一个有意的设计决定，不是被改坏的东西。

```ts
// apps/web/src/pages/Login.tsx（当时）
const destination = current.permissions?.includes('system.admin') ? '/admin/billing' : '/'
```

铭哥听完后接受了"专门账户进专门界面"的思路，于是本次**没有**去掉这行分流，而是去解决它背后
真正的问题：两个安全级别完全不同的应用，此前共用一个域名、一套会话、一个前端 bundle。

---

## 二、这个账号的真实身份

```
admin@szyqai.com
├─ system.admin              → 跨租户运营后台（14 家公司、全部支付记录）
└─ tenant_admin @ Aivoya Demo → 客户工作台，操作的是 Aivoya Demo 租户的数据
```

不是"运营账号"，而是**同时挂着运营权限与某个租户管理员身份**的账号。
`sessionFromMe` 里 `system.admin` 会直接派生出 `allFunctionIds()`，所以它在客户界面完全可用。

---

## 三、业内标准与我们的差距

[OWASP 开发指南](https://owasp.gitbooks.io/owasp-devguide-v3/content/04-OperationalSecurity/Administrative-Interfaces.html)
对管理界面的要求：管理端与用户端**写成两个独立应用**；高价值系统要**分到不同主机**，
不经 VPN 或可信网络不可达；危险操作要二次认证。
[OWASP 会话管理备忘单](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
更直接：**不建议把不同安全级别的 Web 应用混在同一域名下**——一边出漏洞，攻击者就能借 Cookie
的 Domain 作用域给另一边写会话。

查证出的三个差距（都是代码事实，不是推测）：

1. **共用域名、会话与 bundle**，正是上面那条建议针对的耦合。
2. **认证强度倒挂**。服务端的人机验证策略就是 `!remember`（`login-challenge-policy.ts`），
   而内部登录页硬编码 `remember: true`——恰恰**跳过**了客户登录必须完成的人机验证。
   遇到 challenge 时它也不验证，只显示一句「前往网页登录验证」把人挡在门外。
3. **权限校验在前端**。先 `/auth/login` 建立会话、再查 `/me`、发现不是内部账号才调 logout。
   中间存在一个浏览器持有有效会话的真实窗口，而且**任何有效凭据**都能在这个入口上建立它。

补充一条背景，它决定了上面这些为什么要紧：运营后台跨租户取数走的是 **BYPASSRLS 角色**
（`apps/api/src/admin/billing-admin.service.ts` 的注释写明，跨租户列表在正常 RLS 下读不到）。
也就是说**整套租户隔离在那个模块里并不生效**，全部防护都压在 `@requirePermission('system.admin')`
这一道应用层检查上——偏偏守着它的那扇门是全系统最弱的。

---

## 四、已实施（代码侧一步到位）

### 4.1 拆成两个独立应用（提交 `5c70872f`）

- `src/InternalApp.tsx` + `internal.html` + `internal-main.tsx` 作为内部后台的独立根，
  路由由 `/admin/*` 变为该应用内的根路径；`App.tsx` 移除全部 admin 路由与相关 import。
- `vite.internal.config.ts` 独立构建到 `dist-internal/`。不做多入口，是因为客户应用用
  `vite-plugin-singlefile`（面向单入口，为的是消除子路径静态资源 404 白屏）——两边各自构建，
  既保住那个既有决定，也让依赖、体积、发布节奏彻底解耦。
- i18n：`catalogs/admin.ts` 移入 `catalogs/internal/`（自动 glob 不匹配子目录），改由用到它的
  组件各自副作用导入 `catalogs/internal/register.ts`。放组件旁而非入口，是因为直接渲染内部
  组件的测试不经过入口，文案会静默回退成 key，报出来的错离根因很远。

**实测收益**（grep 构建产物）：「运营控制台」「跨租户管理套餐」「内部登录」
「仅限 Aivoya 内部团队」等内部字符串在客户产物中**全部归零**，只存在于 `dist-internal`；
`billing-intents` 等内部 API 路径同样归零。

刻意**不留任何重定向**：留着等于继续向全体客户广播内部入口地址，而旧书签内部同事换一次即可。

### 4.2 独立登录端点与独立会话（提交 `aa821462`）

- 新增 `POST /api/v1/auth/internal/login`：
  - **强制 `remember=false`**——既不签发 30 天长会话，也让既有的人机验证策略自动生效。
  - **在写 Cookie 之前解析权限**，不是 `system.admin` 就在同一次请求里撤销刚建立的会话并返回
    401，调用方自始至终没拿到过可用令牌。
  - 失败一律用与密码错误相同的错误码，避免这个端点变成「账号是否存在且密码是否正确」的探测器。
- 新增内部专用 Cookie `__Secure-aivoya_internal_session`，**浏览器会话级**，不提供记住 30 天。
  `extractSessionToken` 优先取内部会话（其权限是客户会话的超集，避免同一浏览器两边都登录时
  内部同事被自己的客户会话挡出 403）；登出同时清理两个 Cookie。
- 内部登录页改用新端点，并接上与客户登录同一套 ClawCaptcha 流程，**当场完成验证**。

测试：4 条服务端契约用例（内部 Cookie 形状、强制 `remember=false`、非内部账号撤销会话且不写
Cookie、会话解析失败同样拒绝），逐条做过红绿对照——还原旧行为四条全红。AdminLogin 那条
「显示前往网页登录验证按钮」的旧用例断言的正是缺陷行为，已替换。

### 4.3 部署配置（本提交）

- `website/deploy/aivoya.nginx.conf` 增加 `/internal/` location，指向 `dist-internal`，
  并加上 `X-Robots-Tag: noindex`、`Referrer-Policy: same-origin`、`X-Frame-Options: DENY`。
- `deploy-prebuilt.sh` / `deploy-production.sh` 增加内部产物存在性校验——缺了它不会让客户端
  报错，只会让 `/internal/` 静默 404，发布方要到有人去登后台时才发现。两个部署契约测试的
  fixture 同步更新，`npm run test:deploy` 全绿。

---

## 五、还需要铭哥操作的部分（我没有这些权限）

按 AGENTS.md，`VPS_HOST` / `VPS_USER` / `VPS_SSH_KEY` 不得出现在本地，所以以下四步要你来：

1. **DNS**：增加 `admin.szyqai.com` 记录。
2. **证书**：为该子域签发 TLS 证书。
3. **nginx**：把 `/internal/` 那段整体移进一个 `server_name admin.szyqai.com` 的 server 块，
   `alias` 改 `root`、路径去掉 `/internal/` 前缀；并在该 server 块加 **IP 白名单或只允许 VPN
   网段**——这是子域分离最主要的收益，同域同路径下做不到。
4. **Cookie 前缀**：`apps/api/src/auth/session-cookie.ts` 里内部会话由 `__Secure-` 换回
   `__Host-`（该前缀要求 `Path=/` 且无 `Domain`，独立子域下正好满足，并顺带挡住子域注入）。

前三步不需要改任何前端或 API 代码；第 4 步只改一个常量。nginx 配置里已经把这四步写成注释，
照着做即可。

**在你做这些之前，当前形态已经可以上线**：内部后台走 `/internal/`，客户应用走 `/system/`，
两者是独立产物、独立会话，认证强度倒挂已经纠正。子域只是把隔离从"应用级"推进到"网络级"。

---

## 六、本次没有做的，以及为什么

**Impersonation（受审计的模拟登录）**。铭哥问过"内部账号既要看看板又要测试怎么办"，
业内标准答案不是分账号，而是在后台里选中某个租户、以受审计的临时降权会话进入，
界面挂明显横幅，全程写独立审计流（Stripe / Zendesk / Intercom / Salesforce 都是这个模式；
实现要件见 [这篇指南](https://yaro-labs.com/blog/user-impersonation-tool-saas)，
审计侧要求见 [这篇](https://yaro-labs.com/blog/audit-logs-for-saas)）。

它是新功能，与当前"稳定性第一、不加新功能"的阶段冲突，本次不做。在它就绪之前，
产品测试建议用一个**专用测试租户**的账号，而不是用运营主账号直接进客户界面——
因为后者写的是 Aivoya Demo 的数据，而 Aivoya Demo 同时是运营台里那 14 家之一。

**客户应用的路径**仍是 `/system/`。铭哥觉得"搞错了"的那个观感来自这里，但改它要动
部署形态与既有书签，收益主要是语义清晰；建议与第五节的子域切换一起做（那时客户应用可以
顺势迁到 `app.szyqai.com`），而不是单独动一次。

---

## 七、验证汇总

| 范围 | 结果 |
|---|---|
| `npm run check` 的 lint / build / typecheck | 0 错误 |
| `apps/api` | 215 通过 + 1 既有失败（`brand-profiles`，与本次无关） |
| `apps/web` | 176 失败 / 2461，与既有基线一致 |
| `apps/worker` / `packages/database` / `packages/contracts` | 634 / 255 / 821 全绿 |
| `npm run test:deploy` | 全绿 |
| 构建产物 | 客户 `dist/index.html` 与内部 `dist-internal/internal.html` 各自产出；内部字符串在客户产物中归零 |

云端 `origin` 未改动。
