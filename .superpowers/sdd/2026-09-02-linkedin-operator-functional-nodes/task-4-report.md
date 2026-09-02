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
