# LinkedIn 系统浏览器登录与本地桥接设计

**日期：** 2026-09-02  
**状态：** 待用户书面复核  
**决策来源：** Project Knowledge `AIVOYA-DECISION-20260902-LINKEDIN-AUTH-SYSTEM-BROWSER-008`  
**取代范围：** 本文件取代原设计中“Electron WebContentsView 是唯一 LinkedIn 登录和执行面”的剩余实施方向；已完成的数据合同、本地存储、五态证据和只读算子安全边界继续保留。

## 1. 目标

用户从 Aivoya Electron 左侧固定尺寸模块发起登录，系统使用 Microsoft Edge 打开一次性本地配对页和 LinkedIn。用户在真实 Edge 中人工完成 Google、Passkey、动态验证码、密码或人机验证。经用户明确安装和授权的 Aivoya Edge 扩展保留该浏览器会话，通过随机 loopback 桥接只向 Electron 返回已登录状态、规范公开页面标识、白名单只读算子结果与证据。

登录成功后，左侧模块自动从“登录助手”恢复为现有“采集工作台”。后续搜索、读人物、公司、经历、联系方式与动态也在同一 Edge 标签中执行，不再要求把外部登录会话复制回 Electron。

## 2. 明确不做

- 不复制、导出、解密或传输 Edge/Chrome 的 Cookie、Token、Passkey、密码、验证码或完整浏览器存储。
- 不修改 User-Agent、Client Hints、浏览器指纹或其他风险信号，不伪装受支持浏览器。
- 不自动点击登录、选择账号、填写密码/验证码、解决 CAPTCHA/checkpoint 或替用户批准授权。
- 不通过临时 selector、任意 JavaScript、坐标脚本、CDP 任意命令或隐藏 LinkedIn API 扩大能力。
- 不自动发消息、加好友、关注、点赞、评论、发帖、投递职位或做任何 LinkedIn 写操作。
- 不将 Edge 真实窗口伪装成 Electron 内嵌视图；macOS 上以外部可见浏览器为事实执行面。

## 3. 系统边界

```text
Aivoya Electron
  ├─ 左侧登录助手 / 采集工作台
  ├─ 任务、事件、记录、证据本地存储
  ├─ 随机 127.0.0.1 桥接服务
  └─ 固定只读算子调度
              ↕ 一次性配对 + 受控命令/结果
Aivoya Edge 扩展（Manifest V3）
  ├─ 后台 Service Worker：配对、序列、重放防护、与 loopback 通信
  └─ LinkedIn Content Script：登录状态观察与固定只读算子
              ↕
Microsoft Edge 中的真实 LinkedIn 标签和用户会话
```

Electron 仍是任务、存储、状态和工作台的主控；Edge 扩展只是当前登录标签的受限执行器。扩展不持有业务数据库，不会在后台无任务时浏览 LinkedIn。

## 4. 配对与传输

### 4.1 稳定扩展身份

- 扩展 manifest 包含固定公钥，使本地开发和安装后的 extension ID 可预期。公钥不是凭据。
- 桥接只允许该 extension origin，拒绝普通网页、其他扩展、localhost 页面和任意 Origin。

### 4.2 一次性配对

1. Electron 启动只绑定 `127.0.0.1` 的随机端口，生成 256-bit 一次性配对码、配对 ID 和五分钟过期时间。
2. Electron 通过 macOS 系统启动接口明确指定 Microsoft Edge，打开 `http://127.0.0.1:<random>/pair#<one-time-code>`。配对码位于 URL fragment，不进入 HTTP 请求、服务器日志或 Referrer。
3. 只在 loopback 配对页注入的扩展 content script 读取 fragment，经 service worker 发送配对请求。
4. 服务器校验 extension origin、配对 ID、一次性码、过期时间和未使用状态，然后返回仅本次 Electron 进程有效的 session token。
5. 配对码用后立即失效；session token 只放在扩展 `chrome.storage.session` 和 Electron 内存，不写入磁盘。Electron 重启后必须重新配对。

### 4.3 受控消息

- 所有请求包含 `protocolVersion`、`sessionId`、单调递增 `sequence`、`taskId`、`epoch`、`messageType` 和受限 payload；服务器拒绝重放、跳号、过期 epoch、未知类型和超大消息。
- 命令只能是版本化白名单算子 ID 与已有严格输入合同，不允许任意 URL、selector、script、坐标或广义浏览器 API。
- 结果继续使用五态证据、规范 URL、有界摘录、内容 hash 和 operator version；Electron 二次校验后才允许落盘。
- Service Worker 使用有界 long-poll 从 loopback 取得命令，执行完成即回传并重新进入等待；不依赖永不休眠的 MV3 背景页。
- 未配对、未登录、标签不是 LinkedIn、用户暂停、身份不一致或验证页出现时，命令立即停止并返回诚实阻断。

## 5. 浏览器扩展权限

Manifest V3 只申请：

