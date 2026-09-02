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

## Fix Round 1

基于 `9cc58eb4` 先补 native 真执行、raw URL 身份、section 后置校验、top 重复字段、缺日期三态、长摘录和 malformed registry fields 回归；首次运行 profile focused 为 9 pass / 7 fail，失败均对应上述未实现行为。

修复内容：

- 固定 `PROFILE_READ_SCRIPT` 返回有上限的 top 与 about/experience/education/skills 结构化快照，带 section/entry overflow，绝不返回 HTML 或 CDN URL；native snapshot 与 DOM 使用同一 snapshot/evidence builder。
- expand 通过单一表达式 `(${PROFILE_EXPAND_SCRIPT})(${JSON.stringify(section)})` 执行，并验证唯一 section/button；不向 Electron 传函数参数。
- native top/section 每次验证 raw URL canonical target；redirect、缺 URL、错误页面身份均 BLOCKED。
- 日期只有明确 Present/至今/目前/当前才 `isCurrent:true`；明确结束日期才 `false`；缺日期/歧义省略字段并生成 UNKNOWN evidence。重复非关键 top 字段转 UNKNOWN，姓名歧义 BLOCKED。
- evidence excerpt 统一 prefix 截断到 500 字；registry profile fields 按 section、entry key、字段类型、必填 provenance、dense array 与 evidence closure 校验。

Fix Round 1 focused：profile 17/17，profile + Task1/registry/native 59/59；native fake webContents 在 JSDOM 执行固定 reader/expand expression。workspace renderer 15/15 + local-board Node 239/239；build、typecheck、node check、diff check 通过。

## Fix Round 2

基于 `39c774e9` 先补 DOM/native 深等价 raw/evidence、expand 异步后置条件、日期精确三态、avatar null/provenance 和 top duplicate parity 回归；当前 HEAD 首次运行新增 4 组均失败，随后完成实现。

- 固定 reader 输出 bounded `rawText`、top rawText、sections/entries overflow；DOM/native 通过同一 snapshot normalization/evidence path 产出相同 fields 与 excerpts，skills 支持受控可见文本 fallback。
- expand 改为单表达式返回 `clicked/expanded`，点击后用可取消、有界轮询验证 section state/aria-expanded/content；timeout/abort 返回 BLOCKED 并清理 timer/listener。
- 日期只接受 end segment 精确匹配 `Present|至今|目前|当前`；明确结束年月才 false，Presenting/Not Present/unknown/空保持 UNKNOWN。
- profile registry 支持 `avatarAvailable: null`，严格检查 typed entries、dense arrays、required provenance、task profile source/subject、PERSON_PROFILE section/operator 与 evidence closure。

Fix Round 2 focused：profile 22/22，profile + Task1/registry/native 64/64；workspace renderer 15/15 + local-board Node 244/244；build、typecheck、node check、diff check 通过。无网络调用；未修改 Node3 字段。

## Fix Round 3

基于 `a6a4738b` 先补长 fullName、中文/英文结束年月、entry provenance/observed 状态、推荐区块排除和严格 expanded 后置条件回归；新增行为在修复前失败，修复后 focused 66/66 通过。

- native fullName/rawText 与所有证据摘录统一安全截断；role/education `rawText` 仅作为 bounded 原始观察，normalized evidence excerpt 使用 DOM/native 相同字段组合语义。
- 日期 end segment 仅精确 `Present|至今|目前|当前` 才 true；可识别英文/中文年月和数字月格式才 false，其他值保持 UNKNOWN。
- registry 严格要求 entry observedAt/sourceUrl 非空合法且绑定当前 task profile，evidence subject/source/page/section/operator/path closure 精确，visible value 必须由 OBSERVED evidence 支撑；avatar null 绑定 UNKNOWN evidence。
- expand 固定脚本返回 `clicked/expanded`，DOM/native 均排除推荐/推广并仅在明确 `expanded=true` 后成功，timeout/abort 有界清理。

Fix Round 3 focused：profile 24/24，profile + Task1/registry/native 66/66；workspace renderer 15/15 + local-board Node 246/246；build、typecheck、node check、diff check 通过。无网络调用，无 Node3 变更。

## Fix Round 3/5

基于 `a6a4738b` 先补 raw fullName 长值、中文/英文年月结束日期、entry/evidence provenance 与 OBSERVED closure、推荐/推广 section、严格 `expanded=true` 回归；当前实现先经 RED 后完成最小修复。

- fullName rawText/evidence 安全截断到 500；role/education rawText 只保留 bounded 原始观察，DOM/native normalized evidence excerpt 使用相同组合字段。
- 日期精确区分 current/ended/unknown，支持 `Jan 2020 - Dec 2023`、`2020 - 2023年12月`、`2020 - 12/2023`；不再接受 Presenting/Not Present 等 substring。
- registry 对 avatar null、entry observedAt/sourceUrl、task-bound profile、subject/source/page/section/operator/path closure 及 OBSERVED evidence 做严格校验。
- expand fixed script 统一 `clicked/expanded`，DOM/native 均排除 recommended/promoted，只有明确 expanded 后置条件成立才成功，超时/取消有界清理。

最终 Fix Round 3/5 focused：profile 24/24，profile + Task1/registry/native 66/66；workspace renderer 15/15 + local-board Node 246/246；build、typecheck、node check、diff check 全通过。无网络调用，无 Node3+ 变更。

## Fix Round 4/5

基于 `87462b53` 先补日期 range 与 DOM recommended/promoted ancestor 回归；旧实现分别把 `2023-12` 粗拆成 `2023`，以及把真实区块和推荐区块判成歧义/仅推荐区块误放行，均在 RED 阶段稳定失败。

- date parser 只按带空白的 range delimiter 或 en/em dash 切分，保留 `2020-01 - 2023-12` 等内部连字符年月；既有 current/unknown/英文/中文/12/2023 语义不变。
- DOM open 与 postcondition polling 统一排除 `[data-recommended]`/`[data-promoted]` ancestors，真实 section 唯一时成功，仅剩推荐/推广时拒绝。

Fix Round 4/5 focused：profile 26/26，profile + Task1/registry/native 68/68；workspace renderer 15/15 + local-board Node 248/248；build、typecheck、node check、diff check 全通过。无网络调用，无 Node3+ 变更。
