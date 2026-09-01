# LinkedIn 控制器宿主选择

## 当前阶段

UI 阶段已经完成。下一阶段只实现控制器与 AI / 人工控制权切换；真实搜索、点击客户、资料抽取、结果适配和数据库写入继续等待讨论。

## 已确认事实

1. 当前 Electron 右侧是 `persist:aivoya-linkedin-local-board` 中的真实 `WebContentsView`，并已独立登录 LinkedIn。
2. Kimi WebBridge 官方架构是“本地 bridge 服务 + 浏览器扩展 + Chrome DevTools Protocol”。官方 FAQ 当前列出的支持浏览器只有 Chrome 和 Edge：
   - https://www.kimi.com/en/help/kimi-webbridge/kimi-webbridge-how-it-works
   - https://www.kimi.com/en/help/kimi-webbridge/kimi-webbridge-faq
3. Kimi 官方安装文档要求在 Chrome Web Store 或 Edge Add-ons 安装扩展，未提供 Electron 支持：
   - https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins
4. Electron 官方只支持 Chrome Extension API 的一个子集，不承诺兼容任意商店扩展；只能加载 unpacked extension，且需要每次启动重新加载：
   - https://www.electronjs.org/docs/latest/api/extensions/
5. 本机 Kimi WebBridge `1.11.6` manifest 已只读核实：MV3 `background.service_worker`，权限包含 `debugger`、`tabGroups`、`windows`、`alarms`、`tabs`、`activeTab`、`storage`，并申请 `<all_urls>`。
6. Kimi WebBridge 依赖扩展侧的 CDP / `chrome.debugger`；Electron 43 官方稳定支持列表没有 `chrome.debugger`、`tabGroups`、`windows`、`alarms`，且只明确列出 MV2 `background`，没有承诺 MV3 service worker。因此“把完整 Kimi 扩展装进 Electron”不能作为可靠产品路径。
7. 本机 daemon 的 `list_tabs` 只读预检成功；新 session 返回 0 个标签。这证明 daemon 命令往返可用，但没有证明它能看到或控制 Electron view。

## 关键冲突

```text
现在看到的右侧 LinkedIn = Electron 独立会话
Kimi WebBridge 能控制的页面 = Chrome / Edge 扩展标签页
```

直接把 Kimi client 接到 controller，会导致 AI 操作外部 Edge，而左侧监控仍显示 Electron 内的另一个页面与会话；这会破坏“右侧实时显示 AI 正在操作什么”的产品目标。

## 三个方向

### A. Electron 原生控制器（推荐）

- 保留当前单窗口和现有登录会话。
- 不用 Playwright；直接用 Electron 自己的 `WebContentsView` 做可见导航、有限页面读取和人工接管。
- 控制器仍采用 WebBridge 的优点：单任务单 session、串行命令、严格 schema、epoch、暂停、人工接管、交还后重新检查。
- Kimi WebBridge 继续作为研发/外部 Edge 工具，不成为产品运行时。

代价：运行时不再名义上叫 Kimi WebBridge，但用户看到和 AI 操作的是同一个页面，环境也最固定。

### B. Kimi WebBridge + 外部 Edge

- AI 使用现有 Kimi daemon/Edge extension，复用日常 Edge 登录。
- Electron 只显示监控和结果；真实 LinkedIn 必须在外部 Edge 中打开。

代价：失去当前单窗口；若 Electron 仍保留右侧页面，它将与 AI 实际操作的 Edge 页面不同步，必须删除或改成状态镜像。

### C. 把 Kimi 扩展加载进 Electron（主线 No-Go）

- 获取 unpacked Kimi extension，尝试加载到持久 Electron session。
- 实测 manifest、service worker、`chrome.debugger`、tabs、权限、daemon 握手和签名打包。

结论：完整 drop-in 主线 No-Go。若以后单独研究，只能用全新空白 partition 做隔离兼容性探针，依次验证 MV3 worker、`tabs.query`、`chrome.debugger`、`tabGroups`、`windows` 和 daemon 握手；不得加载真实 Cookie 或登录状态。即使 POC 局部可跑，也不能替代官方支持与长期兼容承诺。

## 无论选择哪一项都保持的控制器合同

- 状态：离线、就绪、AI 控制、暂停、需要人工、人工控制、故障。
- `takeOver` 必须先同步切换控制权并递增 epoch，下一条 AI 命令在发送前失效。
- 人工交还后不恢复旧队列；先重新检查当前页面和会话，再显式恢复。
- 一个任务只有一个 session、一个页面和一个串行命令队列。
- 不暴露任意脚本执行、底层调试、Cookie、密码、浏览器存储或未截断完整页面。
- 本阶段不实现搜索、点击、抽取或入库。

## 需要铭哥确认

是否接受 A：用 Electron 原生能力实现控制器，保留当前单窗口；还是坚持 B：Kimi WebBridge 控制外部 Edge，并接受双窗口？C 已从主线排除，只保留未来独立研究可能。
