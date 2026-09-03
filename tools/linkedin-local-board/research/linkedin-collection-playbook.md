# LinkedIn 采集攻略

> 姊妹文档：[LinkedIn 客户发现、资料与字段地图](./linkedin-interface-map.md)。
> 地图回答「界面上有什么」，本文回答「按什么顺序拿、怎么判断够了」。
>
> 本文不引入地图之外的界面事实。凡地图标记为 `E0 未见` 或 `O1 官方补充` 的模块，
> 本文一律按「首次观察先写 RAW，不预建联系人事实」处理，不得当作可依赖路径编排。

## 0. 适用范围与状态

| 项 | 值 |
|---|---|
| 制定日期 | 2026-09-03 |
| 证据基线 | 地图（现场证据截止 2026-09-01，真实 Edge 已登录会话） |
| 载体 | **未定**。Web 脚本 / 浏览器扩展 / 本地脚本 / Electron 四选一，另行决策 |
| 实现状态 | 攻略先行。算子按本文顺序逐个实现，实现前本文不产生任何运行时行为 |
| 接口 | 沿用 `operator-registry.mjs` 现有协议，见 §7 |

**先实现功能再做界面。** 本文定义的每个能力面都必须能在没有任何 UI 的情况下由算子跑通并产出带证据的结构化结果。界面只是后来的展示层。

---

## 1. 目标与合格判据

### 1.1 目标画像（首个 ICP）

制造业出口场景下的**海外买家采购/供应链决策人**。

框架预留扩展位：ICP 是 §4 战役层的参数，不是 §3 能力面的参数。换 ICP 只改战役编排与评分权重，能力面与算子不动。

### 1.2 一条合格线索的最低要求

| 维度 | 要求 | 证据来源 |
|---|---|---|
| 身份唯一 | `publicId` 已规范化，去 locale 与 tracking | 地图 §11.1 |
| 姓名 | 过范围门的资料顶部姓名 | 地图 §1.4 |
| 当前任职 | Experience 中**明确标记 `Present/至今`** 的段落 | 地图 §11.3 |
| 雇主 | 当前任职对应的公司名，公司实体解析另行处理 | 地图 §5.2 |
| 职能判定 | 由 Experience title 得出，headline 仅辅助 | 地图 §5.2 |
| 来源可追 | 每个字段带 `sourceUrl`、`observedAt`、摘录 | 地图 §5.1 |

**没有 `Present` 标记就不声明当前任职。** 这是硬规则，不是启发式。资料页有两段同时 `Present` 时并行保留，在 `warnings` 记录单雇主投影的信息损失，不强行择一。

### 1.3 明确不追求的

- 邮箱、电话不在 Contact info 明确显示时，不推断、不补全、不购买。保持 `UNKNOWN`。
- 不因为"看起来像采购"就写职能。判定不了就 `UNKNOWN`。
- 不追求单次任务覆盖全部候选。宁可少而准。

---

## 2. 两阶采集模型

单一入口做不到「吃干抹净」，全量精读又撑爆预算。攻略采用两阶：

```text
阶段一 浅扫（Sweep）
  三个平行入口 → 候选池，只取搜索卡/列表卡上的浅字段
  不进入任何资料页
        ↓
  评分排序（§5），浅字段够用，不为评分而精读
        ↓
阶段二 精读（Deep Read）
  只对高分候选进入资料页，按能力面组合逐层取证
        ↓
  每完成一位立即 commit，不攒批
```

**为什么必须分阶：** 进入资料页会写入对方的 `Who viewed your profile`（地图 §8.2）。精读是有社交成本的动作，不该花在明显不匹配的人身上。浅扫阶段的搜索卡已含 headline、地区、当前职位/公司摘要、关系层级、followers（地图 §3），足以支撑第一轮排序。

**页面配额在两阶之间是竞争关系。** 任务预算优先保障精读，浅扫在候选池达到「精读容量 × 3」时即停止扩张，不为凑数无限翻页。