- `storage`：仅用 `storage.session` 保存进程配对 token 和序列。
- `tabs`：识别和聚焦用户选定的 LinkedIn 标签。
- `scripting`：仅对白名单 LinkedIn/loopback 页面注入固定打包代码。
- host permissions：`https://www.linkedin.com/*`、已确认需要的 LinkedIn 区域子域，以及 `http://127.0.0.1/*`。不申请 `<all_urls>`。

扩展不读取 `chrome.cookies`，不申请 `cookies`、`webRequest`、`debugger`、`downloads`、`history`、`clipboardRead` 或广义网络权限。

## 6. 登录助手交互

左侧现有模块的外框、宽度、高度、圆角、内外边距和页面占位不变，仅替换内容。

### 6.1 未登录

- 标题：“连接系统浏览器”。
- 主按钮：“在 Edge 登录 LinkedIn”。点击后创建一次性配对并打开 Edge，但不自动点击 LinkedIn/Google 页面。
- 显示扩展安装状态、配对剩余时间和“重新打开 Edge”。
- 如扩展未安装，显示三步本地安装向导，不把开发者模式错误称为已连接。

### 6.2 等待用户登录

- 只显示“等待你在 Edge 完成登录”、当前安全页状态和“聚焦 Edge”按钮。
- 人机验证、Google MFA、Passkey 和密码页不传回文本、截图、DOM 或输入值，只返回枚举状态 `LOGIN_REQUIRED | SECURITY_CHECK | AUTHENTICATED`。

### 6.3 登录成功

- 扩展仅在唯一可见已认证导航、规范 `https://www.linkedin.com/in/<id>/` 本人链接和非验证页同时出现时声明已登录。
- Electron 对规范 URL、账号标识和观察时间再校验，然后左侧恢复采集工作台。
- 首次成功时为“保存该登录邮箱”提供明确复选框；只在用户选中后写入 macOS 钥匙串。

### 6.4 重连与账号变更

- Electron 重启后要求扩展重新配对，但 Edge 中的 LinkedIn 登录会话不变。
- 扩展发现当前本人主页与上次确认不同时，必须暂停任务，左侧显示“检测到不同账号”，由用户确认切换或返回 Edge。
- “忘记此邮箱”删除钥匙串条目；不清除 Edge 的会话。

## 7. 钥匙串邮箱

- macOS 首版使用一个随 Electron 应用打包和签名的最小 Swift Keychain Helper，通过 Security.framework 将邮箱直接写入 service `com.aivoya.linkedincollector.login-email` 的 generic-password 条目。不另做应用层加密或自建密钥。
- Electron 与 Helper 只通过 stdin/stdout 传递邮箱，不将明文邮箱放入进程命令行、环境变量或日志；Helper 输出除读取操作的邮箱本身外只返回状态码。
- 只在用户明确点击“保存邮箱”时写入；读取后只用于左侧登录助手显示脱敏邮箱、复制或在用户明确点击后向白名单 LinkedIn 邮箱框发送“填入邮箱”意图。
- 填入意图不提交表单，不读密码框，不写任何其他输入，不在事件、日志、runtime snapshot 或任务文件中保留明文邮箱。
- 如 Keychain Helper 缺失、签名无效或钥匙串不可用，该功能明确禁用，不降级为明文文件或 Electron 存储。

## 8. 只读算子执行

- Electron 保留现有 TaskV3、planHash、epoch、事件链、record/evidence 原子存储和 runtime projection。
- 新 `BrowserBridgePageDriver` 取代生产中的 `NativePageDriver`，但实现同一 PageDriver 合同：`assertSession`、`snapshot`、`execute`、`abort`、`viewId`、`sessionPartition`。
- 扩展包含从现有固定算子抽取的纯 DOM 读取包；生产命令不承载脚本源码，只承载 operator ID 和结构化输入。
- 每个执行前扩展再校验用户选定的标签、页面类型、规范 URL、taskId、epoch和白名单算子；任一不符即阻断。
- 用户点击“暂停并接管”后，Electron 使旧 epoch 失效并向扩展发送 abort，然后聚焦 Edge。重新执行时从当前联系人的规范主页重跑。
- 扩展每次只允许一个任务、一个命令、一个 LinkedIn 标签活动；不并发访问页面。

## 9. Electron 右侧区域

首选方案不再把 LinkedIn 网页嵌入 Electron。右侧改为“系统浏览器运行区”，但不造假页面或假截图，显示：

- Edge 和扩展是否配对；
- 当前仅限规范 LinkedIn 路径的页面类型和脱敏地址；
- 登录、安全验证、自动读取、暂停或人工接管状态；
- “打开 Edge”、“聚焦当前 LinkedIn”和“重新配对”按钮。

用户可选手工将 Electron 和 Edge 并排；首版不用 Accessibility/AppleScript 强制移动窗口，不额外申请系统辅助功能权限。

## 10. 状态机

