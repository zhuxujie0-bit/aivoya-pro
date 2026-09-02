# Task 4 — 公司资料算子报告

## RED

先新增 synthetic DOM/fake Electron 行为测试并运行：

```text
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-company.test.mjs
```

首次结果为 `ERR_MODULE_NOT_FOUND`（`company-page-parser-v3.mjs` 不存在，0 pass）。

## GREEN

- 公司 focused：9/9
- 公司 + Node2/3 相关 registry/native：39/39
- local-board Node 全量：280/280
- renderer Vitest：15/15
- renderer typecheck：通过
- renderer build：通过
- `git diff --check`：通过

实现内容：

- `company-page-parser-v3.mjs`：固定 `COMPANY_READ_SCRIPT`、唯一可见主公司概览、目标/公司身份校验、八个公司字段加 `observedAt/sourceUrl` 的逐字段证据；可选字段保留 `OBSERVED | NOT_PUBLIC | NOT_LOADED | UNKNOWN`，关注者只接受页面明确声明的数字，规模保留原始范围。
- `operators/company-operators.mjs`：`company.enter@1` 只消费 `task.currentContact.companyUrl` 和 allowed target，`company.read-overview@1` 只读 parser；导航、超时、abort、challenge、身份不一致均返回稳定阻断。
- `operator-registry.mjs`：公司成功输出的字段、evidence path/provenance、网站净化和身份闭包校验；BLOCKED 输出可结构化返回。
- `native-page-driver.mjs`：注册两个固定 company executor，并将 company 字段/evidence 映射到 driver output。
- `company-overview.html` 与 `operators-company.test.mjs`：覆盖正常页、五态缺失、唯一性、身份 mismatch、current-contact target、challenge、官网净化/私网与 unsafe scheme、followers 精确提取、长 excerpt、DOM/native parity、timeout/abort、network spy 0。

所有测试仅使用 JSDOM、fake webContents 和本地 HTML；未调用 fetch、WebBridge、Playwright、sidecar、隐藏 API 或真实 LinkedIn。没有完整 HTML、Cookie、凭据、CDN URL 或写操作。

## 自审与风险

- 未实现 Node5 workflow、UI、Prisma/SQLite 写入、打包或真实 LinkedIn 自动化。
- 官网只保留公开 `http/https` origin/path，拒绝 credentials、localhost、私网、链路本地和保留测试域；不会跟踪或请求官网。
- 真实 LinkedIn 公司概览的 DOM 标记可能随产品版本变化，生产启用前仍需用户明确发起的低目标可见验证；本任务不进行该验证。

## Commit

实现提交：`7bd8f096` — `feat(linkedin-board): add evidence backed company operators`（已提交，未 push；基于 HEAD `8d03f1e9`）。

## Fix Round 1/5

基于 `d5af212f` 先补阻断行为测试，首次结果为公司 focused 9 pass / 4 fail，失败分别覆盖 blocked 字段/限流、scope/allowedTargets、恶意 evidence output、真实 document.location/编码 URL/2.5k followers。

修复内容：

- registry company output 对 10 个闭合 fieldPath 强制一一对应、禁止重复/未知 path，逐项深相等校验 evidence.value、缺失状态、OBSERVED 状态及严格 observedAt/provenance。
- parser 识别字段/概览 `data-state=blocked` 并整体阻断；识别 `Too many requests`、限流文案和固定限流标记；要求真实 `document.location` 规范后等于目标；拒绝 `%2F`、`%5C`、额外路径；安全解析 `2.5k followers` 为 2500。
- 两个 company operator 强制 `plan.scope` 含 `COMPANY_OVERVIEW`，并强制 non-empty allowedTargets 含当前联系人 companyUrl；native driver 将 pageState 目标传入 executor。
- company enter 在导航后执行两次有界固定读取并比较稳定字段快照；导航与读取均支持 timeout/abort，并验证监听器清理。
- 增加恶意 output、限流、blocked field、scope/target、URL、followers、stable snapshot 和 navigation cleanup 测试；network spy 仍断言 0。

本轮 GREEN：公司 focused 14/14；company + profile + contract focused 52/52；local-board Node 全量 285/285；renderer Vitest 15/15；renderer typecheck/build 通过；`git diff --check` 通过。

本轮修复提交：`075ae9e7` — `fix(linkedin-board): harden company operator boundaries`（已提交，未 push；基于 `d5af212f`）。

## Fix Round 2/5

基于 `2f5ee9aa` 先补 native driver `clock` 场景 RED：连续快照内容相同但 `observedAt` 不同时被误判为 `NO_PROGRESS`；内容字段变化仍应阻断。修复后稳定比较仅排除观察元数据 `observedAt`，同时优先使用 driver 传入的 `clock` 生成严格 ISO evidence 时间，内容字段变化仍返回 `NO_PROGRESS` 并清理导航监听器。

本轮 GREEN：公司 focused 14/14；native driver clock 场景通过；此前聚焦/全量 Node、renderer、typecheck/build/diff-check 基线保持通过。

本轮修复提交：`b663acae` — `fix(linkedin-board): compare stable company content`（已提交，未 push；基于 `2f5ee9aa`）。

## Fix Round 3/5

基于 `95ef7cfb` 先补恶意 company output RED：单条 evidence 使用另一合法 ISO `observedAt` 时原 registry 未拒绝。修复后 registry 强制每条 company evidence 的 `observedAt` 与 `result.observedAt` 完全一致；缺失字段、BLOCKED output 与 parser 生成 evidence 语义保持不变。

本轮 GREEN：公司 focused 14/14；company+profile+contract focused 52/52；local-board Node 全量 285/285；renderer Vitest 15/15；renderer typecheck/build 通过；`git diff --check` 通过。

本轮修复提交：`da9b9838` — `fix(linkedin-board): align company evidence timestamps`（已提交，未 push；基于 `95ef7cfb`）。
