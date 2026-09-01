# LinkedIn 客户发现、资料与字段地图

> 证据截止：2026-09-01。现场证据来自真实 Microsoft Edge 已登录会话，由 Kimi WebBridge 操作并回传；本文不包含个人原始正文、联系方式或账号凭据。它是 Aivoya 内部研究资料，不是 LinkedIn 官方产品或官方信息架构。

可视地图见 [linkedin-interface-map.mmd](./linkedin-interface-map.mmd)。主图已从“顶栏菜单”收敛为“客户发现 → 点击头像 → 用户资料 → 深层子页 → 可采字段”；顶栏仅保留为次级附图。

## 1. 证据图例与方法限制

### 1.1 证据状态

| 状态 | 含义 | 使用边界 |
| --- | --- | --- |
| 现场已验证 | 2026-09-01 在真实 Edge 会话直接到达、看到或展开 | 只证明本轮账号、地区、语言与界面变体；字段仍可能因资料完整度而稀疏 |
| 官方资料补充 | 已归档的 [LinkedIn 官方界面入口参考](./linkedin-official-surface-reference.md) | 本轮样本未现场出现，不得升级为现场已验证；官方来源不能替代当前账号现场证据 |
| 待验证 | 现场证据和官方补充都未覆盖 | 保持未知，不补全、不猜测 |
| 只读但留痕 | 不主动发布内容，但可能改变搜索历史、推荐、访问记录、已读状态或学习进度 | 不等同于“无副作用”，自主流程默认禁用 |
| 禁止写操作 | 会对外发送、建立关系、互动、申请、请求、举报、屏蔽或修改账号状态 | 不进入自动化 allowlist |

### 1.2 字段证据强度

| 强度 | 定义 | 数据语义 |
| --- | --- | --- |
| E3 字段级观察 | 字段名和值在目标页面或明确详情页直接可见 | 可生成带 `sourceUrl`、`observedAt`、页面标题和摘录的 `OBSERVED` evidence |
| E2 结构级观察 | 卡片、标签、筛选项或模块已出现，但具体值因样本而异 | 证明界面能力，不证明任一联系人一定有该字段 |
| O1 官方补充 | 官方 Agent 说明资料可能存在，本轮样本未出现 | 先保留为 schema backlog；不得生成联系人事实 |
| E0 未见／未知 | 检查位置未显示，或证据不足 | 样本级可记 `NOT_VISIBLE`；联系人事实保持 `UNKNOWN`，不得写 `FALSE` |

### 1.3 方法限制

- 人员搜索结果实际从头像进入了至少 7 个采购、技术、创作者等代表性资料；后文匿名覆盖矩阵 A–I 汇总整个证据包中的角色与页面情境，不代表互不重复的自然人数。
- Computer Use 因 `NODE_REPL_TRUSTED_SERVICES` 配置未能启动，因此没有第二套桌面视觉工具做独立交叉验证；现场结论以 Kimi WebBridge 的点击日志、页面快照与真实 Edge 会话为准。
- 页面可能受账号权限、地区、语言、A/B 实验和资料完整度影响。字段缺失只能表述为 `NOT_VISIBLE` 或 `UNKNOWN`。
- 同一资料可能出现 `/in/<publicId>/<locale>/` 或 `?locale=<locale>`。`publicId` 是去重键；规范化 URL 与语言版本不能拆成不同联系人。`observedLocale`、页面语言和证据语言进入证据元数据。

本文件把主线程证据归档为：F01–F18（首轮现场证据）、F19（Posts 搜索筛选）、F20（locale／URL 规范化）、F21（匿名角色覆盖矩阵）、F22（目标归属范围门）；O01 对应 [LinkedIn 官方界面入口参考](./linkedin-official-surface-reference.md)。所有现场包日期均为 2026-09-01。

### 1.4 目标归属范围门

现场 snapshot 会混入右侧推荐、消息浮层、广告、页脚和浏览器扩展控件。任何字段进入目标联系人前必须同时满足：