```text
UNPAIRED
  → PAIRING
  → WAITING_FOR_LOGIN
  → SECURITY_CHECK
  → AUTHENTICATED
  → READY
  → RUNNING
  → PAUSED | BLOCKED | COMPLETED
```

- 配对超时回到 `UNPAIRED`，不保留 token。
- 扩展断开时运行任务转 `PAUSED/HUMAN`，不自动重连后续跑。
- 检测到验证页转 `SECURITY_CHECK`，Electron 不索取页面内容，只提示用户聚焦 Edge。
- 重启 Electron 不自动执行历史任务；任务保持 `PAUSED/HUMAN`，重新配对和用户明确点击后才恢复。

## 11. 错误与人工接管

- 扩展未安装：左侧显示本地安装指引，不声称已配对。
- Edge 未安装或无法打开：显示检测结果和“重试”，不降级为指纹伪装 Electron。
- 用户关闭目标标签：暂停并要求重新选择标签。
- 扩展版本或协议版本不一致：阻断并提示更新扩展，不宽松降级。
- 账号不一致、未知页面、写操作风险、证据结构无效或存储失败：立即 `BLOCKED`。

## 12. 测试与验收

### 12.1 自动测试

- 配对：只接受固定 extension origin，一次性码用后失效，fragment 不进日志，超时、重放、错 origin、错扩展 ID 拒绝。
- 传输：sequence、taskId、epoch、protocol version、大小限制、断线、abort 和重连语义。
- 扩展权限：静态校验不存在 `cookies/debugger/webRequest/<all_urls>`，不包含凭据、指纹、任意脚本或写操作代码。
- 登录：合成 DOM 只生成状态枚举，不返回密码、MFA、CAPTCHA 文本或 DOM；登录成功须同时具备已认证导航和本人规范主页。
- 邮箱：Keychain Helper 签名/访问组校验，stdin/stdout 边界，不入命令行/环境变量/日志/runtime/task/event，读取和删除可验证，不可用时 fail closed。
- PageDriver parity：现有白名单算子在 synthetic DOM 中的字段、五态证据、阻断、限额和幂等语义与 bridge driver 一致。
- 工作流：用 fake bridge 运行 target=2 完整链路，验证候选先落盘、逐人 commit、暂停接管、恢复、重启不自动、已完成人不重复。
- 测试不打开真实 LinkedIn、Google 或 Edge 会话，不发起真实采集。

### 12.2 手工验收

1. 用户安装本地 Edge 扩展并在 Electron 点击登录。
2. Edge 打开配对页和 LinkedIn，用户人工完 Google/Passkey/验证。
3. 扩展不显示或上传凭据；Electron 仅收到已登录状态、规范本人主页和公开资料。
4. 左侧模块在登录成功后自动恢复采集工作台，外框尺寸和页面占位不变。
5. 用户明确发起一个小量只读任务，Edge 窗口可见，Electron 实时显示当前算子、字段、证据、进度和阻断。
6. 暂停后立即将 Edge 交给用户；恢复从当前联系人规范主页重跑。

## 13. 分阶段交付

### 阶段 A：配对与登录闭环

交付 Edge 扩展骨架、随机 loopback 配对、左侧登录助手、Edge 打开/聚焦、登录状态回传、账号不一致阻断与钥匙串邮箱。此阶段不发起采集。

### 阶段 B：白名单算子 bridge driver

将现有只读算子移至扩展纯 DOM 包，实现 PageDriver 对等合同与 target=2 合成流程；不进行真实 LinkedIn 自动测试。

### 阶段 C：结果、安装与视觉验收

连接现有领英结果列表和人工导入预览，完成 Electron/扩展安装说明、签名包、升级恢复、全量测试和视觉证据。

## 14. 风险与止损

- LinkedIn 官方不允许第三方扩展抓取或自动化站点。使用真实 Edge 不会消除账号限制、条款或隐私风险。
- 任何身份不一致、安全验证、限流、页面结构歧义、扩展断线、协议错版或存储失败都立即暂停或阻断，不使用指纹伪装、Cookie 导入或任意脚本回退。
- 首版开发扩展以本地 unpacked 形式安装，只用于个人验证；组织分发、扩展商店上架和生产启用是独立审批边界。

## 15. 成功标准

本方向只有在以下证据同时存在时才可认为完成：

- Edge 中的 Google/LinkedIn 登录由用户人工完成，Electron 无凭据或 Cookie 拷贝。
- 扩展和 Electron 只能通过一次性配对、固定扩展 ID、随机 loopback origin 与版本协议通信。
- 左侧固定模块在登录助手与采集工作台间真实切换。
- 白名单只读算子、五态证据、暂停接管、恢复和本地结果持久化在 bridge driver 上通过完整测试。
- 任意密码、Cookie、Token、MFA、CAPTCHA、任意脚本或 LinkedIn 写操作路径均被静态和行为测试拒绝。
- 签名 Electron 包、扩展目录、安装/卸载/恢复说明、实际 UI 截图和最终风险记录完整。
