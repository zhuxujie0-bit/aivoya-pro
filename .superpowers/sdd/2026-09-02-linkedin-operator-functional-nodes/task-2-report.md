# Task 2 报告：人员资料算子

## Status

完成 Node2：人员资料 top/about/experience/education/skills 在一个受控算子模块中实现；未实现联系方式、动态或公司页。

## TDD 证据

- RED：先写 `test/operators-profile.test.mjs` 与 `fixtures/dom/profile-sections.html`，运行
  `scripts/use-node24 node --test tools/linkedin-local-board/test/operators-profile.test.mjs`，按预期因缺少 `profile-page-parser-v3.mjs` 得到 `ERR_MODULE_NOT_FOUND`。
- GREEN：实现后 profile focused、registry、native driver 合计 39/39 通过。
- fixture 覆盖：唯一目标 main、H1/H2、推荐卡同名排除、规范 URL/姓名 mismatch、section 唯一性、scope skip、五态证据、Present/至今/目前/当前、多 current role、历史 role、缺失字段、fixed native dispatch。

## 实现摘要

- `profile-page-parser-v3.mjs`：只读取唯一 `main` 与目标 profile URL；排除 aside/dialog/overlay/recommendation；不保存 HTML、Cookie 或 avatar CDN URL；为 top 与区块字段调用 `createEvidence`，OBSERVED 摘录最多 500 字且 confidence 固定 1。
- `operators/profile-operators.mjs`：提供 `enterStandardProfile`、`openProfileSection`、`readProfileSection`；进入仅接受 task canonical profile URL 并校验姓名；section 仅接受 registry 枚举；native 页面控制只使用固定 bounded scripts。
- `native-page-driver.mjs`：冻结分派表接入 `OPEN_PROFILE`、`EXPAND_SECTION`、`READ_SECTION`，并投影 profile evidence。
- `operator-registry.mjs`：窄扩展 profile output schema，增加受控 evidence payload 与递归安全 field 校验；原 20 个 operator ID/label 保持不变。

## 验证

```text
scripts/use-node24 node --test tools/linkedin-local-board/test/operators-profile.test.mjs \
  tools/linkedin-local-board/test/collector-v3-contract.test.mjs
# 15/15 pass

scripts/use-node24 node --test tools/linkedin-local-board/test/operator-registry.test.mjs \
  tools/linkedin-local-board/test/native-page-driver.test.mjs
# 30/30 pass

scripts/use-node24 node --test tools/linkedin-local-board/test/*.test.mjs
# 230/230 pass

npm run build:renderer --workspace @aivoya/linkedin-collector
npm run typecheck --workspace @aivoya/linkedin-collector
scripts/use-node24 node --check tools/linkedin-local-board/profile-page-parser-v3.mjs
scripts/use-node24 node --check tools/linkedin-local-board/operators/profile-operators.mjs
scripts/use-node24 node --check tools/linkedin-local-board/native-page-driver.mjs
git diff --check
```

结果：renderer build/typecheck、三个 node check、diff check 均通过。Vite 仅报告已有 Browserslist 数据过期提示。

## Concerns

- Electron `webContents.executeJavaScript` 路径返回结构化 bounded profile snapshot；DOM 夹具路径负责完整 section 结构化解析。Node3 可复用同一固定 reader 继续扩展联系方式/动态，但本提交没有加入其字段或 executor。
- `profile.read-section` 的 registry schema 通过 section-specific post-validator 限制 fields 键集合，避免放宽为任意对象。

## Commit

`feat(linkedin-board): add evidence backed profile operators`