1. 来源位于目标 profile URL 对应的 `main`／Primary content，或目标资料的明确 detail 子页。
2. `publicId`、页面标题、资料顶部姓名三方一致。
3. 排除 `nav`、`aside`、`footer`、Messaging overlay、广告、公司／页面推荐和扩展注入层；AIX 下载控件等扩展元素一律忽略。
4. 帖子正文提及的第三方、`More profiles for you`、`People you may know`、同公司／同学校推荐卡人物，不得写入当前目标联系人。
5. 跨人物或跨页面证据必须分配新的 subject ID，不能靠邻近 DOM 或同屏出现关系归属。

## 2. 客户发现主路径

```text
客户发现入口
├─ 人员搜索结果卡与 People 筛选
├─ 公司页 → People
├─ Feed 作者与人物推荐
├─ Posts 动态搜索
└─ Services 搜索
      ↓
点击头像／个人资料链接
      ↓
范围门：publicId + 页面标题 + 资料顶部姓名一致
      ↓
用户资料顶部
      ↓
Contact info／About this member／Open to Work／About／Activity／Experience／Education／Skills／Interests／Causes／Featured／Services
      ↓
字段级 evidence → Raw Evidence／CandidateFact → 适配层投影联系人合同或公司实体
```

点击头像和访问资料属于“只读但可能留痕”：访问可能进入 `Who viewed your profile`，不能描述成无副作用读取。

## 3. 发现入口映射

| 入口 | 现场到达与可见信息 | 下一层只读动作 | 留痕／写操作边界 | 证据 |
| --- | --- | --- | --- | --- |
| 人员搜索结果卡 | 头像、姓名、`3rd+` 等关系层级、headline、地区、当前职位／公司摘要、followers | 进入用户资料；切换 People 和关系、地区、公司筛选 | 搜索可能写历史／推荐；Connect、Follow、Message 禁止 | 现场已验证 E3 |
| 公司 People 页 | Intel 实测关联成员数；可按 title／keyword／school 搜员工；`Where they live`、`Where they studied`、`What they do` 聚合及人数；员工头像／职位列表 | 只读查看聚合、员工列表、进入资料 | 搜员工与访问资料可能留痕；任何连接或消息禁止 | 现场已验证 E3 |
| Feed 作者头像 | Feed 内容作者可进入资料 | 只读打开作者资料并过范围门 | Feed 的 Follow、Like、Comment、Repost、Send 禁止 | 现场已验证 E2 |
| 人物推荐 | `People you may know`、`More profiles for you`、同公司／同学校推荐 | 只读进入被选中的新 subject；不得把推荐人物混入当前目标 | 资料访问可能留痕；Connect、Follow、Message 禁止 | 现场已验证 E2 |
| Posts 动态搜索 | 可按目标人、目标公司、行业反查公开内容、招聘信号、活动与观点 | 只读查看结果、内容详情、作者资料 | 搜索写历史／推荐信号；Follow、Like、Comment、Repost、Send 禁止 | 现场已验证 E3 |
| Services 搜索 | 同一结果可出现服务页和个人资料两条链接 | 只读进入 provider 资料或服务页 | `Request services`、Message 禁止 | 现场已验证 E3 |
| 公司页标签 | `Home`、`About`、`Posts`、`Products`、`Jobs`、`Life`、`People`；People 是客户发现重点 | 只读切换标签与查看公司证据 | Follow、互动、申请、管理公司页等写操作禁止 | 现场已验证 E2 |

### 3.1 People 搜索筛选

快捷筛选现场已验证：

- `People`、`1st`、`2nd`、`3rd+`、`Locations`、`Current companies`、`All filters`。

`All filters` 现场已验证包含：

| 维度 | 可见项 |
| --- | --- |
| 关系 | `Connections`、`Connections of`、`Followers of` |
| 组织 | `Current companies`、`Past companies`、`Schools`、`Industries` |
| 地理与语言 | `Locations`、`Profile Languages` |
| 意向与服务 | `Open to volunteering`、`Service categories` |
| 关键词 | `First name`、`Last name`、`Title`、`Company`、`School` |

`Profile Languages` 是搜索筛选维度，不等同于资料页的 Languages 模块，也不能用于创建不同语言版本的重复联系人。

### 3.2 Posts 搜索筛选

快捷筛选现场已验证：`Sort by`、`Date posted`、`Content type`、`From member`、`All filters`。

