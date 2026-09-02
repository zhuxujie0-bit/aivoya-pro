# Task 3 — 联系方式与动态算子报告

## RED

先新增 synthetic DOM/fake Electron 行为测试并运行：

```text
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-contact-activity.test.mjs
```

首次结果为 0 pass / 1 fail（模块不存在，`ERR_MODULE_NOT_FOUND`）；实现后补充 native snapshot 挑战/未加载/多入口语义、挑战页禁止点击、重复联系方式不静默覆盖，补充行为门初次为 10 pass / 3 fail，随后修正为 GREEN。覆盖正常联系方式、动态、唯一入口、身份/挑战阻断、五态缺失、0/3/5/越限、摘录上限、DOM/native 深度一致、abort/超时和网络 spy。

## GREEN

- `operators-contact-activity.test.mjs`: 13/13
- contact/activity + v3 contract: 25/25
- native driver + registry: 30/30
- local-board Node 全量: 261/261
- renderer Vitest: 15/15
- renderer typecheck: 通过
- `git diff --check`: 通过

所有测试使用 JSDOM、fake `webContents` 和本地固定 HTML；network spy 断言 0 调用。native 测试通过 `executeJavaScript` 在 JSDOM 真实执行固定 reader/open script，没有模拟返回值替代脚本执行。

## 实现文件

- `tools/linkedin-local-board/operators/contact-activity-operators.mjs`
- `tools/linkedin-local-board/profile-page-parser-v3.mjs`
- `tools/linkedin-local-board/operators/page-operators.mjs`
- `tools/linkedin-local-board/native-page-driver.mjs`
- `tools/linkedin-local-board/operator-registry.mjs`
- `tools/linkedin-local-board/test/operators-contact-activity.test.mjs`
- `tools/linkedin-local-board/test/fixtures/dom/profile-contact-info.html`
- `tools/linkedin-local-board/test/fixtures/dom/profile-activity.html`

联系方式仅读取明确可见、唯一的 contact-info dialog，并按 email/phone/website 分型；动态仅读取可见、非推广条目并严格受 0–5 限额约束。DOM/native parser 共用字段与 evidence 合同，阻断/缺失不压成空字符串。registry 对 contact/activity 的 entry provenance、状态 evidence、页面身份和不受支持键做精确校验；native driver 接入四个固定 executor 与 CONTACT_INFO/ACTIVITY 页面类型。

## 自审与风险

- 未实现公司、workflow、UI、打包或真实 LinkedIn 自动化。
- 未调用 WebBridge、Playwright、sidecar、fetch、loadURL 或隐藏 API；测试未访问真实 LinkedIn。
- 未保存完整 HTML、Cookie、Token 或 CDN URL；实现不包含写操作。
- 风险：真实 LinkedIn UI 的入口标记可能随产品界面变化，发布前仍需在用户明确发起的可见低目标验证中确认 DOM 标记；此任务不进行该验证。

## Commit

`792e5a26` — `fix(linkedin-board): harden contact activity boundaries`（已提交，未 push；基于 `ed8806e7` 补齐 native snapshot/挑战页边界与回归测试）。
