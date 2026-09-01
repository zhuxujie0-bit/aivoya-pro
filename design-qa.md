# LinkedIn AI 采集界面视觉验收

## 对照目标

- 主采集页来源：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/reference-collector-shell.png`
- 下级结果页来源：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/reference-results-page.png`
- 主采集页实现：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/renderer-collector-1280.png`
- 下级结果页实现：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/renderer-results-1280.png`
- 两状态同屏对照：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/comparison-final-two-states.png`
- Electron 本地壳真实捕获：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/electron-board.png`
- Electron LinkedIn view 真实捕获：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/electron-linkedin.png`
- Electron collector 实际槽位合成：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/electron-composited-collector.png`
- Electron results 实际捕获：`.project-knowledge/framework/source/handoffs/linkedin-local-client-2026-09-01/ui-qa-2026-09-01/electron-results.png`

## 归一化

- 两张来源图均为 `1384×904` PNG；去掉四周画布及 32px macOS 标题栏后，比较区域为 `1280×768`。
- 两张 renderer 实现图由 Kimi WebBridge 在本地 `127.0.0.1:3377` 页面使用 `1280×768`、`deviceScaleFactor=1` 捕获。
- 同屏对照为 `2564×1540`：每行左侧来源、右侧实现，中间与行间各留 4px 分隔。
- 状态：主采集页使用真实本地 runtime，账号为当前登录者、任务与结果为空；结果页使用同一 runtime 的诚实空结果状态。
- Electron 以只读 remote-debugging 启动后，CDP 分别从两个真实 `WebContentsView` 捕获像素：board 为 `1400×868`，LinkedIn 为 `924×682`。
- `Page.getLayoutMetrics` 返回 LinkedIn `clientWidth=924`、`clientHeight=682`；它与实际 content size 及固定槽位精确满足 `x=476`、`y=124`、`width=1400-476`、`height=868-124-62`。
- collector 证据只把真实 LinkedIn 截图贴回 board 的实际 native bounds，不缩放、不重绘；results 通过真实 board target 切换 `#results` 后直接捕获，并在捕获后恢复 `#collector`。

## 已验证交互

- 侧栏“领英”默认进入 `#collector`。
- 点击“采集结果”进入 `#results`。
- 真实 `history.back()` 回到 `#collector`，`history.forward()` 再进入 `#results`。
- 结果页“开始搜索”和“汇入线索池”保持禁用，没有调用控制器、sidecar 或写接口。
- Electron 独立应用已启动；`/api/state` 在启动后返回 `已登录`、当前 URL 为 LinkedIn feed，并重新同步当前账号和观察时间。
- Node 行为测试执行同一 native layout controller，覆盖 initial collector、results 隐藏、返回恢复同一 view、finish-load 和 resize。
- Electron remote target 同时存在本地 board 与已登录 LinkedIn feed；两者的真实 capture 尺寸与 native layout controller 计算结果一致。

## 五项视觉表面

### 字体与层级

- 标题、正文、状态、数字采用与 Lead Collector 相同的 Sora / Noto Sans SC / IBM Plex Mono 回退顺序。
- 主采集页标题改为“AI 实时采集”；结果页保留“领英获客”。自有工程状态与示例已经中文化。
- 当前登录者资料中的英文职位、公司和地区属于真实来源内容，未擅自翻译。

### 间距与布局节奏

- 复用 `76px` 导航轨、`400px` 任务面板、右侧浏览器工作区、`82px` 浏览器 chrome、`42px` 状态栏与 `62px` 结果条。
- 结果页沿用原页面的 24px 内容边距、14px 卡片间距及结果表布局。
- 主采集页内容比来源搜索面板更密集，是由任务、账号、字段和结果职责不同造成的有意差异；保持可滚动而不压缩原生浏览器槽位。

### 颜色与令牌

- pine / sand / amber、边框、圆角、阴影、焦点环与 Lead Collector 设计令牌一致。
- 没有继续使用旧 localhost 的 LinkedIn 蓝主题。

### 图像与图标

- UI 图标全部使用与现有桌面应用一致的 Lucide 线性图标。
- 当前登录账号头像只通过同源 `/api/account/avatar?v=<observedAt>` 显示；不保存或暴露 LinkedIn CDN URL。
- 无头像或观察时间缺失时使用统一 fallback 图标。

### 文案与内容

- 计数单位已经从企业“家”改为联系人“位”。
- 下级结果页不再提及旧本地 sidecar，明确为未来 AI 控制器接入后的输出页。
- 没有模拟人物、模拟任务、模拟证据或虚假“已连接”。

## 比较历史

### 第一次对照

- P1：联系人计数仍使用企业单位。
- P1：结果空态仍指向旧“本地领英助手”。
- P2：导航轨缺少现有 Aivoya 渠道入口。
- P2：浏览器 chrome 出现无功能“公开页面”标签。

修复：commit `f203a565` 改为联系人单位、AI 控制器文案、完整禁用导航轨和单一真实 LinkedIn 标签。

### 第二次对照

- P1/P2：当前账号没有展示 runtime 已提供的真实头像和观察时间，追溯信息不完整。

修复：commit `c7bc3359` 增加同源头像、中文观察时间和回退；commit `d68b2daf` 要求头像必须同时具备 `avatarAvailable` 与 `observedAt`。

### 第三次对照

- renderer 的 collector/results 两个状态未发现剩余 P0/P1/P2 视觉问题。
- P3：主采集页信息密度高于来源搜索页；这是职责差异，可在铭哥看到真实 Electron 后继续微调。

## Electron 原生叠加确认

- macOS 系统窗口截图仍返回黑屏，但该限制已由 Electron 自身的只读页面截图绕开。
- board 与 LinkedIn 均来自同一正在运行的 Electron 进程、同一时刻的两个真实 page target；尺寸与 layout controller 的实际 bounds 精确一致。
- 合成 collector 证据显示左侧 Aivoya 任务面板、顶部 browser chrome、右侧已登录 LinkedIn 以及底部结果条没有重叠、裁切或间隙。
- results 证据显示 LinkedIn view 收起后，下级结果页铺满 renderer；可执行事件测试证明返回 collector 时恢复的是同一个 LinkedIn view/session。
- 未发现剩余 P0/P1/P2；P3 信息密度可由铭哥看到实际窗口后继续微调，但不阻断本轮 UI 验收。

final result: passed