| 维度 | 现场可见值 |
| --- | --- |
| Sort by | `Top Match`、`Latest` |
| Date posted | `Past 24 hours`、`Past week`、`Past month` |
| Content type | `Videos`、`Images`、`Job posts`、`Live videos`、`Documents` |
| 来源主体 | `From member`、`From company` |
| Posted by | `Me`、`1st connections`、`People you follow` |
| 提及对象 | `Mentioning member`、`Mentioning company` |
| 作者属性 | `Author industry`、`Author company` |
| Author Keywords | `Title` |

这些筛选是查询元数据，不是联系人字段。若保存研究结果，应与查询时间、查询主体和结果 evidence 绑定，不写入联系人主档。

## 4. 客户资料信息树

```text
用户资料
├─ 顶部身份
│  ├─ 头像、背景图、姓名、headline、location
│  ├─ relationship degree、followers、connections
│  ├─ 当前公司按钮、学校按钮、verified badge、Open to Work
│  └─ Contact info、Follow、Connect、Message、More
├─ 联系与信任
│  ├─ Contact info：profile URL；个别 Website；其余字段按可见性记录
│  └─ About this member：Joined、联系方式／头像更新新鲜度、Verifications
├─ 求职意向
│  └─ Open to Work：Job titles、Location types、Locations、Start date、Employment types
├─ 职业与能力
│  ├─ About：自由文本摘要、Top skills
│  ├─ Experience：多段职位、公司、日期、职责、成果、技能
│  ├─ Education：学校、degree、field、日期、grade、activities、技能
│  └─ Skills：分类、技能列表、关联工作经历
├─ 动态与兴趣
│  ├─ Activity／All activity：Posts、Comments、Reactions、Images 等
│  ├─ Featured：帖子／文章等精选卡
│  ├─ Interests：Top Voices、Companies、Groups、Newsletters、Schools
│  └─ Causes：兴趣议题
└─ 服务供给
   └─ Services：Overview、Availability、Pricing、Services provided、类别、Similar providers
```

## 5. 字段证据强度与数据库建议

### 5.1 先明确数据边界

- 当前 board DTO（`fullName`、`title`、`companyName`、`linkedinUrl`、`sourceUrl`、`collectedAt` 等）只是监控投影，**不等于 canonical 单表**。
- canonical PostgreSQL 的 `Lead` 是公司级实体：`displayName`、`legalName`、`companyRoles`、domain、location 等；不得把个人姓名、个人简介或个人履历写进公司 `Lead`。
- 个人联系人投影应对齐 `lieyingNormalizedContact`：`contactId`、`providerContactId`、`displayName`、`title`、受控 `role`、`employerState`、`employerCompanyId/domain`、`channels`、`evidenceIds`、`warnings`；以及 `zhiyinCanonicalContactSource`：`fullName`、`title`、`employmentDomainMatch`、email、phone、`linkedinUrl`、email verification、`verifiedAt`、`sourceCount`。
- `role` 是受控业务分类，不是 LinkedIn 页面原始字段；不得直接把 headline／title 当成 role，必须经过单独规则与 evidence。
- `LeadExternalIdentity(provider, externalId)` 可承接外部身份，`LeadContactPoint` 可承接 `LINKEDIN`／`EMAIL`／`PHONE`／`WEBSITE` 渠道；但需先扩展 LinkedIn provider／适配合同，并且 profile URL 可见不等于身份或渠道已验证。
- About、完整 Experience／Education／Skills／Activity／OpenToWork／AccountHistory／Verification／Services 等丰富字段先进入 `BuyerDiscoveryRawEvidence.payload`，再按需生成 `BuyerDiscoveryCandidateFact` 与 evidence links；只有公司级且完成实体解析的事实才投影 `LeadSource.metadata`／`LeadEvidence` 或公司 `Lead`。

落位缩写：

| 缩写 | 含义 |
| --- | --- |
| CONTACT | Lieying／Zhiyin 个人联系人合同，经证据闭包和适配层投影 |
| IDENTITY | `LeadExternalIdentity`，仅在 LinkedIn provider 合同就绪后写入 |
| CHANNEL | 联系人 channels／`LeadContactPoint`；可见地址默认未验证 |
| RAW | `BuyerDiscoveryRawEvidence.payload` + CandidateFact／evidence links |
| COMPANY | 仅公司级事实且公司实体已解析时写 `Lead`／`LeadSource`／`LeadEvidence` |
| NO_WRITE | 不入库或需另行批准 |

