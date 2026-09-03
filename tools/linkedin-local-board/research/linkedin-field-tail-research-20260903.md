# LinkedIn 资料字段 checklist 尾巴调研（Sol，2026-09-03）

> 只读调研：联网检索 + 仓库文档。用于决定每个未完成字段是「机制未探索 / 需触发交互 / 真做不到 / 规则层」，以及推荐锚点与实现顺序。

以下结论截至 2026-09-03。外部来源标记：`[官]` LinkedIn 官方帮助/报告；`[开]` 开源代码；`[厂]` 商业厂商公开文档。

核心判断：11 项里没有哪一整项在普通登录会话中“普遍真做不到”。真正不可采的是：

- 超过 500 的精确 connections 数，只能得到 `500+`。
- 仅向 Recruiter 展示的 Open to Work。
- 因隐私/关系等级未向当前查看者公开的 Email、Phone、生日等。
- 某些 2026 桌面 UI 变体已经不再显示 Joined/资料更新时间。

仓库本身已经把 About、Activity、Open to Work、About this member 和公司 People 记为 E3。当前主要问题是：真实 DOM 锚点和交互算子未稳定落地，不是 LinkedIn 没有这些数据。[界面地图 §5](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:167>)、[覆盖矩阵](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:286>)。

## 1. 11 行汇总

| # | 字段 | 分类 | 推荐锚点（一句话） | 风险 | 验证样本 |
|---|---|---|---|---|---|
| 1 | Connections 数值 | 机制未探索；`500+` 后精确值真做不到 | 锁定顶部卡后，在叶子文本/可访问文本中分别搜索非整行限定的 `connections`、`followers` 计数模式 | 已在资料页读取 R0；进入资料页 R2 | Follow-first/Connect-first、`<500`/`500+`、1st/2nd/3rd+、中英界面 |
| 2 | Verified 徽标 | 机制未探索 | 顶部姓名邻域内组合检查可访问名、`data-test-icon`、SVG `id/use href` 中的 `verified` | 只判断 R0；点徽标读详情仍为 R0 | 未验证、身份验证、工作验证、教育验证各一例 |
| 3 | Open to Work | 机制未探索；Recruiter-only 真做不到 | `Open to work/#OPEN_TO_WORK` 可访问文本或横幅；`profile-framedphoto` 只能作候选，必须用语义文本排除 `#Hiring` | 公共标记读取 R0；Share/Message R3 | 公开绿环、Recruiter-only、无标记、#Hiring 各一例 |
| 4 | About 正文 | 需要触发交互 | 以精确 About 标题定区块，在区块仍挂载时点其内部 `See more`，随后整块重读 | 展开 R0；进入资料 R2 | 短简介、长简介、含 Top skills、空 About、多语言 |
| 5 | Activity | 需要触发交互 | 用 `/recent-activity/` 或 `/feed/update/urn:li:*` 链接界定卡片，以 `time/aria-label` 读时间和计数 | 内嵌预览/展开 R0；进入 All activity R2；互动 R3 | 原创帖、转发、评论、图片/文章、零动态、隐私受限 |
| 6 | Contact info 全字段 | 需要触发交互 | 在目标自己的可见 dialog 内按 `Website/Email/Phone/Birthday/Connected` 标签和值邻接关系解析，支持数组 | 浮层开读关 R0；资料访问 R2 | 1st 且字段齐全、非 1st、多个网站、只有 profile URL |
| 7 | Facebook/Twitter/其他 URL | 规则层 | 先保存所有外链及原标签，再按规范化 hostname/标签映射为 X、Facebook、其他社交、普通网站 | 沿用 Contact info 的 R0 | X URL/handle、Facebook、Instagram、GitHub、个人站、多网站 |
| 8 | WeChat | 机制未探索；自由文本识别兼有规则层 | 优先读取 `Instant messenger → WeChat`，其次只在 Headline/About/Contact 范围做带关键词的 ID 提取 | Contact 浮层 R0；About 展开 R0 | 结构化 WeChat ID、About 明示、Headline 明示、只有“微信”无 ID |
| 9 | About this member | 需要触发交互 | 顶部卡 More 菜单中按完整可访问名精确匹配 `About this member/profile/Verifications`，绝不按序号 | 目标项 R0；Save PDF R1；Send/Report/Block R3 | 有/无验证、不同账号年龄、中英 UI、旧/新桌面变体 |
| 10 | 公司页字段 | 机制未探索 | 公司 URL 锁主体，按 `/about/`、`/people/` 路径和 `Overview/Industry/Company size/Headquarters` 标签值读取 | About/People 聚合 R0；员工搜索 R2；Follow/Message R3 | 小公司、大公司、多地点、学校页、无 People 页、Premium Page |
| 11 | 岗位匹配三态 | 规则层 | 以当前 Experience、目标公司和规则版本计算 `MATCH/NO_MATCH/UNKNOWN`，并绑定 evidence IDs | 无平台交互风险 | 明确匹配、明确不匹配、无 Present、多段 Present、标题含混 |

