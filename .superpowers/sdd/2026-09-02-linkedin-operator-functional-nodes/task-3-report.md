# Task 3 — 联系方式与动态算子报告

## RED

先新增 synthetic DOM/fake Electron 行为测试并运行：

```text
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-contact-activity.test.mjs
```

首次结果为 0 pass / 1 fail（模块不存在，`ERR_MODULE_NOT_FOUND`）；Fix Round1 在既有 GREEN 上先补 6 类行为门，初次为 14 pass / 6 fail，随后修正为 GREEN。Fix Round2 在基线 `9bbe4b13` 上先补 self-excluded/空列表状态和伪造 contact output RED，随后修正为 GREEN。Fix Round3 在基线 `f5ac180e` 上先补 role-dialog ancestor/self 与完整私网 hostname RED，随后修正为 GREEN。覆盖隐藏祖先、自身 excluded、foreign view 身份、typed contact 格式/净化、row 多值歧义、0/3/5/越限与不可变 plan limit、精确 evidence path、页面可见顺序、abort/超时和 network spy。

## GREEN

- `operators-contact-activity.test.mjs`: 23/23
- contact/activity + v3 contract: 35/35
- native driver + registry: 30/30
- local-board Node 全量: 271/271
- renderer Vitest: 15/15
- renderer typecheck: 通过
- renderer build: 通过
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

Fix Round1 进一步将可见性检查扩展到任意祖先的 `hidden`、`aria-hidden`、`display:none` 和 `visibility:hidden`；open 后置条件核对 main/视图的当前 profile 身份；联系方式按公开格式验证并安全净化网站 URL；`activityLimit=0` 在 operator/driver 层直接返回，不执行页面 reader；registry 拒绝越界和未知 evidence path。Fix Round2 让 DOM/native self-excluded predicate 与空列表 `data-activity-state` 聚合 evidence 完全一致，并让 registry 复用 parser typed normalizer 拒绝非法、未规范化、credential/private/unsafe website。Fix Round3 让 role-dialog 自身/祖先 excluded 规则贯穿 trigger/view/list/read，并让 website hostname 复用项目完整 IPv4/IPv6 私网判定（含 169.254、ULA、link-local、mapped private/loopback 和保留测试域）。

## 自审与风险

- 未实现公司、workflow、UI、打包或真实 LinkedIn 自动化。
- 未调用 WebBridge、Playwright、sidecar、fetch、loadURL 或隐藏 API；测试未访问真实 LinkedIn。
- 未保存完整 HTML、Cookie、Token 或 CDN URL；实现不包含写操作。
- 风险：真实 LinkedIn UI 的入口标记可能随产品界面变化，发布前仍需在用户明确发起的可见低目标验证中确认 DOM 标记；此任务不进行该验证。

## Commit

`9b0c1fce` — `fix(linkedin-board): reject dialog and private contact sources`（已提交，未 push；基于 `f5ac180e`）。