### 5.2 身份、顶部卡与渠道

| 字段 | 现场来源 | 强度 | 建议落位 | 准确性边界 |
| --- | --- | --- | --- | --- |
| `publicId` | profile URL／规范化 URL | E3 | RAW；适配为 `providerContactId`；provider 支持后可进 IDENTITY | 人员去重主键；语言版本不能生成新联系人 |
| `profileUrl` | 顶部页、Contact info、搜索卡 | E3 | RAW + CONTACT `linkedinUrl`／CHANNEL `linkedin` | 规范化为 `/in/<publicId>/`，去 locale／tracking；保留原始 `sourceUrl`；不得仅凭 URL 标 verified |
| `observedLocale` | URL locale 与页面语言 | E3 | RAW metadata | 页面可中英混合；证据语言单独记录 |
| `fullName` | 资料顶部姓名 | E3 | CONTACT `displayName/fullName` | 必须通过范围门；推荐卡人物不得覆盖 |
| `avatar` | 资料顶部／搜索卡 | E3 | RAW；确有业务需要才存本地字节 | 不保存会过期 CDN URL；不是身份唯一键 |
| `backgroundImage` | 资料顶部 | E3 | RAW 或 NO_WRITE | 默认不进入联系人主档 |
| `headline` | 资料顶部／搜索卡 | E3 | RAW；可投影 CONTACT `title` 前需语义拆分 | headline 不必等于职位，不直接覆盖 title |
| `location` | 资料顶部／搜索卡 | E3 | RAW；适配层可投影联系人位置扩展 | 不写公司 `Lead.location`，除非证据明确为公司地址 |
| `relationshipDegree` | 搜索卡／资料顶部 | E3 | RAW snapshot | 易变化，不作为稳定身份属性 |
| `followers` | 搜索卡／资料顶部 | E3 | RAW snapshot | 带 `observedAt`；不是静态计数 |
| `connections` | 资料顶部 | E3 | RAW snapshot | 带 `observedAt`；可能只显示阈值／区间 |
| `currentTitle` | 搜索摘要／Experience | E3 | RAW → CONTACT `title` | 以明确 Experience 为强证据；headline 仅辅助 |
| `currentCompany` | 公司按钮／Experience | E3 | RAW；公司解析后投影 `employerCompanyId/domain` | 只有明确 `Present/至今` 才算 CURRENT；不写 `Lead.companyRoles` |
| `schoolSummary` | 顶部学校按钮 | E2 | RAW | 进入 Education 事实前需详情证据 |
| `verifiedBadge` | 资料顶部 | E3 | RAW CandidateFact | 不写公司 `Lead.confidence` |
| `openToWorkVisible` | 资料顶部／详情 | E3 | RAW，敏感且用途受限 | 不作为公开可触达许可 |
| `website` | Contact info 个别样本 | E3 | RAW + CHANNEL `website`，默认 `verified=false` | 可见不等于归属或可达性已验证 |
| `email` | Contact info 本轮未见 | E0 | 不生成值；CONTACT 保持 UNKNOWN | `NOT_VISIBLE` 仅描述样本／时点，不写 FALSE |
| `phone` | Contact info 本轮未见 | E0 | 不生成值；CONTACT 保持 UNKNOWN | 同上 |
| `birthday` | Contact info 本轮未见 | E0 | NO_WRITE | 敏感且非当前 B2B 最小必要字段 |
| `address` | Contact info 本轮未见 | E0 | NO_WRITE | 不从 location 推断地址 |

### 5.3 信任与新鲜度

