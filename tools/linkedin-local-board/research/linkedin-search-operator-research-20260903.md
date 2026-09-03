# LinkedIn 自动搜索界面算子链调研（Luna，2026-09-03）

> 只读调研：联网检索 + 仓库文档。定义把表单条件翻译成 LinkedIn 原生界面操作的 11 步算子链、typeahead 唯一性判定、语义扩展层边界与官方限制出处。

# 调研结论

方向成立：采用“可访问语义锚点 + 有限状态机 + typeahead 唯一性判定 + 成功后上下文校验”。

URL 方案不翻案。它更快，但依赖 `geoUrn/companyUrn`，无法证明用户真实选中了 LinkedIn 原生实体，也可能静默落到错误筛选。UI 交互更脆弱，却符合产品决策，并能在每一步失败时安全阻断。

本次仅读仓库与联网资料，未登录、未操作 LinkedIn、未修改代码。

## 1. A：来源清单

### 开源代码与社区实现

| 来源 | 做法 | 可信度 |
|---|---|---|
| [GreasyFork: Not more job spamposting](https://greasyfork.org/en/scripts/472011-not-more-job-spamposting/code) | `searchFiltersButton()` 在代码 108–128 行轮询 All filters；`searchFiltersList()` 在 130–183 行等待筛选面板出现，并通过旧版 class 注入筛选项。 | 中：是真实用户脚本，但依赖旧版 class，不适合作为新版选择器 |
| [LinuxUser255/LinkedIn_Apply](https://github.com/LinuxUser255/LinkedIn_Apply) | README 214–224 行让用户手动选择 LinkedIn 筛选，机器人只接管后续流程，说明公开项目普遍回避筛选 UI 自动化。 | 中：开源项目，但不是目标 typeahead 实现 |
| [lukerbs/LinkedinBOT](https://github.com/lukerbs/LinkedinBOT) | README 212–220 行同样采用“用户手动应用筛选，机器人继续”的人机交接。 | 中 |
| [sr00t3d/linkedin-network-search](https://github.com/sr00t3d/linkedin-network-search) | Chrome 扩展 README 243–262 行说明采用 API 优先、DOM fallback、URL 规范化，并承认 LinkedIn 动态渲染和分页变化。 | 中：可参考 fallback 与诊断思路，不是筛选执行代码 |
| [Stack Overflow：People 按钮](https://stackoverflow.com/questions/67188556/scraping-my-search-result-on-linkedin-but-having-trouble-locating-certain-button) | 公开了 `button[aria-label="People"]`、`role="radio"` 等旧版 People pill 结构。 | 中低：社区实测，版本较旧 |
| [Stack Overflow：Locations 按钮](https://stackoverflow.com/questions/67834185/unable-to-select-the-linkedin-locations-button-using-python-selenium) | 公开了 `aria-label` 为 `Locations filter` 的按钮，以及 `Filter by United States` 输入和筛选区域定位方式。 | 中低：对锚点设计有价值，但 DOM 已过时 |

未找到可信的、公开且完整覆盖 2025–2026 新版 DOM 的 Playwright People 搜索全链实现。公开项目大多使用 URL/API，或把筛选交给用户手动完成。这本身说明“原生 UI 筛选自动化”是高维护区域。

### 官方资料

| 来源 | 做法/事实 | 可信度 |
|---|---|---|
| [LinkedIn Help：Search for people](https://www.linkedin.com/help/linkedin/answer/a525054) | 官方确认 People 搜索、Locations、Current company、Industry、All filters，并说明当前支持自然语言 People Search。 | 高 |
| [LinkedIn Help：按地点筛选](https://www.linkedin.com/help/linkedin/answer/a523131/filtering-search-results-by-one-or-more-locations?lang=en) | 官方流程是全局搜索 → People → All filters → Locations → 输入地点 → 选择建议 → Show results。 | 高 |
| [LinkedIn 官方 People Search PDF](https://news.linkedin.com/content/dam/me/news/en-us/linkedin-pressroom-page/lifj/people-search.pdf) | 展示 `Add a location`、`Add a current company`、`Add an industry` 和 Apply 等字段。 | 高，但页面截图较旧 |
| [LinkedIn Help：Industry 选项](https://www.linkedin.com/help/linkedin/answer/a770136) | Industry 选项会变化，且是 LinkedIn 预定义 taxonomy，不支持任意自定义行业。 | 高 |
| [LinkedIn Recruiter Help：筛选定义](https://www.linkedin.com/help/linkedin/answer/a414428/search-in-recruiter?lang=en) | Locations 可表示国家、都会区、城市；Current companies 表示当前任职公司。 | 高 |

### 厂商/工作流文档

| 来源 | 做法 | 可信度 |
|---|---|---|
| [Scribe：LinkedIn Search by Group Members](https://scribehow.com/viewer/LinkedIn_Search_by_Group_Members__mc-purtYT2eA1U9BzcOEGw) | 录制了展开 Current Company → 点击 Add current companies → 输入公司名 → Include 的 UI 流程。 | 中：当前工作流证据，但不是底层代码 |
| [Apify：LinkedIn profile search OpenAPI](https://apify.com/harvestapi/linkedin-profile-search-by-name/api/openapi) | Locations 参数说明要求在 LinkedIn location filter 输入框测试，并使用 autocomplete suggestion；其实现倾向“取第一条建议”。 | 中低：可参考输入/建议关系，但“第一条”不安全 |
| [Hyperscale：People via LinkedIn](https://docs.gethyperscale.com/find-customers/find-people/people-via-linkedin) | 要求用户先在 LinkedIn 原生界面完成筛选，再复制 URL 给工具读取。 | 中：证明 URL handoff 很常见，但不符合本项目方向 |

仓库现有证据更接近目标版本：[linkedin-interface-map.md](research/linkedin-interface-map.md:3) 记录了 2026-09-01 实机观察；[collector-content.js](edge-extension/collector-content.js:189) 明确记录新版结果卡是哈希 class 的 `<div>`，因此卡片边界应按 `/in/` 链接数量推导，而不是依赖 class。

## 2. B：11 步算子链

所有算子返回现有 envelope：

```text
{ ok, step, status, blockedReason, pageType, currentUrl, data, observedAt }
```

`status` 仍使用 `OK | BLOCKED | NO_MORE`。本链中可选字段未提供时，使用 `OK + data.skippedOptional`，不要新增状态值。

| # | step | input | 成功 data / ensures.pageType | 识别锚点 | blockedReason | pace |
|---|---|---|---|---|---|---|
| 1 | `search.focus-global@1` | 无 | `{focused:true}`；当前已登录页 | 可见 `[role="search"] input`、`input[aria-label*="Search"]`、搜索 placeholder | `LOGIN_REQUIRED`、`ANCHOR_NOT_FOUND`、`ANCHOR_NOT_UNIQUE` | 页面稳定后 1.5–4 秒 |
| 2 | `search.type-query@1` | `{query}` | `{query,inputValue}`；仍为当前已登录页 | 同一 global search input | `INPUT_NOT_EDITABLE`、`VALUE_NOT_REFLECTED` | 输入后等待 0.8–1.5 秒 |
| 3 | `search.submit@1` | `{query}` | `{submittedQuery}`；`SEARCH_RESULTS` | Enter 或 scoped `See all results` | `SUBMIT_NOT_CONFIRMED`、`NAVIGATION_TIMEOUT`、`RATE_LIMITED` | 提交前后 1.5–4 秒，导航最多等 15 秒 |
| 4 | `search.select-people@1` | 无 | `{selected:"People"}`；`SEARCH_RESULTS` | 可见 `button[role="radio"]`，accessible name/文本为 People | `PEOPLE_FILTER_NOT_FOUND`、`ANCHOR_NOT_UNIQUE`、`PAGE_TYPE_MISMATCH` | 点击前 1.5–4 秒 |
| 5 | `search.open-locations@1` | 无 | `{filter:"Locations",opened:true}`；`SEARCH_RESULTS` | `button` 文本为 Locations，或 `aria-label*="Locations filter"` | `LOCATIONS_FILTER_NOT_FOUND`、`ANCHOR_NOT_UNIQUE` | 点击后等待弹层 0.8–1.5 秒 |
| 6 | `search.type-location@1` | `{location}` | `{locationQuery,suggestions[]}`；`SEARCH_RESULTS` | 在 Locations 弹层内找 `Add a location` / `Add a country/region` 输入 | `LOCATION_INPUT_NOT_FOUND`、`TYPEAHEAD_EMPTY` | 输入后至少等待建议完成 |
| 7 | `search.select-location@1` | `{location,suggestions}` | `{selectedLocation,selectionBasis:"ONE_EXACT_MATCH"}`；`SEARCH_RESULTS` | scoped `role="listbox"` / `role="option"` / checkbox label；不使用动态 id | `TYPEAHEAD_AMBIGUOUS`、`TYPEAHEAD_EMPTY`、`SELECTION_NOT_REFLECTED` | 选择后等待已选值/pill 出现 |
| 8 | `search.open-all-filters@1` | 无 | `{opened:true}`；`SEARCH_RESULTS` | `button` 文本/accessible name 为 All filters | `ALL_FILTERS_NOT_FOUND`、`ANCHOR_NOT_UNIQUE` | 点击后等待 dialog/panel |
| 9 | `search.select-advanced-filters@1` | `{industry?,currentCompany?}` | `{industry,currentCompany,skippedOptional[]}`；`SEARCH_RESULTS` | 以 `fieldset/legend/heading` 定位 Industry、Current companies；输入框使用 `Add an industry`、`Add a current company`、`Search for current company` 等语义 | `FILTER_SECTION_NOT_FOUND`、`TYPEAHEAD_AMBIGUOUS`、`TYPEAHEAD_EMPTY`、`SELECTION_NOT_REFLECTED` | 每个字段输入后等待建议；字段之间 1.5–4 秒 |
| 10 | `search.apply-filters@1` | `{expectedFilters}` | `{appliedFilters,resultCount?}`；`SEARCH_RESULTS` | dialog 内 `Apply` / `Show results` 按钮 | `APPLY_NOT_FOUND`、`FILTER_DIALOG_STILL_OPEN`、`NAVIGATION_TIMEOUT`、`RATE_LIMITED` | 提交后等待 2–15 秒 |
| 11 | `search.validate-context@1` | `{expectedQuery,expectedFilters}` | `{currentUrl,filters,resultCount,validation}`；`SEARCH_RESULTS` | URL、已选 filter pill、结果计数三项同时验证 | `WRONG_RESULT_CONTEXT`、`FILTER_NOT_REFLECTED`、`RESULT_COUNT_NOT_FOUND` | 验证前等待页面稳定 |

### 每步关键设计

1. Focus global search

只接受一个可见、可编辑、位于全局搜索区域的 input。若同时发现顶部搜索框和弹层搜索框，必须按 `[role="search"]` 或可见层级消歧，否则阻断。

2. Type query

输入只使用已确认的结构化 `keywords/title` 组合，不把未经确认的自然语言原文直接提交。输入完成后检查 `input.value` 是否等于规范化后的 query。

3. Submit

优先使用 Enter，因为官方流程明确支持 Enter；`See all results` 只能作为同一搜索框下的 scoped fallback。成功条件不是“点击发生”，而是出现 `/search/results/` 且页面主体加载完成。

4. Select People

必须验证 People 已被选中，例如 `aria-checked="true"`、选中样式的无障碍状态，或 URL 进入 People 结果路径。仅找到名为 People 的文本不算成功。

5. Open Locations

点击前确认只有一个可见 Locations filter。不要使用第几个 pill，也不要依赖 `ember123`、哈希 class 或动态 `aria-controls` 值。

6. Type location

输入框必须在当前打开的 Locations 弹层内。建议采集当前建议文本作为诊断 data，但不要在此步选择。

7. Select unique suggestion

“唯一”定义为：

- 可见建议中只有一个候选；
- 候选是正式 option/checkbox/label，而不是“See all”“No results”等提示；
- 规范化后的显示文本与用户目标精确匹配，或有明确的唯一前缀匹配；
- 若同名实体有不同城市、州、国家、都会区，视为不唯一；
- 不允许默认取第一条建议。

例如输入 `Chicago` 同时出现 `Chicago, Illinois` 和 `Chicago Metropolitan Area`，应返回 `TYPEAHEAD_AMBIGUOUS`，要求用户确认。

8. Open All filters

必须确认弹层标题或区域语义确实是 All filters，而不是其它筛选菜单。当前仓库协议要求锚点唯一，正好适用于这里。

9. Select Industry / Current company

两个字段都采用相同 typeahead 算法。Industry 只能选择 LinkedIn taxonomy 中的正式选项；Current company 必须选择映射到 LinkedIn Company Page 的建议，而不是只填写自由文本。

可选字段未提供时不点击、不清空已有筛选，返回：

```text
data: {
  skippedOptional: ["industry"]
}
```

若当前页面已有旧筛选且与任务不一致，建议直接阻断，而不是隐式清空或覆盖。

10. Apply / Show results

按钮必须 scoped 到当前 All filters dialog。点击后需要确认弹层关闭、结果主体刷新，并保留预期筛选状态。

11. Validate search result context

三项缺一不可：

- `currentUrl.pathname` 匹配 `/search/results/people/`；
- 目标 location、industry、current company 的已选 pill 或已选值可见；
- 页面存在结果计数文本或有明确结果计数 aria 信息。

结果计数为 0 仍是合法成功，不应自动放宽条件。仓库攻略也明确规定，0 结果时放宽条件必须交给上层策略决定。

## 3. C：语义扩展层边界

建议采用“规则归一化 + 模型提出候选 + 用户确认 + 原生 typeahead 解析”的四层结构。

- 规则层：识别显式字段、分隔符、已知城市/国家/职位词、Boolean 语法。
- 模型层：把自然语言拆成 `keywords`、`locationText`、`industryText`、`currentCompanyText`，只能提出候选，不能生成 URN。
- 确认层：展示解释结果，要求用户确认职位、地点正式名称、行业和公司；任一项不确定就阻断。
- UI 层：进入上面的 11 步，由 LinkedIn 原生 typeahead 最终解析实体。

例如“芝加哥卖轮胎的厂商”不能直接猜成某个 Industry 或公司。模型最多提出：

```text
location: Chicago
keywords: tire / tyre / tire wholesaler / tire distributor
industry: 待确认，可能是 Automotive 或 Wholesale
currentCompany: 未指定
targetJob: 缺失，需用户补充采购、Buyer、Procurement 等职位
```

“targetCount”不是 LinkedIn 筛选字段，而是结果卡读取阶段的停止条件。官方当前也支持自然语言 People Search，但 Aivoya 仍应保留结构化确认，避免 LinkedIn 的语义解释替代产品自己的任务合同。[LinkedIn People Search Help](https://www.linkedin.com/help/linkedin/answer/a525054)

## 4. D：风险与合规

LinkedIn 官方目前说明：

- 基础免费账号每次搜索最多约 250 个结果或 25 页；官方没有保证“每页固定 10 人”。[Search results for free and Premium members](https://www.linkedin.com/help/linkedin/answer/a520842/search-results-for-free-and-premium-members?lang=en)
- 仓库实机观察和现有代码注释把 People 结果按“一页 10 人”处理，但这是当前账号/界面观察，不应写成官方永久规则。[collector-content.js](edge-extension/collector-content.js:13)
- Commercial use limit 按月重置，时间为每月 1 日 PST 午夜；LinkedIn 不展示准确剩余数量。人员搜索、People Also Viewed、LinkedIn Page 的 People 浏览可能计入限制。[Commercial use limit](https://www.linkedin.com/help/linkedin/answer/a564226/commercial-use-limit?lang=en&src=direct%2Fnone)
- 浏览器插件或第三方工具可能在后台执行搜索并影响额度。[Commercial use limit reset](https://www.linkedin.com/help/linkedin/answer/a526167)
- LinkedIn 还有按日计算的资料浏览安全限制。[Data Security Limits on Profile Views](https://www.linkedin.com/help/linkedin/answer/a569331/data-security-limits-on-profile-views?lang=en)

必须特别标注：LinkedIn 官方帮助明确表示不允许使用会抓取、修改外观或自动化 LinkedIn 活动的第三方软件、浏览器插件或扩展；用户协议也禁止未经授权的自动化、绕过访问限制和抓取服务。[Prohibited software and extensions](https://www.linkedin.com/help/learning/answer/a1341387)、[User Agreement](https://www.linkedin.com/legal/user-agreement)。因此本算子设计只能作为内部研究和合规审查材料，不能把“加人类停顿”表述为规避风控的方法。

节奏建议仅用于 UI 稳定性：

- 控件之间：沿用仓库现有 1.5–4 秒等待；
- typeahead 输入完成后：等待 0.8–1.5 秒；
- Apply 后：等待 2–15 秒导航和结果刷新；
- 不并行点击、不盲点、不使用随机轨迹、指纹伪造、代理池、账号池或验证码绕过。

## 5. 实现顺序与最可能卡住的两个点

建议顺序：

1. 先固定 envelope、blockedReason 枚举和页面状态机。
2. 实现 1–4：搜索框、提交、People 上下文确认。
3. 实现 5–7：Locations 弹层与“唯一建议”阻断逻辑。
4. 实现 8–9：All filters、Industry、Current company。
5. 实现 10–11：Apply 与结果上下文校验。
6. 最后接入现有 `READ_RESULT_CARDS`；不要让结果卡读取器承担搜索状态判断。

最可能卡住的两个点：

1. DOM/A-B 变体：新版结果卡和筛选控件可能使用哈希 class、`<div>` 容器、不同语言文案或不同弹层层级。必须依赖 role、aria-label、heading、placeholder、URL 和结果状态的组合锚点；锚点不唯一就阻断。

2. 实体歧义与账号限制：Chicago、同名公司、Industry taxonomy 都可能有多个候选；不能照搬厂商“取第一条建议”的做法。同时 Commercial use limit 和自动化政策可能在流程中途阻断，必须原样返回 `RATE_LIMITED` 或 `SECURITY_CHECK`，不得自动重试或放宽条件。