---

## 3. 底层：能力面

每个能力面是一组围绕同一 LinkedIn 独有能力的算子。能力面与 ICP 无关。

> 表中「算子」列：`✅` 已实现于 `operator-registry.mjs`；`➕` 需新增。
> 新增算子的完整定义见 §6。

### 3.1 能力面 A：高级搜索筛选

**独有在哪** —— LinkedIn 的 `All filters` 提供了 `Connections of`、`Followers of`、`Current companies`、`Past companies`、`Schools`、`Industries`、`Profile Languages`、`Service categories` 等维度（地图 §3.1，现场已验证）。`Connections of` 和 `Followers of` 尤其无可替代：它们把「某个已知人物的社交网络」变成可检索的候选源，任何通用爬虫都拿不到这层关系数据。

**能拿到** —— 精度大幅提升的候选池。同样的目标数量，筛选后的候选池匹配率远高于纯关键词。

| 算子 | 状态 | 说明 |
|---|---|---|
| `search.apply@1` | ✅ | 现仅支持 keyword / title / location |
| `search.apply-filters@1` | ➕ | 承载 `All filters` 全部受控维度 |

**为什么这是最高优先级** —— 现有 `search.apply@1` 只有三个输入，候选池质量的天花板在这里。不补这个，后面所有精读都是在低质量候选上做无用功。**这是投入产出比最高的一个缺口。**

**留痕** —— R2。搜索写入搜索历史并影响推荐（地图 §8.2）。

**停止条件** —— 筛选组合返回 0 结果时不自动放宽条件重试。放宽是策略决策，交给战役层显式降级（§4.4）。

### 3.2 能力面 B：公司 People 聚合

**独有在哪** —— 公司页 People 标签提供关联成员数、`Where they live`、`Where they studied`、`What they do` 三类聚合及人数，并支持按 title / keyword / school 搜索员工（地图 §3、§5.7，现场已验证 E3）。

这是 LinkedIn 最难被替代的能力，没有之一。它等于**一家公司的组织画像**：不进入任何个人资料，就能知道这家公司有多少人、职能怎么分布、集中在哪些地区。企业官网、工商数据、第三方名录都给不了这个。

**能拿到**

| 字段 | 强度 | 用途 |
|---|---|---|
| `associatedMemberCount` | E3 | 公司规模的活体信号，比工商注册人数真实 |
| `whatTheyDo` 分类与人数 | E3 | 判断这家公司有没有独立采购职能 |
| `whereTheyLive` | E3 | 判断决策地在总部还是区域 |
| `whereTheyStudied` | E3 | 破冰话题储备 |
| `employeeCard` 列表 | E3 | 候选人来源，逐个过范围门 |
| `employeeSearchQuery` | E3 | 按 title 直接定位采购职能 |

**关键用法** —— 先读聚合，再决定要不要下钻。`whatTheyDo` 里没有采购/供应链相关分类的公司，直接跳过，不浪费精读预算。这一步把「公司是否值得投入」的判断成本压到一次页面读取。

| 算子 | 状态 |
|---|---|
| `company.enter@1` | ✅ |
| `company.read-overview@1` | ✅ |
| `company.enter-people@1` | ➕ |
| `company.read-people-aggregate@1` | ➕ |
| `company.search-employees@1` | ➕ |
| `company.read-employee-cards@1` | ➕ |

**留痕** —— R0 读聚合；R2 搜员工（写搜索历史）。

**边界** —— 聚合是公司级快照，带 `observedAt`。不从 `whereTheyLive` 推断公司办公地点，不从 `whereTheyStudied` 推断招聘规则（地图 §5.7）。员工卡必须逐个过范围门和身份去重，不能因为出现在同一列表就认定同事关系成立。

### 3.3 能力面 C：动态情报（Activity / Posts 搜索）