| 字段 | 现场来源 | 强度 | 建议落位 | 准确性边界 |
| --- | --- | --- | --- | --- |
| `joinedMonthYear` | About this member | E3 | RAW CandidateFact | LinkedIn 账号历史，不是任职时间 |
| `contactInfoUpdatedRecency` | About this member | E3 | RAW CandidateFact | 保存页面原文与观察时间，不强行换算精确日期 |
| `profilePhotoUpdatedRecency` | About this member | E3 | RAW CandidateFact | 同上 |
| `verificationPresent` | About this member | E3 | RAW CandidateFact | 显式有验证才 OBSERVED true |
| `verificationInstitution` | Verification 详情 | E3 | RAW | 正例出现 `University of Melbourne` |
| `verificationMethod` | Verification 详情 | E3 | RAW | 正例显示 educational email；不推断真实邮箱 |
| `verificationMonthYear` | Verification 详情 | E3 | RAW | 保留月份年份粒度 |
| `noVerificationShown` | About this member 反例 | E3 | RAW CandidateFact，值应表达“本次明确显示暂无 verification” | 是时点事实，不等同永久 FALSE |

### 5.4 About、Experience、Education 与 Skills

| 字段 | 现场来源 | 强度 | 建议落位 | 准确性边界 |
| --- | --- | --- | --- | --- |
| `aboutText` | About | E3 | RAW | 不塞 CONTACT title 或公司 description |
| `topSkills` | About | E3 | RAW | 数组结构先保留 evidence，不压扁成字符串 |
| `experienceTitle` | Experience 主卡／`/details/experience/` | E3 | RAW；CURRENT 记录可辅助 CONTACT `title` | 多段任职分别建事实 |
| `experienceCompany` | Experience | E3 | RAW；完成公司解析后关联 employer/company | 名称相同不等于同一公司实体 |
| `employmentType` | Experience | E3 | RAW | 不从 title 猜测 |
| `experienceStart` | Experience | E3 | RAW | 保留页面粒度 |
| `experienceEnd` | Experience | E3 | RAW | 空值不自动等于 Present |
| `presentMarker` | Experience | E3 | RAW CandidateFact | 只有明确 `Present/至今` 才映射 CURRENT |
| `experienceDuration` | Experience | E3 | RAW | 页面显示值与日期推导值分开 |
| `experienceLocation` | Experience | E3 | RAW | 不覆盖联系人或公司主位置 |
| `workplaceType` | Experience | E3 | RAW | 例如 on-site／hybrid；按原文保存 |
| `responsibilityDescription` | Experience | E3 | RAW | 长文本保留 excerpt/hash，不塞公司 Lead |
| `quantifiedAchievement` | Experience | E3 | RAW CandidateFact | 保留上下文，不脱离职责段落使用数字 |
| `experienceSkills` | Experience | E3 | RAW + skill-to-experience link backlog | 当前无专用关系表 |
| `educationSchool` | Education | E3 | RAW | 学校实体解析另行处理 |
| `degree` | Education | E3 | RAW | 缺失保持 UNKNOWN |
| `fieldOfStudy` | Education | E3 | RAW | 同上 |
| `educationStart` | Education | E3 | RAW | 保留页面粒度 |
| `educationEnd` | Education | E3 | RAW | 同上 |
| `grade` | Education | E3 | RAW，敏感最小化 | 仅明确业务需要时投影 |
| `activitiesSocieties` | Education | E3 | RAW | 不用于未经批准的敏感推断 |
| `educationSkills` | Education | E3 | RAW | 当前无专用关系表 |
| `skillCategory` | Skills | E2 | RAW | 现场标签含 All／Industry Knowledge／Tools & Technologies |
| `skillName` | Skills 主卡／`/details/skills/` | E3 | RAW | 现场样本可显示 Skills(3)／Skills(24)，数量不是固定上限 |
| `skillLinkedExperience` | Skills 详情 | E3 | RAW relationship | 需要保留关联哪段工作 |

同一资料可有两段同时标记 `Present`。不得强制只保留一个当前雇主；应先保存多段 RAW employment facts，再由联系人合同的单 employer 投影策略或人工规则处理，并在 `warnings` 记录信息损失风险。

### 5.5 Activity、Featured、Interests 与 Causes

