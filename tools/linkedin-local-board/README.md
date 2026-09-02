# LinkedIn 实时采集监控台

一个独立、本地运行的 Electron LinkedIn 采集器。2026-09-02 已确认的新方向是：**用户人工发起一次任务，随后 Electron 原生白名单算子在右侧真实可见 LinkedIn 会话中持续、串行执行；Kimi WebBridge 和 Playwright 均不作为产品运行时。**

- 当前 UI 验证主路径是 Electron 独立应用：同一窗口铺满 Aivoya renderer，并在 collector 状态下把完整 LinkedIn 页面放入右侧原生槽位；
- localhost + Microsoft Edge 仍保留为 renderer 预览路径，用于检查本地状态接口和纯页面效果，不代表 Electron 双窗最终组合；
- 看板每秒读取本地 JSON，不保存密码、Cookie 或验证码；
- 当前不包含自动发消息、加好友、点赞、评论或发帖。

新 Goal 与设计：

- `.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/USER_TRIGGERED_OPERATOR_COLLECTION_GOAL_2026-09-02.md`
- `docs/superpowers/specs/2026-09-02-linkedin-user-triggered-operator-collector-design.md`
- `docs/superpowers/plans/2026-09-02-linkedin-operator-functional-nodes.md`

## Renderer 预览：localhost 网页

在项目根执行：

```bash
scripts/use-node24 npm ci
scripts/use-node24 npm run dev:linkedin-board:web
```

启动器只监听 `127.0.0.1:3377`，默认优先执行 `open -a "Microsoft Edge" http://127.0.0.1:3377`；正式 Edge 未安装或打开失败时，只回退一次 `Microsoft Edge Dev`，两者都失败才报错，不尝试其他浏览器。它与个人 Electron 应用复用同一个数据目录，不会启动 Electron，也不会触达 LinkedIn 或 WebBridge。

只启动服务、不自动打开浏览器：

```bash
scripts/use-node24 npm run dev:linkedin-board:web -- --no-open
```

然后手动打开 `http://127.0.0.1:3377`。

## 能力缺口图：localhost 3388

一条命令启动，看「声称有的能力现在还差多少」：

```bash
scripts/use-node24 npm run dev:atlas --workspace @aivoya/linkedin-collector
```

然后打开 `http://127.0.0.1:3388`。端口与 3377 采集看板分开，两者互不影响。

页面包含六段：缺口总览（三个进度数）、战役映射（攻略 §4）、算子清单、接续关系矩阵（`canFollow` 实算）、能力面（攻略 §3）、fixture 契约层实跑。

关于数字来源，这是这个页面唯一的设计约束：

- 算子契约迁移进度 = 扫描 `packages/agent-contracts/operators/` 目录，与 `operator-registry.mjs` 的算子集合求交
- 待补算子进度 = 解析 `research/linkedin-collection-playbook.md` §6 的实现顺序表，逐条查注册表有没有同名算子
- 差异化优势覆盖 = 解析 `research/linkedin-interface-map.md` §7 的四类优势，映射到攻略 §3 的能力面，再看能力面点名的算子是否全部存在

三个数都不是常量。改文档、加契约目录或改注册表后刷新页面，数字跟着变（页面本身的代码改动仍需重启进程）。

接续关系用三态：可接续 / 不能接续 / 未知。未迁移契约的算子会让 `canFollow` 抛 `OPERATOR_CONTRACT_INCOMPLETE`，界面按「未知」渲染而不是「不能接」——未声明是不知道，不是不能。

fixture 实跑是**契约层**的：只调用算子自己的 `inputSchema`、`outputSchema` 和 `requires` 判定，不打开浏览器、不访问 LinkedIn。PASS 表示「声明的契约接受这份 fixture」，不表示算子在真实站点上能跑通。

整页不触达 LinkedIn、不读登录态、不发起任何外部请求；样式令牌直接取自 `src/renderer/index.css` 的 `:root`。

## UI 验证主路径：Electron 桌面窗口

需要验证同一窗口中的 Aivoya UI 与可人工操作 LinkedIn 页面时执行：

```bash
scripts/use-node24 npm run dev:linkedin-board
```

安装为个人长期使用的 macOS 应用：

```bash
scripts/use-node24 npm run install:linkedin-board:mac
```

安装脚本使用固定 bundle ID 和本机 Apple Development 身份，自动准备个人开发 Profile，安装到 `~/Applications/Aivoya LinkedIn 采集.app`。个人开发 Profile 有效期由 Apple 控制；重新执行安装命令会自动续签。应用代码升级不会删除登录会话或采集数据。

