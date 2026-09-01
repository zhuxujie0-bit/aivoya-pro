# LinkedIn 实时采集看板设计

## 目标

把现有项目建设演示页重做为 AI 只读观察 LinkedIn 时的本地实时监控台。当前顺序是 **先完成 Electron 独立应用 UI 验证 → 再接入 Kimi WebBridge 控制器 → 真实采集与其他功能继续等待讨论和批准**。localhost 看板 + Microsoft Edge 保留为 renderer 预览路径；第一阶段只解决“看见状态、理解页面、留下最小证据、看见可入库字段”，不加入评分、触达、复杂队列、模拟数据或生产采集。

## 页面

localhost 启动器只监听 `127.0.0.1:3377`，读取个人数据目录，并默认用 Microsoft Edge 打开中文 renderer 预览。该预览路径的真实 LinkedIn 页面与登录会话保留在用户日常 Edge 中；Electron UI 验证主路径则使用独立的 `persist:aivoya-linkedin-local-board` 持久 session。Kimi WebBridge 只观察可见页面和 accessibility snapshot，不接管凭据。用户自行登录并处理验证码或检查点；看板和研究留痕不得读取或保存密码、Cookie、验证码和浏览器存储。

Electron 双 `WebContentsView` 窗口和个人签名安装版是当前 UI 验证主路径：本地 renderer 铺满 content size，collector 状态下真实 LinkedIn 只覆盖右侧 native slot；localhost 仍可用于预览 renderer，但不代表双窗最终效果。当前不扩展控制器或真实功能。

左侧显示：当前登录账号、头像、资料声明职位/公司、地区、观察时间；以及当前采集对象、总进度、AI 当前动作、成功/失败/需人工处理数量和可入库字段。登录账号来自同一 Session 的当前用户资料页，不能硬编码或混入被采集联系人。字段状态只有“等待获取、正在获取、已获取、未获取、需要人工处理”。没有真实任务时显示空状态，不生成演示记录。

## 数据合同

看板继续每秒只读个人数据目录 `~/Library/Application Support/Aivoya LinkedIn 采集/看板数据/runtime-snapshot.json`。仓库文件仅是空模板；localhost 启动器在目录或快照缺失时安全初始化，并且绝不覆盖已有个人快照。快照描述浏览器状态、动态登录账号、一个当前任务、当前字段状态和最近结果；应用通过受锁的原子替换更新。第一阶段不启用生产采集器，只提供 Electron 独立持久会话中的可见 UI、localhost 预览、动态账号身份和诚实等待状态。

JSON 使用当前 LinkedIn 服务、legacy Contact/Company 与 canonical 来源/证据模型的最小监控投影：`fullName`、`title`、`companyName`、`linkedinUrl`、`sourceUrl`、`collectedAt`，证据使用 `field`、`value`、`sourceUrl`、`pageTitle`、`collectedAt`、`method`、`excerpt`。这不是 canonical PostgreSQL 某一张联系人表的原样结构；正式接入时由适配层分别写入公司、联系点、来源和证据，或先保存 Raw Discovery Evidence。中文只在展示层映射。提供只读 `/api/records`，可按姓名、公司和状态查询 JSON 中的最近记录。个人简介、所在地、标题摘要和完整工作经历暂不进入第一版。

## 客户资料界面探索地图

地图面向未来目标联系人，不为当前登录者另建重复采集；登录者身份继续复用 `runtime.account`。地图中的每一项必须落入以下一种类型：

- **现场实测**：主控在真实 Edge/WebBridge 会话中实际观察到的可见结构和页面状态，带观察时间；
- **官方资料**：可由 Kimi WebBridge 或 LinkedIn 官方资料直接支持的协议和行为，带来源；
- **待验证**：语言、地区、页面版本、折叠区、动态加载或 selector 稳定性尚未实测的部分；
- **留痕证据**：最小 accessibility snapshot 摘要、来源 URL、页面标题和观察时间，不含完整 HTML 或凭据；
- **禁止动作**：所有写操作、验证绕过和规避平台限制的手段。

Task 7 在主控完成最终现场验证前保持“进行中”。地图不是生产采集授权，也不能把待验证内容写成事实。

## 安全与边界

- 所有自有界面文案使用中文，不显示函数名、字段代码或英文状态码。
- LinkedIn 原页面语言由用户账号和 LinkedIn 决定，不篡改。
- 不自动发消息、加好友、点赞、评论或发帖。
- WebBridge 只允许读取与只读导航；当前地图阶段不启用 click、fill、cdp 写动作或生产采集。
- 不解决或绕过验证码、检查点；遇到后停止并等待人工操作。
- `UNKNOWN` 语义保持“证据不足”，不得转成否定。
- 不推公开 GitHub，不自动合并 Local Forge PR。

## 验收

- `npm run dev:linkedin-board:web` 后只在 `127.0.0.1:3377` 提供个人数据看板，并默认由 Microsoft Edge 打开；`-- --no-open` 可禁用自动打开。
- Edge 使用用户现有浏览器资料与登录会话，启动器不启动 Electron、不复制 Cookie，也不触达 LinkedIn/WebBridge。
- Electron 双视图、Google 登录弹窗、标准编辑快捷键和个人签名安装版用于当前 UI 验证；localhost 预览与 Electron 双窗不是同一最终组合。
- 没有任何合成人物、任务、证据或演示事件。
- 未运行采集器时，页面明确显示“等待采集任务”。
- Node 内置测试覆盖空状态、字段合同、中文可见文案、localhost 初始化/loopback/`--no-open`/失败路径和 Electron 当前 UI 验证布局；当前基线为 85/85。
- 客户资料界面地图明确区分现场实测、官方资料、待验证、留痕证据和禁止动作；只有主控最终验证后 Task 7 才可完成。
- 生产采集和所有 LinkedIn 写操作保持关闭。