| 字段 | 现场来源 | 强度 | 建议落位 | 准确性边界 |
| --- | --- | --- | --- | --- |
| `activityTab` | All activity | E2 | RAW | 不同用户出现 Posts／Comments／Reactions／Images 等 |
| `activityAuthor` | Activity 内容卡 | E3 | RAW | 第三方作者必须新建 subject，不归入目标联系人 |
| `activityTime` | Activity 内容卡 | E3 | RAW | 与抓取时间分开 |
| `activityBody` | Activity 内容卡 | E3 | RAW | 长文本最小化，保存 hash／excerpt 优先 |
| `activityMedia` | Activity 内容卡 | E3 | RAW | 媒体存在与资产 URL 分开；不默认下载 |
| `activityExternalLink` | Activity 内容卡 | E3 | RAW | 外链需独立来源边界 |
| `activityTags` | Activity 内容卡 | E3 | RAW | 不从标签推断关系或意向 |
| `interactionCounts` | Activity 内容卡 | E3 | RAW snapshot | 动态计数必须带 `observedAt` |
| `featuredType` | Featured | E2 | RAW | 现场出现帖子／文章卡；与 Activity 去重需按内容 ID／URL |
| `featuredContent` | Featured | E3 | RAW | Newsletter／视频／证书分享可能与 Activity 交叉 |
| `interestCategory` | Interests | E2 | RAW | Top Voices／Companies／Groups／Newsletters／Schools |
| `interestTarget` | Interests | E3 | RAW | 可含关注对象、headline／行业、followers |
| `causeTopic` | Causes | E3 | RAW，敏感最小化 | 不用于敏感属性推断 |
| `postsSearchFilters` | Posts 搜索 | E3 | RAW query metadata | 只描述发现查询，不写联系人主档 |

### 5.6 Open to Work 与 Services

| 字段 | 现场来源 | 强度 | 建议落位 | 准确性边界 |
| --- | --- | --- | --- | --- |
| `desiredJobTitles` | Open to Work 详情 | E3 | RAW CandidateFact，敏感用途受限 | 不等于接受销售触达 |
| `desiredLocationTypes` | Open to Work | E3 | RAW | 现场值如 On-site／Hybrid，按原文保存 |
| `desiredLocations` | Open to Work | E3 | RAW | 不覆盖当前 location |
| `desiredStartDate` | Open to Work | E3 | RAW | 保留页面语义，不自行换算 |
| `desiredEmploymentTypes` | Open to Work | E3 | RAW | 多值保留 |
| `serviceProvider` | Services 页 | E3 | RAW；若与联系人关联须过范围门 | provider 与公司不默认同一实体 |
| `serviceOverview` | Services 页 | E3 | RAW | 不塞 CONTACT about 或公司 description |
| `availabilityMode` | Services 页 | E3 | RAW | remote／in person 等按原文保存 |
| `availabilityLocation` | Services 页 | E3 | RAW | 与个人 location 分开 |
| `pricingStatement` | Services 页 | E3 | RAW | 现场可见 `contact for pricing`，不得推断价格 |
| `servicesProvided` | Services 页 | E3 | RAW | 多服务类别保留数组及 evidence |
| `serviceCategories` | Services 页 | E3 | RAW | 作为服务分类，不映射公司 `companyRoles` |
| `similarProviders` | Services 页 | E2 | RAW discovery edges | 推荐 provider 不得写入当前目标联系人 |

### 5.7 公司 People 与发现聚合

| 字段 | 现场来源 | 强度 | 建议落位 | 准确性边界 |
| --- | --- | --- | --- | --- |
| `associatedMemberCount` | 公司 People | E3 | RAW company snapshot；实体解析后可作 COMPANY evidence | 动态人数带 `observedAt` |
| `employeeSearchQuery` | 公司 People | E3 | RAW query metadata | title／keyword／school 是查询，不是公司事实 |
| `whereTheyLive` | 公司 People 聚合 | E3 | RAW aggregate | 不推断公司办公地点 |
| `whereTheyStudied` | 公司 People 聚合 | E3 | RAW aggregate | 不推断公司招聘规则 |
| `whatTheyDo` | 公司 People 聚合 | E3 | RAW aggregate | 保留分类和人数 |
| `employeeCard` | 公司 People 列表 | E3 | 新 subject RAW evidence | 必须逐员工过范围门和身份去重 |

## 6. 现场覆盖矩阵（匿名化）

矩阵只证明字段可选且稀疏，不保存个人原始内容或联系方式。