桌面窗口使用项目已经锁定的 Electron 43，不新增第三方内嵌插件。LinkedIn 登录状态保存在独立的本机会话中。
需要删除本机登录状态时，使用应用菜单“会话 → 清除 LinkedIn 登录会话”；操作前会再次确认，且不会删除采集记录。
应用菜单“编辑”保留 macOS 标准复制、粘贴、剪切、全选和撤销动作；可从系统“密码”应用复制后粘贴到登录框，但 Electron 不直接读取钥匙串。

## 浏览器扩展面板（当前载体）

2026-09-02 载体改为浏览器扩展：面板跑在用户日常浏览器里，不再启动专属浏览器数据目录。
原因是专属目录对 LinkedIn 是全新设备，会触发安全验证；**设备信任优先于安装便利**。

内容脚本在 LinkedIn 页面左侧注入 Aivoya 面板，页面整体右移，形成「左面板 + 右真实页面」。

### 构建与安装

```bash
scripts/use-node24 npm run build:panel --workspace @aivoya/linkedin-collector
```

产物是 `edge-extension/panel.bundle.js`（单文件 IIFE，React 内联；MV3 内容脚本不支持 ES module）。
在 Edge/Chrome 的扩展页开启开发者模式，「加载解压缩的扩展」选择 `tools/linkedin-local-board/edge-extension/`。
装完后已经打开的 LinkedIn 标签页不会自动拿到新脚本，需要刷新一次，或由 service worker 主动注入。

### 实现要点

| 关注点 | 做法 |
|---|---|
| 样式隔离 | Shadow DOM。`:host` 上 `all: initial` 切断 LinkedIn 的继承属性；设计令牌与桌面客户端同一套值 |
| 页面右移 | `documentElement` 的 `margin-left`。页面 sticky 顶栏跟随；贴右的 fixed 浮层位置不变 |
| 界面复用 | `src/panel/` 下的 IconRail / CollectorPanel / LoginAssistantPanel 由客户端与扩展共用，载体差异只走 props |
| SPA 重挂载 | patch `pushState`/`replaceState` + `popstate`/`hashchange`；另有 3 秒兜底复查接住页内登录 |
| 宿主存活 | MutationObserver 观察到宿主被页面移除就接回去 |
| 重复注入 | 按宿主 id 幂等复用，MV3 更新后再次注入不会叠出第二个面板 |
| 收起 | 面板可收为 76px 图标栏，页面右移同步收缩 |

宽度取 76px 图标栏 + 400px 面板 = 476px，与桌面客户端一致。

### 边界

面板只渲染界面和读取观察结果。不点击宿主页面、不提交表单、不读取 Cookie、密码或浏览器存储；
登录、验证码和安全验证全部由用户本人在页面上完成。`test/edge-extension-contract.test.mjs`
对 `src/panel/` 源码断言了这些约束。

登录态三分，`UNKNOWN` 不并入「未登录」：

| 观察结果 | 面板表现 |
|---|---|
| `AUTHENTICATED` | 采集工作台 |
| `LOGIN_REQUIRED` | 「等待登录 LinkedIn」，只给指引不给代操作按钮 |
| `SECURITY_CHECK` | 「请先完成安全验证」，无任何自动处理入口 |
| `UNKNOWN` | 「登录状态待确认」，明示这不代表未登录 |

采集控制器尚未接入，任务计数、字段与结果一律留空，不显示任何合成数字。

### 头像

两个载体走不同路径，都不涉及凭据：

| 载体 | 路径 | 原因 |
|---|---|---|
| 桌面客户端 | 本地进程下载字节 → `0600` 文件 → `/api/account/avatar` | Electron renderer 没有 linkedin.com 页面上下文，只能自己取 |
| 浏览器扩展 | 直接复用页面 `<img>` 已加载的 licdn 地址 | 面板就在页面内，图已在浏览器缓存，零额外请求 |

扩展侧的地址来源是页面 DOM，经 `https` + `*.licdn.com/cn` 白名单校验后才使用，其余一律丢弃。
`loading` 固定为 `eager`：Chromium 对扩展注入的 lazy 图会错误套用页面 CSP。
加载失败（会话过期导致 CDN 403 等）时退回占位图标，不留破图。

### 布局验证

```bash
scripts/use-node24 npm run build:panel --workspace @aivoya/linkedin-collector
python3 -m http.server 3399 --bind 127.0.0.1   # 在 tools/linkedin-local-board 下执行
```

打开 `http://127.0.0.1:3399/test/fixtures/panel-preview.html?state=authenticated`，
`state` 可取 `authenticated` / `reading` / `login` / `unknown` / `security`。

