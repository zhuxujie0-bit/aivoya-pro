# 大功能块 A 报告：可见采集工作台＋连续任务

## 当前交付

- UI checkpoint：`29f48a55ffc538d34809c1fe3c05eaff9b9cf7bb`
- 完整功能实现提交：`be0c8d80b4fec6693ad8fbea36201f82f27183b3`
- 边界修正提交：`075dc7f8d68744ccac446a95bb415ff926443c63`（native driver 自带事件不重复写入；公司概览字段保留；恢复投影遇存储损坏进入阻断）。
- signed-out 修正：`runtime-store` 识别无 authenticated nav 的公开登录入口并清除残留账号，renderer 仅在浏览器明确“已登录”时显示账号；中文页眉/只读提示收口。
- production bundle 校验：递归检查 `desktop.mjs/server.mjs` 的本地 import closure 均在 `electron-builder.yml`，并断言旧 runner/client 不在 production files；新增 `production-bundle.test.mjs`。
- signed-out 代码与测试提交：`068384e18113903cf3e68163ea9ffc391374598a`、`ce5e1efc02e5a4f0fac96a63ca4d2b7a0a2af02e`。
  - 中文采集表单、目标数量/动态上限/范围选择、中文任务状态、字段与证据、账号投影和四个产品控制意图已可见。
  - 移除伪浏览器 tab/地址栏；native LinkedIn 槽位与 renderer 42px 状态栏及 62px 结果入口对齐，窄窗口不出现负尺寸。
  - localhost 预览无 preload 时所有控制禁用，并说明仅桌面应用可执行采集。

## 连续运行与 projection

- `continuous-collection-workflow.mjs` 成为 Electron controller 的生产运行器：搜索、候选去重持久化、逐人资料/联系方式/动态/公司可选路径、record-first commit、恢复结果和终态事件均经过 task/event/record store。
- `runtime-projection.mjs` 从 task/events/records 派生状态、中文算子标签、控制可用性和 Electron/localhost 执行模式；runtime snapshot 不是恢复事实源。
- `server.mjs` 继续只读 GET/HEAD，并接受 v2 空模板与 v3 runtime projection；IPC 仍只有开始、暂停接管、当前人物重跑、结束四个意图。
- builder 生产文件清单移除 `collection-runner.mjs`、`webbridge-client.mjs`，纳入新的 workflow、task/event、native driver、registry 和 operator 模块。历史测试文件保留，不改写 Git 历史。

## 验证

- renderer：17/17 pass；build、typecheck、node check、`git diff --check` pass。
- local-board 全量：292/292 pass（synthetic/fake，network spy 0）；新增 workflow 3/3、runtime projection 2/2、v3 server 13/13、production bundle 1/1。
- 未启动真实 LinkedIn 批量任务，未做结果正式导入/打包或真实写操作。

## 残余风险

- 当前自动测试没有替代发布前真实 Electron 像素/登录会话检查；该项属于大功能块 D。
- runtime projection 在启动阶段的 browser/account 通过 desktop observer 合并，若桌面进程异常退出，重启后仍不自动运行，需用户显式重跑。

## Fix Round 1

- `9a22c1070cd3481980eb2c4a8dcc98a0d710efbc`：逐联系人 commit 后强制 restore-results + wait-stable；所有导航后补 wait-stable；read operator evidence 写入 `evidence/*.json`（0600）并由 `currentEvidence` 重建；epoch signal 接通并 abort fail-closed；启动时 RUNNING task 原子暂停为 HUMAN；current draft 与上一条已提交 record 分离；experience 仅从匹配 role 提取 canonical companyUrl。
- `b8836ee0968db95231cbaf1a98e147321832f7b2`：新增登录/验证专注视图；LinkedIn native slot 在 y=42 仍占满剩余窗口；WebAuthn Touch ID 配置固定 app keychain group；zero/multiple account 均安全取消（唯一 account 才选择）；Google/Apple/LinkedIn popup 精确 allowlist、同 session、nested depth 上限；登录容器无自动点击、输入或凭据 API。
- UI 仅读取 `currentOperatorLabel`，安全下一步显示中文；结束任务增加二次确认；signed-out 页面与 stale account 防线保持。

Fix Round 1 verification：Node 全量 300/300、renderer 18/18、focused workflow/evidence/recovery/login suites GREEN；typecheck/build、desktop/server node check 与 `git diff --check` GREEN。未操作真实登录/MFA/验证码，未启动真实采集。

## Fix Round 1 follow-up

- `9a22c1070cd3481980eb2c4a8dcc98a0d710efbc`：连续任务在第二位前强制恢复搜索上下文并等待稳定；证据对象及 operator event refs 写入正式 0600 文件并可回读；epoch abort、重启暂停、当前联系人草稿隔离和 current-role companyUrl 已收口。
- `b8836ee0968db95231cbaf1a98e147321832f7b2`：增加登录/验证专注视图、精确 Apple/Google/LinkedIn popup 域名与 nested depth/session 约束、应用级 Touch ID WebAuthn 配置；容器无自动点击/输入/MFA/凭据调用。
- `068384e18113903cf3e68163ea9ffc391374598a`、`ce5e1efc02e5a4f0fac96a63ca4d2b7a0a2af02e`：signed-out stale-account 防线与安全 QA 测试。
- `runtime-store` 进一步移除 `/in/`、`/company/`、`/search/` 的路径自判登录；无 authenticated nav 的公开页面保持“页面已打开”，由页面登录信号决定等待登录。

Round 1 follow-up verification：Node 全量 `300/300`，renderer `18/18`，typecheck/build、desktop/server node check、`git diff --check` 全绿；期间无真实登录或采集动作。剩余官方平台限制：Electron 容器无法强制 Google/Apple/LinkedIn 页面提供 TOTP 或改变“Try another way”行为；用户必须使用页面实际提供的登录/验证方式。