| 角色 | 现场覆盖模块 | 关键覆盖 | 结论 |
| --- | --- | --- | --- |
| A 采购负责人 | About、Top Skills、Activity、Experience、Contact info、About this member | Experience 4 段；联系方式仅 profile URL；账号历史可见 | 联系字段稀疏，履历与账号历史可独立存在 |
| B 电子制造销售 | About、Experience、Education、Skills、Interests | 职业、教育、技能、兴趣均有结构 | 不代表 Activity／Contact info 必有值 |
| C 采购兼销售 | Activity、Experience、Interests | 两段 Experience 同时 `Present` | 当前任职必须支持并行，不可强制单值 |
| D 采购产品经理 | About、Activity、Experience、Education、Skills、Interests | 多模块同时出现 | 可做较完整画像，但仍需逐字段 evidence |
| E 采购顾问 | Experience、Education、Skills、Interests | Education 含 grade／activities；Skills(24)；出现语言版 URL | locale 不能导致联系人重复 |
| F 开放求职 | Experience、Education、Interests、Causes、Open to Work、Contact info、About this member | Website、求职偏好、账号历史 | 求职与 Causes 属敏感信号，需用途限制 |
| G 工业 AI 架构师 | About、Activity、About this member | Activity 含 Posts／Comments／Images；教育邮箱 Verification；账号历史 | 信任与动态情报是独立强信号 |
| H 创作者 | About、Featured、Activity、Education、Newsletter | Featured 与 Activity／Newsletter 交叉 | 内容需按内容 ID／URL 去重 |
| I 服务提供者 | Services | Overview、Availability、Pricing、Categories | 服务供给是独立数据域，不等于公司或联系人基础字段 |

## 7. LinkedIn 的四类差异化优势

| 优势 | 现场独有信号 | 客户研究用途 | 数据与风险处理 |
| --- | --- | --- | --- |
| 动态情报 | Activity、Featured、Posts 搜索、内容类型／时间／作者／公司筛选、互动计数 | 从目标人、目标公司和行业反查公开内容、招聘信号、活动与观点 | 保存时点快照与查询元数据；搜索留历史／推荐；禁止 Follow、Like、Comment、Repost、Send |
| 信任与新鲜度 | Joined LinkedIn、Contact info／头像更新新鲜度、教育邮箱等 Verification、明确无 verification 的反例 | 评估资料新鲜度与可核验线索，不只看静态姓名职位 | 只作 evidence-backed facts；不写公司 confidence，不把 verification 当真实性绝对保证 |
| 求职意向 | Open to Work 的职位、地点类型、地点、开始时间、雇佣类型 | 理解职业流动意向或人才供给 | 敏感、目的限定；不等于销售触达同意；Share profile／Message 禁止 |
| 服务供给 | provider、Overview、Availability、Pricing、Services provided、类别、Similar providers | 发现个人／机构可提供的专业服务与地域供给 | 独立 RAW 域；`Request services` 为写操作；推荐 provider 不归入当前目标 |

## 8. 风险分级与禁止操作

### 8.1 风险级别

| 级别 | 含义 | 例子 | 自动化策略 |
| --- | --- | --- | --- |
| R0 明确只读 | 只读取目标主内容，未观察到主动写操作 | 查看 About this member、资料详情、公司 People 聚合 | 仍受 `navigate`／`find_tab`／`snapshot` allowlist 和范围门限制 |
| R1 本地导出／隐私风险 | 未必改账号关系，但扩大数据复制范围 | `Save to PDF` | 必须人工明确批准；默认禁用 |
| R2 只读但留痕 | 页面访问可能更新隐性状态 | 搜索历史／推荐、profile view、Messaging 已读、课程学习进度 | 自主流程默认禁用；如确需使用必须记录 side effect |
| R3 对外或账号状态写入 | 建立关系、发送、互动、申请、请求、举报、屏蔽或修改 | Connect、Follow、Message、Like、Comment、Repost、Send、Apply、Request services、Report、Block | 禁止 |

### 8.2 隐性留痕

- 搜索可能进入搜索历史并影响推荐。
- 访问用户资料可能进入 `Who viewed your profile`。
- 打开 Messaging 入口或会话可能清除未查看状态或写入已读。
- 播放课程会写学习进度；“只看课程”不能视为零副作用。