**独有在哪** —— 地图 §7 列为四大差异化优势之首。Posts 搜索支持按 `From member`、`From company`、`Mentioning member`、`Mentioning company`、`Author industry`、`Author company`、`Date posted`、`Content type` 反查公开内容（地图 §3.2，现场已验证）。

价值不在内容本身，在**时机**。一个人三个月前发过「我们正在为新产线寻找供应商」，这是任何静态数据库都没有的意图信号。`Date posted` 的 `Past 24 hours / week / month` 让意图信号可以按新鲜度过滤。

**能拿到**

| 字段 | 强度 | 用途 |
|---|---|---|
| `activityBody` | E3 | 意图信号原文，存 excerpt/hash |
| `activityTime` | E3 | 新鲜度，与抓取时间分开记 |
| `activityAuthor` | E3 | **第三方作者必须新建 subject** |
| `interactionCounts` | E3 | 影响力快照，带 `observedAt` |
| `postsSearchFilters` | E3 | 查询元数据，**不写联系人主档** |

| 算子 | 状态 |
|---|---|
| `profile.open-activity@1` / `profile.read-activity@1` | ✅ |
| `search.apply-posts@1` | ➕ |
| `results.read-posts@1` | ➕ |

**留痕** —— R2。搜索写历史；**Follow / Like / Comment / Repost / Send 全部禁止**（地图 §8.3）。读取动态不等于可以互动。

**最容易出错的地方** —— 帖子正文提到的第三方、被 @ 的人，都不属于当前目标联系人（地图 §1.4 第 4 条）。同屏出现不等于同一 subject。

### 3.4 能力面 D：信任与新鲜度（About this member）

**独有在哪** —— `About this member` 提供 `Joined LinkedIn` 时间、联系方式更新新鲜度、头像更新新鲜度、`Verification`（地图 §5.3，现场已验证 E3，正例含教育邮箱验证与验证机构）。

这是**反垃圾线索的能力**。一个 2026 年注册、从未更新联系方式、无任何验证的账号，和一个 2011 年注册、近期更新过、有机构验证的账号，线索价值差一个数量级。别的数据源判断不了账号本身的真实性。

**能拿到**

| 字段 | 强度 | 边界 |
|---|---|---|
| `joinedMonthYear` | E3 | 账号历史，**不是任职时间** |
| `contactInfoUpdatedRecency` | E3 | 存页面原文，不换算精确日期 |
| `profilePhotoUpdatedRecency` | E3 | 同上 |
| `verificationPresent` | E3 | 显式有验证才写 `OBSERVED true` |
| `verificationInstitution` / `Method` / `MonthYear` | E3 | 不从验证方式推断真实邮箱 |
| `noVerificationShown` | E3 | 表述为「本次明确显示暂无验证」，**是时点事实，不等于永久 FALSE** |

| 算子 | 状态 |
|---|---|
| `profile.open-about-member@1` | ➕ |
| `profile.read-about-member@1` | ➕ |

**留痕** —— R0，只读。但要注意 `About this member` 在 `More` 菜单里，同菜单的 `Save to PDF` 是 R1（需人工批准）、`Send profile in a message` / `Report` / `Block` 是 R3（禁止）。算子必须精确定位菜单项，不能靠位置索引点击。

**用途边界** —— 只作 evidence-backed facts。不写公司 `confidence`，不把 verification 当作真实性的绝对保证（地图 §7）。

### 3.5 能力面 E：求职意向（Open to Work）

**独有在哪** —— `Job titles`、`Location types`、`Locations`、`Start date`、`Employment types`（地图 §5.6，现场已验证 E3）。

**对本 ICP 的实际用途有限，且敏感。** 一个挂着 Open to Work 的采购经理，意味着他很可能即将离职——**这是负面信号，不是机会**。花时间建立的关系会随他离职失效。

| 算子 | 状态 |
|---|---|
| `profile.read-open-to-work@1` | ➕ |

**处理方式** —— 只在精读阶段顺带读取，用于**降低**评分，不作为独立发现入口。