该页面是**本地合成**的 LinkedIn 骨架，只复现会影响布局判断的结构特征（sticky 顶栏、三栏内容区、
贴右 fixed 浮层），账号字段是合成值。**它不是真实 LinkedIn 抓取结果**，只用于检查面板布局与页面右移。
真实页面上的表现仍需在日常浏览器里实机验证。

## JSON 存储与接口

仓库中的 `data/runtime-snapshot.json` 只是空模板，不含模拟人物、真实账号或演示结果。运行状态与采集记录保存在个人目录：

```text
~/Library/Application Support/Aivoya LinkedIn 采集/看板数据/
```

登录成功后，应用通过同一个 LinkedIn Session 动态读取当前用户自己的资料页，并保存最小账号投影：

- `publicId`、`fullName`、`profileUrl`；
- `headline`、资料声明的 `title` 与 `companyName`；
- `location`、`sourceUrl`、`observedAt`；
- 本地头像字节是否可用及媒体类型。

头像下载成本机 `0600` 文件，JSON 不保存 LinkedIn CDN 地址。切换账号后会原子替换账号资料；清除会话时清空账号与头像，但保留采集结果。

底层使用当前 LinkedIn 服务与数据库证据模型的最小监控投影：

- `fullName`：联系人姓名，对应现有联系人接口；
- `title`：当前职位，对应现有联系人接口；
- `companyName`：所属公司，用于映射公司名称；
- `linkedinUrl`：LinkedIn 主页，对应现有联系人接口；
- `sourceUrl`、`collectedAt`：对应来源与证据时间；
- `evidence`：沿用字段、值、来源页面、采集时间、方法和摘要的证据形状。

这些字段是 MVP 监控 DTO，不声称等同于 canonical PostgreSQL 的单张联系人表；未来接入正式库时由适配层分别写入联系人、公司、来源和证据模型。

读取全部运行状态：

```text
GET /api/state
```

查询已采集记录：

```text
GET /api/records?name=张
GET /api/records?company=示例公司
GET /api/records?status=需要人工处理
```

测试或未来采集器应先写同目录临时文件，再通过重命名原子替换运行时 `runtime-snapshot.json`。页面只负责读取，不向 JSON 写入任何凭据。

浏览器状态、登录账号和采集缓存统一通过带跨进程锁的原子更新入口写入，避免多个写者各自读取旧快照后互相覆盖。`collectionCache` 最多保留 50 条最小采集记录，用于按 LinkedIn 主页和观察时间判断新鲜度；它不保存完整 HTML、浏览器存储或头像 CDN URL。

## 历史底座：Kimi WebBridge 只读采集器

本目录仍包含一个未接入 UI、未启用生产任务的 Kimi WebBridge 只读底座。它是历史测试资产，不再是产品下一阶段控制器；Electron 原生算子链通过测试后将替换该底座：

- daemon 地址固定为 `http://127.0.0.1:10086`；默认关闭，调用方必须同时对 runner 和 client 明确传入 live flag 才可能触达 daemon；
- 输入只接受已知的 LinkedIn `/in/.../` 主页列表；一项任务固定一个 session、一个标签页、一个并发；
- client 只暴露 `navigate`、`find_tab` 和 `snapshot` 对应能力，不暴露 `click`、`fill`、`cdp`、消息发送、加好友、关注、点赞、评论或发帖；本轮也不使用 `evaluate` 或 `screenshot`；
- 页面理解器通过依赖注入提供，不绑定任何模型、付费 provider、API Key 或商业账户；它只接收截断后的 accessibility snapshot、页面标题和目标主页 URL；
- 固定规则把解释结果收敛为 `fullName`、`headline`、资料声明 `title`、资料声明 `companyName`、`location`、`profileUrl`、`observedAt` 和逐字段 evidence；缺少可见证据时保存 `null` 并标记 `UNKNOWN`，不会猜测；
- 任务预算、缓存新鲜度和 snapshot 长度都有保守上限；遇登录、checkpoint、CAPTCHA 或限流立即返回 `NEEDS_USER` / `BLOCKED`，不自动重试或绕过。

当前没有内置页面理解模型，也没有启用 live 的 CLI/桌面入口。现有测试全部使用 fake client 与 fake interpreter，不会操作 LinkedIn 账号。不得为推进新架构而把该底座直接接入当前 Electron 会话。

## 测试

```bash
scripts/use-node24 npm test --workspace @aivoya/linkedin-collector
scripts/use-node24 npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
scripts/use-node24 node --check tools/linkedin-local-board/localhost.mjs
scripts/use-node24 node --check tools/linkedin-local-board/server.mjs
scripts/use-node24 node --check tools/linkedin-local-board/public/app.js
scripts/use-node24 node --check tools/linkedin-local-board/desktop.mjs
```
