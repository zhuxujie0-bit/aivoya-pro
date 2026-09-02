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