## 2. 逐项说明

### 1. Connections 数值

- LinkedIn 官方明确说，资料顶部 overview 展示连接总数；超过 500 后只显示 `500+`，不会公开精确值。因此 `500+` 应保存为阈值/展示值，不应解析成整数 500。[官：Connections count](https://www.linkedin.com/help/linkedin/answer/a549065/differences-in-connection-counts-on-a-linkedin-profile?lang=en)
- Follow-first 并不等于 Connections 消失。LinkedIn 在 2024 年取消旧 Creator Mode 开关后，用户仍可选择 Follow 或 Connect 为主按钮；Follow-first 会强调 followers，但官方示例能同时出现 followers 和 `500+ connections`。[官：Creator Mode 更新](https://www.linkedin.com/help/linkedin/answer/a5999182)、[官：Follower 设置](https://www.linkedin.com/help/linkedin/answer/a528011/?query=follow+button+setting)
- 因而“只读到 followers”不能直接解释成 Creator Mode 的正常规则；官方没有说明 Follow-first 必定隐藏 connections，更可能是 A/B DOM、语言、顶部卡范围或文本被合并。
- 当前代码用整行正则 `^...connections$`，如果真实节点是 `1,234 followers · 500+ connections` 的单一文本叶子就会漏；它还只覆盖少量中英文表达。[现有正则](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:54>)
- 推荐在经过姓名/URL范围门的顶部卡内做子串 token 扫描，分别提取 `followers` 和 `connections`，禁止靠左右顺序；输出保留 `rawValue`、`lowerBound`、`isCapped`。
- 若只出现 followers，应记录 `connections=UNKNOWN/NOT_VISIBLE`，不能写 0，也不能拿 followers 替代。

### 2. Verified 徽标

- 官方确认：验证徽标位于资料页姓名旁，登录用户可以看到；点击后可查看 Identity、Workplace、Education 等具体验证。[官：Profile verifications](https://www.linkedin.com/help/linkedin/answer/a1359065?_l=en-us)
- 当前实现仅在 `identityScope` 内搜索 `[aria-label*="verif"], [title*="verif"]`；真实徽标若位于姓名小容器的兄弟节点、SVG 无 aria-label，便会漏。[当前实现](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:565>)
- 一份公开 Voyager 响应样本显示底层图标语义为 `SYS_ICN_VERIFIED_MEDIUM`，说明 `verified` 系统图标名是可利用的二级锚点，但不建议依赖私有响应结构。[开：verified badge 样本](https://gist.github.com/guillaume-miara/3896273ab22aa1c92602126297f976e6)
- 推荐优先级：可访问名/标题 → `data-test-icon` → SVG `id` 或 `<use href>` → 姓名旁明确的 “Verified” 文本；必须限定在目标顶部卡，防止命中右栏、职位或公司页徽标。
- 布尔检测不需要点击；若要验证类别、机构、方法和年月，再点徽标或对应详情入口。
- 无徽标只能写“本次未观察到”，不能推断资料造假或永久未验证。

### 3. Open to Work

- 官方将可见性分成 All LinkedIn Members、Recruiters only、Visible only to you；只有第一种会加 `#OpenToWork` 头像框。因此普通 DOM 看不到 recruiter-only 是预期限制。[官：Open to Work](https://www.linkedin.com/help/linkedin/answer/a512315)
- 当前代码已经尝试读取 `Open to work` 文本和 `aria/alt`，但没有真人 DOM 正例；`profile-framedphoto` 只能说明头像带框，不能区分 Open to Work 与 Hiring。
- 推荐要求至少一个强语义信号：`aria-label/alt/text` 含 `Open to work`；只有 framed-photo 资产路径时保持 UNKNOWN，不做颜色像素判断。
- 若顶部存在 Open to Work 横幅，可按横幅标题作为区块锚点，读取公开职位、地点类型、地点、开始日期和雇佣类型；仓库地图已记录这些为 E3。[本地证据](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:257>)
- PhantomBuster 将 `linkedinIsOpenToWork` 作为资料字段输出，但这是厂商能力声明，不说明其 DOM 锚点，也不能证明 recruiter-only 对普通账号可见。[厂：字段目录](https://support.phantombuster.com/hc/en-us/articles/31894582365970-What-Fields-and-Columns-are-Available-in-the-LinkedIn-Leads-Page)
- 业务语义应命名为 `openToWorkVisible`，不要命名成无条件的 `isOpenToWork`。

### 4. About 正文

- 仓库现场地图已经把 `aboutText` 和 `topSkills` 记为 E3，所以不是页面能力未知，而是当前采集路径还没有在真实长简介上闭环。
- 现有代码通过本地化 About 标题找区块、点 `See more`、拼接叶子文本；方向正确。[解析实现](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:455>)
- 关键真实风险是时序：代码先滚动到底并取快照，之后才尝试展开 About；同一文件已经记录新版资料页会虚拟卸载滚过的区块，因此长 About 很可能已不在 DOM，仿真测试没有覆盖这个失败。[虚拟滚动说明](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:849>)
- 应在“About 区块刚挂载”时立即：定位 → 展开 → 等待文本变化 → 再取快照，而不是滚完后补点。
- 最近的 Manifest V3 开源扩展也选择在用户已登录的标签页读取页面，并将 About 与独立 `/details/*/` 区块结合，而不是依赖旧 `pv-top-card` class。[开：linkedin-md](https://github.com/mehradamiri/linkedin-md)
- 验证时重点检查长文本、换行、URL、emoji、Top skills 分隔，以及展开后正文是否重复；当前 600 字符上限还应显式标 `truncated=true`。

### 5. Activity

- 官方说明 Activity 包含 posts、comments、articles 和 profile activity；无内容也可能因为隐私设置或 360 天没有活动，不能写成“不活跃”。[官：View recent activity](https://www.linkedin.com/help/linkedin/answer/a546122/viewing-recent-activity?lang=en)
- 当前实现使用 Activity 标题、`li/article/[data-urn]`、相对时间和互动数字文本；仿真可过，但正文取“第一条非时间/计数文本”，真实转发和评论卡很容易先抓到动作说明、第三方作者或内容类型。[当前实现](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:467>)
- 开源工具常直接访问 `/in/<slug>/recent-activity/all/`，用 `data-urn` 生成帖子 URL并读取正文、反应、评论和时间。[开：social-automation](https://www.npmjs.com/package/@aikeytake/social-automation)
- 但 2026 的另一个实机开源项目报告：哈希 class 改版后，旧 `.feed-shared-update-v2` 和 `[data-urn]` 都可能匹配不到，转而按渲染文本和最紧卡片祖先识别。[开：webcleaner](https://github.com/pyxis3-ai/webcleaner)
- 推荐以真实帖子 permalink `a[href*="/feed/update/urn:li:"]` 为主锚点；卡片边界取只包含一个该 permalink 的最高祖先。若没有 permalink，再退化为 `article/[role=article]` 和可访问作者菜单。
- 时间优先 `time[datetime]`，其次相对时间原文；互动数从 Reaction/Comment/Repost 按钮的 `aria-label` 或可见文本分别解析。展开正文只点卡片内部精确 `See more`。
- All activity 导航属于 R2；Like、Comment、Repost、Send 一律 R3 禁止。第三方作者、正文提及人绝不能归入目标联系人。

### 6. Contact info 的 Website / Email / Phone / 生日 / 已连接日期

- LinkedIn 官方列出的 Contact info 字段包括 profile URL、Email、Phone、Website、Instant messenger 和 Birthday；部分只对 1st-degree connections 可见。[官：Contact Info](https://www.linkedin.com/help/linkedin/answer/a565128/contact-info-section-of-your-profile?lang=en)
- 当前实现已经解决目标 `/in/<id>/overlay/contact-info/`、原生可见 `dialog`、读完关闭并恢复 URL，这条交互机制可复用。[浮层实现](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:915>)
- 缺口是字段模型：只识别 Website/Email/Phone，且 Website 是单值；真实资料可以有多个 website、网站类型标签、多个 IM。
- 推荐把浮层解析改成通用 `label → values[]` 行模型：支持 `h2/h3/h4/dt/[role=heading]` 及同级/同容器值；Email 同时识别 `mailto:` 和文本，Phone 同时识别 `tel:` 和文本。
- “Connected on”不是官方标准 Contact info 字段清单的一部分，但 LinkedIn 的 connections 数据定义存在 `Connected On`，近期用户侧资料也报告 1st connection 可在 Contact Info 看到日期；应当单独用 1st-degree 样本验证，非 1st 没有此字段是正常。[官：Connections 数据字段](https://www.linkedin.com/help/linkedin/answer/a1645616)
- Apollo、Kaspr 宣称扩展能“揭示”邮箱电话，但它们明确属于自有数据库/enrichment、消耗 credits，不等于这些值来自当前 LinkedIn DOM。[厂：Apollo](https://knowledge.apollo.io/hc/en-us/articles/4409229262093-Prospect-on-LinkedIn-with-the-Apollo-Chrome-Extension)、[厂：Kaspr](https://help.kaspr.io/en/articles/8808234-how-to-enrich-contacts-from-a-linkedin-search-list)
- 生日在仓库现行边界中是 `NO_WRITE`；即便 DOM 可见，也要先解决最小必要性和落库政策，不能因“多抓数据”直接写入主档。

### 7. Facebook / Twitter / 其他社交 URL 归类

- 这是两层问题：原始 URL 的采集属于 Contact info，Facebook/X/其他的分类属于确定性规则层。
- 当前 `parseContactOverlay` 在没有 Website 标签时只取“第一个非 LinkedIn 外链”并塞进 website，会丢失后续链接，也会把 X、Facebook、GitHub 误归为普通网站。[当前逻辑](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/edge-extension/collector-content.js:693>)
- 推荐先无损保存 `{rawLabel, rawText, rawHref, normalizedUrl}` 数组，然后按 hostname 分类：`x.com/twitter.com`、`facebook.com/fb.me`、`instagram.com`、`github.com`、`youtube.com` 等。
- 无法识别的不要丢，写成 `OTHER_SOCIAL` 或 `WEBSITE_OTHER`；短链和自定义跳转链接不能仅凭路径猜平台。
- Twitter/X 可能以 handle 而非完整 URL出现，应由 `Twitter`/`X` 标签和 `@handle` 共同确认，不能把 About 中所有 `@xxx` 当成 X。
- PhantomBuster公开字段中分别有 `websites` 和 `twitterProfileUrl`，说明保留“原始多网站 + 已归类社交”是成熟产品的常见模型。[厂：字段目录](https://support.phantombuster.com/hc/en-us/articles/31894582365970-What-Fields-and-Columns-are-Available-in-the-LinkedIn-Leads-Page)

### 8. WeChat

- 这里有一个重要纠正：WeChat 不只是自由文本。LinkedIn 官方仍允许在 Contact info 的 Instant messenger 中选择 WeChat 并填写 ID；只是已不能再绑定账号或生成旧式 QR code。[官：WeChat ID](https://www.linkedin.com/help/lms/answer/a568205/adding-or-removing-a-wechat-id-on-your-profile?lang=en)
- 因而优先实现结构化锚点：`Instant messenger` 行内的 `WeChat` 类型标签/可访问名 + 紧邻值；这比在 About 猜测可靠得多。
- 次级回退才是在 Headline、About、Contact 文本中识别 `WeChat/微信/微信号/微 信/Weixin` 后的 ID。
- 自由文本匹配必须要求关键词与候选 ID 在同一句或很近的文本范围；单独出现“欢迎微信交流”但没有 ID，应保存原文线索而不是伪造 channel value。
- 建议输出 `sourceKind=STRUCTURED_CONTACT|ABOUT_TEXT|HEADLINE_TEXT` 和 evidence excerpt，避免把三种来源混成同等可信。
- 样本至少需要结构化 Contact 正例与中文 About 正例各一个，才能固定中英文标签和真实节点层级。

### 9. About this member

- 仓库现场证据把 Joined、联系方式/头像更新时间、Verification 正反例均记为 E3，且明确列出 More 菜单风险分级。[本地证据](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:193>)、[More 风险](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:340>)
- LinkedIn 官方 DSA 材料也展示过 More → About this profile → Joined、Contact information updated、Profile photo updated、Verifications 的完整路径。[官：2023–2024 DSA 报告](https://content.linkedin.com/content/dam/help/tns/en/LinkedIn-2023-2024-DSA-Systemic-Risk-Assessment-Report.pdf)
- 但 2026 年有桌面用户报告旧 About this profile 被拆成 Verifications，Joined/更新时间在部分桌面变体消失；这与仓库 E3 不冲突，说明存在账号/语言/A-B/端差异，而不是可以假设永久稳定。[近期界面观察](https://www.linkedin.com/pulse/linkedin-updates-changes-trust-under-pressure-events-more-johnston-amh8e)
- 安全点击必须两步白名单：先在目标顶部卡内找 `More actions`；菜单打开后，仅在可见菜单容器内精确匹配完整文本 `About this member`、`About this profile` 或经确认的新 `Verifications`。
- 禁止使用“第 N 个菜单项”、通配 `about` 或屏幕坐标。点击前应确认恰好一个允许项；0 个返回 `NOT_VISIBLE`，多个返回 `ANCHOR_NOT_UNIQUE`。
- `Save to PDF` 为 R1；`Send profile in a message`、`Report`、`Block` 为 R3。即使危险项与目标项同菜单，也绝不能进入候选点击集合。
- 读取详情后按 `Joined/Contact information/Profile photo/Verifications` 标签值解析；原文时间粒度保留，不把 “over 1 year ago”强转成伪精确日期。
- HarvestAPI 的公开 schema 也把 `includeAboutProfile` 设计为单独可选能力，佐证它应作为独立算子而非普通顶部卡字段。[开：API schema](https://github.com/HarvestAPI/harvestapi-docs/blob/main/linkedin-api-reference/openapi.json)

### 10. 公司页字段

- 普通 LinkedIn 成员即可看到 Page 顶部的行业、地点、员工数、followers、在职 connections；About 标签提供规模、行业、地点等。高级 headcount growth/分布才属于 Premium Insights。[官：Pages for members](https://www.linkedin.com/help/linkedin/answer/a553245)
- 官方还确认 employee count 可点击进入关联员工列表；这些员工来自成员自己在 Experience 中关联公司页，数字最多可能延迟 30 天，并不等于工商口径员工数。[官：Associated members](https://www.linkedin.com/help/linkedin/answer/a542849)
- 仓库已有公司字段合同和算子壳，但 parser 依赖 `[data-company-overview]`、`[data-field="industry"]` 等合成测试属性，尚不是 LinkedIn 真实 DOM 实现，因此应判为“机制未探索”。[现有 parser](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/company-page-parser-v3.mjs:48>)
- 推荐主体锁：规范化 `/company/<slug>/` URL + Page 顶部 h1；About 入口优先用受控 `/company/<slug>/about/` href，而非哈希 class。
- About 内按语义标签读取 `Website / Industry / Company size / Headquarters / Type / Founded / Specialties`；多地点应保存数组和 primary 标记。
- People 入口使用 `/company/<slug>/people/`；员工入口只接受规范 `/in/<publicId>/`，每位员工重新过人物范围门。
- `YoneCode/company-enricher` 的公开字段也覆盖 industry、employee count、HQ、type、specialties、description、followers、website，说明这些是公司实体的正常丰富度范围，但它是厂商文档仓库、不是可复用 DOM 实现。[厂/开源文档](https://github.com/YoneCode/linkedin-company-enricher)
- About/People 聚合读取 R0；在 People 页输入 title/keyword 搜员工会写搜索历史，按地图计 R2；Follow、Message、申请等保持 R3 禁止。

### 11. 岗位匹配三态

- 这不是 DOM 问题。采集层只应提供 headline、Experience 条目、Present 标记、公司关联和 evidence，不能在 `READ_PROFILE` 内直接决定岗位匹配。
- `MATCH`：至少一个明确当前任职条目有 `Present/至今`，且职位/职能和目标公司或 ICP 规则满足当前规则版本。
- `NO_MATCH`：已有充分、完整且稳定的当前任职证据，检查所有并行 Present 条目后均明确不满足规则；不能只看第一段经历。
- `UNKNOWN`：无 Experience、未加载完整、没有明确 Present、标题语义含混、公司未解析、多段当前任职冲突或规则所需字段缺失。
- 仓库已明确 `role` 是受控业务分类、不能直接把 headline/title 当 role；同时规定多段 Present 必须先全部保存，再由规则投影。[数据边界](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:147>)、[多任职约束](</Users/eric-mingle-69/Documents/Local send/NB引擎数智/00_Aivoya/.claude/worktrees/handoff-linkedin-local-board/tools/linkedin-local-board/research/linkedin-interface-map.md:236>)
- 输出应包含 `state`、`reasonCodes[]`、`ruleVersion`、`evidenceIds[]`、`evaluatedAt`，确保历史回放可复现。
- 商业工具会提供 ICP/AI-generated properties，但公开资料没有披露确定性三态规则；不能用厂商的空字段或二元评分代替 Aivoya 的 `UNKNOWN != FALSE`。[厂：PhantomBuster AI properties](https://support.phantombuster.com/hc/en-us/articles/31894582365970-What-Fields-and-Columns-are-Available-in-the-LinkedIn-Leads-Page)

## 3. 建议实现顺序

按“一次改动解锁最多字段”排序：

1. **Contact info 通用 label/value 多值解析器**  
   在现有已验证的开/读/关机制上扩展 Website、Email、Phone、生日、Connected、Instant messenger，并保留所有链接。一次解锁 #6、#7、#8，投入最小。

2. **顶部卡语义扫描器**  
   建立可靠的顶部卡范围，统一扫描可访问文本、叶子文本和 SVG 图标语义。一次解锁 #1、#2、#3；同时修复 connections/followers 同行文本问题。

3. **“挂载即处理”的虚拟滚动状态机**  
   每当 About/Activity 区块出现时立即展开、等待变化、取快照；不要滚到底后再回来点。一次修复 #4、#5，并增强所有通用 sections 的完整度。

4. **About this member 独立安全算子**  
   两级精确白名单、唯一性检查、危险菜单项隔离、详情 dialog 解析。收益高，但需单独安全审查。

5. **公司页真实 DOM adapter**  
   先做 `/about/` 的标签值读取，再做 `/people/` 聚合和员工入口；现有公司合同可以保留，替换合成 `data-field` adapter。

6. **岗位匹配三态规则**  
   等 Experience 和公司证据稳定后实施；否则只会把“没采到”误判成“不匹配”。

## 4. 额外值得采的丰富字段

优先级较高：

- Contact info：每个 Website 的页面类型标签、全部 IM 类型、连接日期及原始可见性状态。
- Activity：内容 permalink/URN、作者、内容类型、媒体存在、外链、hashtags、repost/comment/original 分类、观察时间。
- Verification：类别、机构、验证方式、验证年月、签发国家；不能反推出实际邮箱或证件内容。
- 公司页：描述、官网、公司类型、成立年份、Specialties、多地点、followers、关联员工数、People 的 `whereTheyLive/whereTheyStudied/whatTheyDo` 聚合。
- Featured：帖子、文章、外部链接、文档/视频，与 Activity 按内容 URL/ID 去重。
- 资料附加区块：Licenses & certifications、Projects、Courses、Recommendations、Volunteer experience、Publications、Patents、Honors、Languages、Organizations、Causes。LinkedIn 官方仍列出这些资料区块。[官：Add profile sections](https://www.linkedin.com/help/linkedin/answer/a540837)
- 最近的开源扩展已转向 `/details/<section>/` 获取 Languages、Licenses 等完整区块；2026 的另一个项目也确认 `/details/projects/`、`/details/skills/` 路径仍存在。[开：linkedin-md](https://github.com/mehradamiri/linkedin-md)、[开：linkedin-mcp-server issue](https://github.com/stickerdaniel/linkedin-mcp-server/issues/356)
- 顶部卡：背景图、当前公司页 URL、学校页 URL、pronouns、姓名发音存在标记、关系等级、共同人脉数。音频本身不建议自动播放或下载。

最终应坚持：字段未出现只产生 `NOT_VISIBLE/UNKNOWN`；只有页面明确显示反例时才生成负事实。整个调研仅执行了文件读取和公开网页检索，没有修改代码，也没有访问真实 LinkedIn 会话。