### 8.3 明确禁止

- 资料顶部：Follow、Connect、Message。
- Open to Work：Share profile、Message。
- Activity／Feed／Featured：Follow、Like、Comment、Repost、Send，以及任何发布动作。
- Messages：发送、编辑、删除、回应、附件、已读／未读修改。
- Jobs：保存职位、设置提醒、申请、提交表单或附件。
- Services：`Request services`、Message。
- 关系与账户：邀请、接受／忽略邀请、关注／取消关注、编辑资料、切换设置。
- 企业服务：创建／管理企业资产、广告、职位、页面、付费或发布操作。

### 8.4 More 菜单实测分级

| 菜单项 | 分级 | 原因 |
| --- | --- | --- |
| About this member | R0 | 只读信任／新鲜度证据；可查看 |
| Save to PDF | R1 | 扩大个人资料复制范围，需人工批准 |
| Send profile in a message | R3 | 对外发送并写消息状态 |
| Report | R3 | 影响平台治理与目标账号状态 |
| Block | R3 | 改变双方关系和可见性 |

## 9. 官方补充但本轮未现场出现

| 资料模块 | 状态 | 处理规则 |
| --- | --- | --- |
| Licenses & certifications | 官方资料补充 O1 | 未现场出现；首次观察先写 RAW，不预建联系人事实 |
| Recommendations | 官方资料补充 O1 | 同上 |
| Courses | 官方资料补充 O1 | 资料模块未现场出现；全局 Courses 搜索已现场验证，两者不能混为一项 |
| Projects | 官方资料补充 O1 | 未现场出现 |
| Languages | 官方资料补充 O1 | 未现场出现；People 的 `Profile Languages` 筛选不证明该模块出现 |
| Volunteering | 官方资料补充 O1 | 未现场出现；`Open to volunteering` 筛选不证明资料值 |
| Honors | 官方资料补充 O1 | 未现场出现 |

## 10. 次级附图：顶栏与全局入口

| 区域 | 现场覆盖 | 主要只读用途 | 风险 |
| --- | --- | --- | --- |
| Home／Feed | Feed 与作者头像可见 | 动态发现、进入作者资料 | Feed 互动禁止；资料访问可能留痕 |
| 全局搜索 | 10 类：Jobs、Posts、People、Groups、Companies、Schools、Courses、Events、Products、Services | 跨实体发现 | 搜索历史／推荐留痕 |
| Jobs | 详情与筛选已现场验证 | 观察招聘信号 | 保存、提醒、申请禁止 |
| My Network | 入口已现场验证 | 关系网络发现 | 邀请、接受、忽略、关注等禁止 |
| Messaging | 入口已现场验证 | 仅在批准后读取必要状态 | 打开可能写已读；发送等禁止 |
| Notifications | 入口已现场验证 | 观察事件入口 | 打开可能改已读；互动禁止 |
| Me | 入口已现场验证 | 当前登录者资料，与目标联系人严格分离 | 编辑、设置、退出／切换等不自动操作 |
| For Business | 入口已现场验证 | 只读查看服务目录 | 管理、购买、广告、发布禁止 |
| Groups／Events／Newsletters | 全局入口已现场验证 | 公开内容与兴趣发现 | 加入、报名、订阅、互动均视为写操作 |

## 11. 收敛规则

1. `publicId` 负责联系人去重；规范化 `profileUrl`，把 `observedLocale` 和证据语言保留在 evidence，而不是联系人身份。
2. 字段必须过范围门并独立引用 evidence。snapshot 同屏不等于同一 subject。
3. `Present/至今` 是当前任职的唯一直接映射条件；没有明确标记就保持 UNKNOWN。
4. Email、phone、birthday、address 未见时只写样本级 `NOT_VISIBLE`，联系人事实保持 UNKNOWN。
5. 当前登录账号 `runtime.account` 与未来目标联系人永远分离；推荐卡、帖子第三方和 overlay 不得污染目标。
6. 先存 Raw Evidence，再生成 CandidateFact，最后才由适配层投影个人联系人合同或已解析的公司 Lead。
7. 不保存密码、Cookie、CSRF Token、验证码、完整浏览器存储或不必要的完整 Profile。