**硬边界** —— 敏感、目的限定。**不等于接受销售触达**（地图 §7）。`Share profile` 和 `Message` 禁止。不得用于任何招聘以外场景的推断，本 ICP 下只用于「该线索稳定性存疑」这一个判断。

### 3.6 能力面 F：服务供给（Services）

**独有在哪** —— provider、`Overview`、`Availability`、`Pricing`、`Services provided`、类别、`Similar providers`（地图 §5.6，现场已验证 E3）。

**对本 ICP 优先级最低。** Services 面向的是个人/机构提供专业服务的场景，与「找海外买家的采购决策人」目标不同。列出是为了攻略完整，不是为了现在实现。

| 算子 | 状态 |
|---|---|
| `profile.open-services@1` / `profile.read-services@1` | ➕（暂缓） |

**边界** —— `Request services` 是写操作，禁止。`Similar providers` 是推荐，不归入当前目标（地图 §5.6）。`pricingStatement` 现场可见 `contact for pricing` 这类文案，**不得据此推断价格**。

### 3.7 能力面 G：人物推荐扩展

**独有在哪** —— `People you may know`、`More profiles for you`、同公司/同学校推荐（地图 §3，E2）。

这是候选池的**免费增量**：已经在一个高价值目标的资料页上了，LinkedIn 主动告诉你「相似的人还有谁」。

| 算子 | 状态 |
|---|---|
| `results.read-recommendations@1` | ➕ |

**最危险的能力面。** 地图 §1.4 第 4 条专门点名：推荐卡人物**不得写入当前目标联系人**。必须分配新 subject ID 进入候选池，走完整的浅扫→评分→精读流程，不能因为「出现在目标的资料页上」就继承任何属性。

**建议** —— 实现顺序排在最后。收益是增量的，出错代价是数据污染。

---

## 4. 上层：采集战役

战役 = 能力面的有序组合 + 分支判断 + 停止条件。战役依赖 ICP，能力面不依赖。

### 4.1 战役一：种子公司 → 采购决策链（主推）

**为什么主推** —— 唯一一条充分利用能力面 B 的路径，也是 LinkedIn 最难被替代的能力。

```text
输入：目标公司名单（用户提供）或行业 + 地区

for 每家公司:
  company.enter@1                       进入公司页，确认身份
  company.read-overview@1               规模、行业、总部
  company.enter-people@1                进 People 标签
  company.read-people-aggregate@1       关联人数 / What they do / Where they live
        ↓
  ── 判断门 1：这家公司值不值得下钻？ ──
     · whatTheyDo 无采购/供应链/sourcing 相关分类 → 跳过，记 NOT_VISIBLE
     · associatedMemberCount 过小 → 降权，不一定跳过（中小企业采购可能兼任）
     · 通过 → 继续
        ↓
  company.search-employees@1            按采购职能 title 搜员工
  company.read-employee-cards@1         读卡片浅字段 → 候选池
        ↓
  ── 判断门 2：搜到人了吗？ ──
     · 0 结果 → 换 title 同义词重试一轮（见 §4.4），仍 0 则记录并跳过
     · 有结果 → 进入评分（§5）
        ↓
  高分候选进入精读序列（§4.5）
```

**停止条件** —— 公司名单耗尽 / 候选池达到精读容量 × 3 / 用户停止 / 任一阻断信号。

### 4.2 战役二：关键词人员搜索 → 精准职能

**何时用** —— 没有种子公司名单，只有行业和职能画像时。

```text
输入：职能关键词 + 行业 + 地区

search.apply@1                 基础三项
search.apply-filters@1         叠加 Industries / Current companies / Locations
                               本 ICP 下 Profile Languages 通常不设，避免误排除
        ↓
results.read@1                 读结果卡浅字段
results.next-page@1            翻页，受候选池上限约束
        ↓
评分（§5）→ 精读序列（§4.5）
```

**与战役一的关系** —— 互补不互斥。战役二发现的高分候选，其当前雇主可以反向喂给战役一作为种子公司，形成闭环。**这个回流是攻略的一个关键设计**：一个好的采购经理，他所在的公司大概率还有别的采购岗位。

### 4.3 战役三：Posts 反查 → 意图信号

**何时用** —— 追求时机而非覆盖面。产出量小，但线索温度最高。

```text
输入：行业关键词 / 采购意图词 / 目标公司名

search.apply-posts@1           Date posted = Past month（意图信号有时效）
                               Content type 通常不限
results.read-posts@1           读结果，提取作者与正文摘录
        ↓
  ── 判断门：作者是不是目标画像？ ──
     · 作者 headline 明显不符 → 丢弃，不进候选池
     · 符合或不确定 → 作者进候选池，正文摘录作为意图证据附加
        ↓
评分（§5，意图信号加权）→ 精读序列（§4.5）
```

**边界** —— 帖子正文提及的第三方不进候选池（地图 §1.4）。只有**作者**是候选。

### 4.4 降级与重试策略

筛选组合返回 0 结果时，**不自动放宽**。降级必须是显式的、有序的、可记录的：

| 顺序 | 放宽项 | 理由 |
|---|---|---|
| 1 | title 同义词扩展（procurement / sourcing / purchasing / supply chain / buyer） | 各国各企业叫法不同，这是术语问题不是范围问题 |
| 2 | 地区从城市放宽到国家 | 决策人常在总部而非工厂所在地 |
| 3 | 去掉 `Current companies` 限定 | 保留行业限定 |
| 4 | 停止 | 不再放宽。查不到就是查不到 |

每次降级写入查询元数据，与结果绑定。**不得静默放宽后把结果当作原始查询的产出。**

### 4.5 精读序列（三条战役共用）

```text
profile.enter-standard@1              进资料页，过范围门
profile.read-section@1(experience)    ← 最高优先，Present 判定的唯一依据
profile.open-section@1 + read(about)  职能与业务范围佐证
profile.open-about-member@1 + read    ➕ 账号可信度与新鲜度
profile.open-contact-info@1 + read    可见联系方式，不可见即 UNKNOWN
profile.read-open-to-work@1           ➕ 若可见，用于降权
profile.open-activity@1 + read        近期动态，受任务限额约束
        ↓
company.enter@1                       仅从明确 Present 的任职进入
company.read-overview@1
        ↓
evidence.commit@1                     逐人 commit，不攒批
contact.advance@1
```

**顺序不是随意的。** Experience 排第一，因为它是当前任职的唯一判据；如果读不到 Present 标记，这条线索的核心判据就缺失，后续读取的价值大幅下降——此时应提前结束该联系人的精读，把预算让给下一位。

---

## 5. 评分规则

评分分两轮，**决定精读顺序的那一轮只用浅字段**——搜索卡和员工卡上直接可见的内容（地图 §3）。为评分而精读是本末倒置。

### 5.1 初评：决定精读顺序

只用浅字段，在浅扫阶段结束后一次性完成排序。

| 维度 | 信号 | 权重方向 |
|---|---|---|
| 职能匹配 | headline / 职位摘要含采购、供应链、sourcing、procurement、purchasing、buyer | 强正 |
| 决策层级 | head / director / VP / manager / lead 等层级词 | 正 |
| 公司匹配 | 当前公司在目标行业或目标名单内 | 强正 |
| 地区匹配 | 地区在目标市场内 | 正 |
| 可达性 | 关系层级 `1st` > `2nd` > `3rd+` | 弱正 |
| 活跃度 | followers 数量、是否有近期动态 | 弱正 |
| 意图信号 | 战役三带入的正文摘录 | 强正 |

### 5.2 复评：精读后调整，不回头改顺序

精读阶段才可见的信号只用于调整该联系人的最终优先级，**不重排已经排定的精读队列**——否则队列会因为读到一半的数据反复抖动。

| 维度 | 信号 | 权重方向 |
|---|---|---|
| 当前任职确认 | Experience 有明确 `Present` 标记 | 强正；缺失则该线索核心判据不成立 |
| 账号可信度 | `About this member` 的 Joined 时间、更新新鲜度、Verification | 正 |
| 稳定性存疑 | `Open to Work` 可见 | **负** |

**规则不是模型。** 评分是确定性规则，权重写死在配置里，可解释、可复现、可调。不引入需要训练的排序模型——排序错了要能一眼看出为什么。

**分数不入库。** 评分是任务内的排序手段，是查询元数据，不是联系人事实，不写联系人主档（同地图对 `postsSearchFilters` 的处理原则）。

---

## 6. 算子缺口与实现顺序

按投入产出比排序。每个算子沿用 §7 协议，独立实现、独立测试、独立 commit。

| # | 算子 | 能力面 | 页面类型 | 理由 |
|---|---|---|---|---|
| 1 | `search.apply-filters@1` | A | SEARCH_RESULTS | ✅ 步骤 1–11 Edge 执行层已实现，并按 2026-09-03 真机 DOM 适配。候选池质量天花板。不补这个后面全是无用功 |
| 2 | `company.enter-people@1` | B | COMPANY → **COMPANY_PEOPLE**（新） | 主推战役的入口 |
| 3 | `company.read-people-aggregate@1` | B | COMPANY_PEOPLE | 一次读取完成公司级筛选 |
| 4 | `company.search-employees@1` | B | COMPANY_PEOPLE | 直接定位采购职能 |
| 5 | `company.read-employee-cards@1` | B | COMPANY_PEOPLE | 候选池来源 |
| 6 | `profile.open-about-member@1` | D | PROFILE → **ABOUT_MEMBER**（新） | 反垃圾线索 |
| 7 | `profile.read-about-member@1` | D | ABOUT_MEMBER | 同上 |
| 8 | `search.apply-posts@1` | C | AUTHENTICATED → **POSTS_SEARCH**（新） | 意图信号 |
| 9 | `results.read-posts@1` | C | POSTS_SEARCH | 同上 |
| 10 | `profile.read-open-to-work@1` | E | PROFILE | 降权用，顺带读取 |
| 11 | `results.read-recommendations@1` | G | PROFILE / SEARCH_RESULTS | 增量收益，污染风险高，排后 |
| 12 | `profile.open-services@1` / `read-services@1` | F | **SERVICES**（新） | 本 ICP 暂缓 |

需要新增的页面类型：`COMPANY_PEOPLE`、`ABOUT_MEMBER`、`POSTS_SEARCH`、`SERVICES`。现有 `PAGE_TYPES` 只有 `AUTHENTICATED`、`SEARCH_RESULTS`、`PROFILE`、`CONTACT_INFO`、`ACTIVITY`、`COMPANY`、`LOCAL_STATE` 七个。

`Open to Work` 与 `Featured` / `Interests` / `Causes` 在现场证据中位于资料页内，暂按 `PROFILE` 处理，实现时以实际锚点为准；若发现是独立视图再补页面类型。

### 6.1 已知的实现障碍

**URL 校验会拦住公司 People 页。** `operator-registry.mjs` 现有 `COMPANY_PATH_PATTERN = /^\/company\/[^/]+\/$/u`，只允许公司主页路径。People 标签是 `/company/<slug>/people/`，会被直接判为非法目标。

实现 `company.enter-people@1` 时必须同步放宽这个 pattern，且**只放宽到已知的受控子路径**，不能改成任意后缀通配——否则算子的目标白名单形同虚设。建议做法是新增一个独立的 `COMPANY_PEOPLE_PATH_PATTERN`，而不是放松原有的那个。

这类障碍在其余新算子上大概率同样存在（Posts 搜索、About this member 视图的 URL 或锚点形态）。**每个新算子的第一步都应先确认它的目标路径能否通过现有校验**，而不是写完解析逻辑才发现被拦。

---

## 7. 统一接口协议

**沿用现有协议，不另起炉灶。** `operator-registry.mjs` 的定义已经满足 Goal 对算子边界的全部要求。

```js
[id, allowedPageTypes, anchor, action, postcondition, inputSchema]
```

| 字段 | 含义 | 约束 |
|---|---|---|
| `id` | `domain.action@version`，小写点分 + 版本号，如 `company.enter@1` | 版本号是接口契约的一部分，改输出形状要升版本而不是原地改 |
| `allowedPageTypes` | 允许的页面类型 | 新页面类型须先注册进 `PAGE_TYPES` |
| `anchor` | 执行前必须出现的**唯一**页面锚点，全大写如 `COMPANY_OVERVIEW` | 匹配 `OPERATOR_KEY_PATTERN`（`/^[A-Z][A-Z0-9_.-]+$/u`）；锚点不唯一即 `*_NOT_UNIQUE` 阻断，不猜 |
| `action` | 唯一动作 | 命中 `WRITE_ACTION_NAMES` 直接 `WRITE_ACTION_FORBIDDEN` |
| `postcondition` | 成功后的页面状态或数据合同 | |
| `inputSchema` / `outputSchema` | 输入输出 | |
| `securityClass` | `READ` \| `NAVIGATE_READONLY` | 无第三种 |

返回统一为 `operatorResult({ status, page, observations, evidenceRefs, blockedReason })`，
`status ∈ { OK, BLOCKED, ... }`。

**扩展新算子只需三步**：在 `definitions` 数组加一行、在 `LABELS` 加中文名、在 `outputSchemaFor` 补输出校验。不改协议本身。

**载体无关。** 算子只声明「在什么页面、看到什么锚点、做什么唯一动作、产出什么」。至于这个动作由 Web 脚本、浏览器扩展、本地脚本还是 Electron 执行，是执行器的事。四个载体方案共用同一份算子定义——这正是先定协议再选载体的价值。

---

## 8. 硬边界

以下为禁止项，任何战役、任何降级策略都不得突破。与地图 §8 和 Goal 一致。

**绝对禁止的写操作** —— Connect、Follow、Message、Like、Comment、Repost、Send、Apply、Request services、Report、Block、邀请、接受/忽略邀请、编辑资料、改设置、任何发布动作。

**凭据与存储** —— 不接触密码、Cookie、CSRF Token、验证码、完整浏览器存储。登录、验证码、安全验证全部由用户本人完成。

**规避手段** —— 不用代理、指纹伪造、账号池、headless、随机鼠标轨迹、非官方 API。

**数据纪律**
- `UNKNOWN` 不得转 `FALSE`。页面未显示只能写样本级 `NOT_VISIBLE`。
- `Present` 是当前任职的唯一直接映射条件。
- 资料页陈述只能表述为「资料声明」，不表述为客观事实。
- 合成或推导的数据不得称为真实抓取结果。
- 当前登录账号与目标联系人永远分离。
- 推荐卡、帖子第三方、overlay 不得污染目标。

**需人工批准** —— `Save to PDF`（R1，扩大个人资料复制范围，默认禁用）。

**阻断即停** —— 登录失效、验证码、安全挑战、账号警告、限流、页面身份不一致、锚点不唯一、连续无进展，立即停止，不自动绕过、不无限重试。

---

## 9. 与地图的分工

| | 地图 | 攻略（本文） |
|---|---|---|
| 回答 | 界面上有什么、字段证据强度多少、落哪个库 | 按什么顺序拿、怎么判断够了、缺哪些算子 |
| 变更触发 | LinkedIn 界面改版、新增现场证据 | ICP 变化、算子实现进度、战役效果反馈 |
| 稳定性 | 高，改版才动 | 中，随实现推进持续修订 |

**地图是攻略的事实来源。** 攻略不得引入地图未记录的界面事实；发现新界面事实时，先更新地图并标注证据强度，再更新攻略。
