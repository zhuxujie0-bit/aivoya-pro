# LinkedIn 官方界面入口参考

> 核对时间：2026-09-01。全部来源为 LinkedIn 官方帮助中心或官方产品页。本次未进入、点击或操作任何真实账号。

本文的中文名称是对官方英文界面语义的翻译；实际中文文案、顺序和可用性可能随语言、地区、账号类型、订阅和灰度发布变化。官方资料只能证明 LinkedIn 的公开说明，不能替代当前账号的现场验证。

## 状态分级

| 级别 | 定义 | 自动化原则 |
| --- | --- | --- |
| 只读 | 打开列表、详情或筛选，不主动发布、关注、连接、订阅或发送 | 只能在已审核的导航范围内执行 |
| 显式变更 | 会修改人脉、内容、消息、订阅、求职、管理或设置状态 | 默认禁止，不向自动化控制器暴露动作 |
| 隐性留痕 | 看似是浏览，但可能写入搜索历史、推荐信号、访问记录、已读或学习进度 | 必须在监控台单独标注，不得称为“无状态读取” |

## 普通会员主要入口

| 层级入口 | 能看到什么及只读下一层 | 会产生账号状态的操作 | 官方依据与变化 |
| --- | --- | --- | --- |
| 首页与动态 | 来自人脉、关注的人和公司、群组、Newsletter、活动及网络外推荐的帖子；可按相关性或时间排序。只读下一层包括帖子详情、评论、作者资料、公司页、Newsletter、群组和活动页 | 发帖；反应、评论、转发、私信分享；关注/取消关注；隐藏、不感兴趣、举报。发帖框“更多”还包含庆祝、招聘、投票、文档、找专家。滚动、停留和打开内容也会影响推荐 | [首页概览](https://www.linkedin.com/help/linkedin/answer/a523215)、[发帖入口和“更多”](https://www.linkedin.com/help/linkedin/answer/a518996)、[动态推荐及控制项](https://www.linkedin.com/help/linkedin/answer/a1339724)、[反应的可见影响](https://www.linkedin.com/help/linkedin/answer/a522684/) |
| 全局搜索 | 顶部搜索栏可进入人员、帖子、职位、公司、群组、活动、学校、服务、课程、产品共 10 类结果；选定类别后显示常用筛选及“查看全部筛选” | 搜索会进入最近搜索记录并参与个性化；结果卡中的关注、连接、消息等会产生显式状态。打开人员资料还可能产生资料访问记录 | [LinkedIn 搜索](https://www.linkedin.com/help/linkedin/answer/a523136)、[免费与付费搜索差异](https://www.linkedin.com/help/linkedin/answer/a520842/) |
| 我的人脉 | 连接、邀请、联系人、群组、活动、主页、Newsletter、可能认识的人和推荐关注来源；可从“管理我的人脉”继续进入各列表 | 连接、接受/忽略邀请、撤回邀请、移除连接、关注/取消关注、请求加入群组、参加活动、订阅 Newsletter | [顶部导航说明](https://www.linkedin.com/help/linkedin/answer/a525089)、[连接与邀请](https://www.linkedin.com/help/linkedin/answer/a553179)、[查看连接](https://www.linkedin.com/help/linkedin/answer/a566261/) |
| 职位 | 职位搜索、推荐职位、职位详情、公司页、职位追踪器、偏好和职位提醒；追踪器包含已保存、进行中、已申请、面试、归档等阶段 | 保存、取消保存、创建/关闭提醒、申请、修改追踪阶段、归档；部分申请会跳到雇主网站。发布职位和管理职位属于招聘方操作 | [职位查找](https://www.linkedin.com/help/linkedin/answer/a509393)、[职位追踪器](https://www.linkedin.com/help/linkedin/answer/a8684146)、[保存职位的“更多”菜单](https://www.linkedin.com/help/linkedin/answer/a513247/)、[职位提醒](https://www.linkedin.com/help/linkedin/answer/a508396/) |
| 消息 | 收件箱类别：重点、其他、已归档、垃圾信息；筛选包括职位、未读、我的连接、星标、站内信。可搜索关键词或收件人。“更多”可进入批量管理和已拒绝的消息请求 | 点击消息图标会清除“未查看”数字；打开未读会话会写已读状态，若双方开启回执，发送方可见。发送消息、接受消息请求、星标、归档、删除、标记已读/未读、静音均会改变状态 | [消息分类和筛选](https://www.linkedin.com/help/linkedin/answer/a542831/)、[消息状态](https://www.linkedin.com/help/linkedin/answer/a569649/)、[已读回执](https://www.linkedin.com/help/linkedin/answer/a567370/)、[批量管理](https://www.linkedin.com/help/linkedin/answer/a549532/)、[消息请求](https://www.linkedin.com/help/linkedin/answer/a552485/) |
| 通知 | 关于本人内容、人脉动态、职位机会、文章新闻、活动等更新；左侧可进入通知设置 | 单条“更多”中的删除、关闭此类通知；设置页中的渠道和类别开关 | [通知概览](https://www.linkedin.com/help/linkedin/answer/a1341821/)、[管理单条通知](https://www.linkedin.com/help/linkedin/answer/a597801/)、[通知设置](https://www.linkedin.com/help/linkedin/answer/a523272/) |
| “我”菜单 | 查看/编辑资料、设置与隐私、帮助中心；“管理”区域可进入自己管理的公司主页；“帖子与活动”可进入本人内容；设置内还有语言、订阅和会话安全 | 编辑资料、隐私开关、语言、订阅、管理公司主页、退出登录 | [导航栏“我”菜单](https://www.linkedin.com/help/linkedin/answer/a525089/)、[资料入口](https://www.linkedin.com/help/linkedin/answer/a564064/)、[语言设置](https://www.linkedin.com/help/linkedin/answer/a521833/)、[帖子与活动](https://www.linkedin.com/help/linkedin/answer/a515989/)、[退出登录](https://www.linkedin.com/help/linkedin/answer/a1335211/) |
| 个人资料与活动 | 资料页可见简介、当前职位、教育、所在地、行业、联系方式、关于、经历、证书、技能、推荐、课程、项目、语言等。活动区的“查看全部”可查看帖子、评论、文章和资料活动 | 访问他人资料可能被对方的“谁看过我的资料”记录或通知；关注、连接、消息、站内信、编辑资料均会改状态。资料页“更多”可能出现连接、关注、消息、个性化邀请、分享资料、联系方式、举报/屏蔽、关于此资料 | [资料字段](https://www.linkedin.com/help/linkedin/answer/a564064/)、[活动区](https://www.linkedin.com/help/linkedin/answer/a546122/)、[资料访问可见性](https://www.linkedin.com/help/linkedin/answer/a568195/)、[“更多”中的连接](https://www.linkedin.com/help/linkedin/answer/a523224/)、[举报/屏蔽](https://www.linkedin.com/help/linkedin/answer/a1338373/) |
| 公司主页与 People/员工 | 公司品牌、简介、网站、行业、规模、动态、People/员工、职位；还可能有附属主页、展示主页、产品、可选的文化页、学校校友、股票信息和付费公司洞察。People/员工是进入当前员工资料和人脉关系的重要下一层 | 关注、消息主页、申请职位、反应/评论/转发主页内容。若开启主页访问可见性，管理员可能看见访问记录。管理员视图和部分标签仅对有权限者开放 | [普通成员可见功能](https://www.linkedin.com/help/linkedin/answer/a564078/)、[主页基本信息](https://www.linkedin.com/help/linkedin/answer/a540854/)、[查找组织主页](https://www.linkedin.com/help/linkedin/answer/a541944/)、[主页访问可见性](https://www.linkedin.com/help/linkedin/answer/a6284540/) |
| 群组 | 从首页左栏、全局搜索“群组”、企业服务菜单或资料“兴趣”进入。群组首页可看简介、规则、动态和成员；群组管理页有“我的群组”“已请求”，移动端还明确有“发现” | 请求加入、接受邀请、退出、发帖、反应、评论、邀请成员、向同群成员发消息请求。公开、私有可搜索、私有不公开三类的可见范围不同 | [进入自己的群组](https://www.linkedin.com/help/linkedin/answer/a566460/)、[查找和加入](https://www.linkedin.com/help/linkedin/answer/a544795/)、[群组发帖](https://www.linkedin.com/help/linkedin/answer/a539929/) |
| 活动 | 可从搜索“活动”、活动首页、我的人脉“发现”和公司主页活动区进入。活动页可看标题、时间、说明、讲者、议程；确认参加后可查看完整参与者列表 | 参加/接受邀请、离开、加入直播或外部活动、邀请连接、分享、创建活动、发布活动动态 | [活动概览](https://www.linkedin.com/help/linkedin/answer/a550232/)、[查找活动](https://www.linkedin.com/help/linkedin/answer/a549571/)、[参加活动](https://www.linkedin.com/help/linkedin/answer/a548541/)、[“更多”中的离开活动](https://www.linkedin.com/help/linkedin/answer/a10214099/)、[参与者列表限制](https://www.linkedin.com/help/linkedin/answer/a548295/) |
| Newsletter | 可从动态、消息、Newsletter 文章、我的人脉推荐、已订阅列表及资料“兴趣”进入。Newsletter 页可看作者、简介和往期文章；未登录也能阅读 | 订阅、取消订阅、分享、反应、评论。订阅会同时关注作者，订阅关系会显示在资料中，作者可看到订阅者的姓名、头像、职位和标题，受隐私设置约束 | [Newsletter 页面及入口](https://www.linkedin.com/help/linkedin/answer/a518936/)、[Newsletter FAQ](https://www.linkedin.com/help/linkedin/answer/a517914/)、[订阅影响](https://www.linkedin.com/help/linkedin/answer/a1644939/) |
| Learning 与课程 | 可从“企业服务/Work → Learning”、全局搜索“课程”、动态或资料右栏进入。Learning 内可搜索课程、视频、技能和学习路径；“我的学习”包含进行中、已保存、合集、学习历史、技能，企业账号另有“来自组织” | 播放课程会写入进度和历史；保存、关注技能、分享、完成课程及添加证书会写状态。完整课程访问通常需要符合条件的 Premium 或企业授权 | [从首页进入 Learning](https://www.linkedin.com/help/linkedin/answer/a567315/)、[搜索课程及筛选](https://www.linkedin.com/help/learning/answer/a702834/)、[我的学习](https://www.linkedin.com/help/learning/answer/a704819/)、[无授权时的限制](https://www.linkedin.com/help/learning/answer/a710002/) |
| 企业服务 | 官方文档同时保留旧称“Work”和当前“企业服务”。常见入口包括 Learning、发布职位、群组、创建公司主页；账号可能另显示 Recruiter、Sales Navigator、广告、Business Services、ProFinder、Referrals | 开始试用、购买订阅、发布职位、创建主页、创建广告、请求演示、发送服务提案均会产生状态或商业流程 | [企业服务菜单官方清单](https://www.linkedin.com/help/linkedin/answer/a525089/)、[LinkedIn 商业产品总览](https://business.linkedin.com/grow/features)、[基础账号与付费方案差异](https://www.linkedin.com/help/linkedin/answer/a544729/) |
| 服务市场 | 可直接进入服务市场，浏览服务类别、服务商资料、评价、经历和人脉关系；也可通过全局搜索“服务”进入 | 请求提案、提交项目问卷、给服务商发消息、发布“找专家”帖子。部分回应能力要求 Premium Business | [服务市场](https://www.linkedin.com/services)、[寻找服务商与提案流程](https://www.linkedin.com/help/linkedin/answer/a569638/) |
| 产品 | 全局搜索“产品”或公司主页“产品”标签进入；可看产品简介、媒体、定价、客户、集成、推荐和熟悉该产品的人 | 给产品写推荐、消息咨询、跳转产品网站等会产生状态或离开 LinkedIn。产品主页仅覆盖部分行业，功能随公司主页类型变化 | [搜索产品](https://www.linkedin.com/help/linkedin/answer/a1374461/)、[产品页功能](https://www.linkedin.com/help/linkedin/answer/a770272/)、[产品可用行业](https://www.linkedin.com/help/linkedin/answer/a564431/) |

## “查看全部筛选”当前官方确认项

| 搜索类别 | 官方明确列出的筛选 |
| --- | --- |
| 人员 | 连接层级、正在招聘（付费功能）、地点、当前公司、某人的连接、某人的关注者、曾任职公司、学校、行业、资料语言、开放志愿服务、服务类别、关键词。[官方人员搜索](https://www.linkedin.com/help/linkedin/answer/a525054/) |
| 帖子 | 排序、发布时间、内容类型、来源成员、来源公司、发布者、提及成员、提及公司、作者行业、作者公司。[官方帖子搜索](https://www.linkedin.com/help/linkedin/answer/a526104/) |
| 职位 | 地点、发布时间、快速申请、公司、经验级别；全部筛选还包括职位类型、行业、工作职能、已验证职位、申请人数少于 10、在你的人脉中、美国地区的公平机会雇主，以及相关性/最新排序。[官方职位筛选](https://www.linkedin.com/help/linkedin/answer/a511259/) |
| 公司 | 地点、行业、公司规模。[官方公司搜索](https://www.linkedin.com/help/linkedin/answer/a541944/) |
| 群组、活动、学校、服务、课程、产品 | 官方确认这些都是独立搜索类别，选择后会显示常用筛选及“查看全部筛选”，但帮助页未稳定列出每一类的完整字段，因此不应写死或猜测。[搜索类别官方清单](https://www.linkedin.com/help/linkedin/answer/a523136/) |
| Learning 内部课程搜索 | 内容来源、类型、级别、完成时长、软件；移动端还列有主题、继续教育单位。企业授权可能增加组织内容、自定义标签和来源。[Learning 搜索筛选](https://www.linkedin.com/help/learning/answer/a702834/) |

### 免费会员搜索限制

基础免费会员当前官方说明为每次搜索最多约 **250 个结果或 25 页**，并使用基础筛选；付费方案可能提高人员搜索容量并增加“正在招聘”等筛选。见 [免费与付费搜索结果](https://www.linkedin.com/help/linkedin/answer/a520842/)。

## 最容易漏掉的隐藏区域

| 隐藏位置 | 当前官方确认的入口 |
| --- | --- |
| “我” | 查看/编辑资料；设置与隐私；帮助中心；管理自己负责的公司主页；帖子与活动；订阅相关入口；退出登录。设置内继续进入语言、通知、资料访问模式、已登录设备等 |
| “企业服务/Work” | Learning、发布职位、群组、创建公司主页；视账号显示 Recruiter、Sales Navigator、广告、Business Services、ProFinder、Referrals。官方明确说明菜单会随账号类型和设置变化 |
| “查看全部筛选” | 只有先选择人员、帖子、职位、公司等搜索类别后才出现；人员和帖子隐藏字段最多，不能只读取顶部快捷筛选 |
| “更多” | 发帖框：庆祝、招聘、投票、文档、找专家；资料页：连接/关注/消息/个性化邀请/分享/举报屏蔽；消息页：批量管理、已拒绝请求、归档、删除、已读/未读；通知：删除、关闭；职位追踪器：申请、修改阶段、归档、取消保存；活动页：离开活动 |

## 对嵌入式浏览器监控的约束

- 高风险显式操作：连接、关注、订阅、参加活动、加入群组、申请职位、发送消息、反应、评论、转发、发帖、保存、举报、屏蔽、修改设置。
- 中风险隐性状态：打开未读消息、点击消息总入口、访问他人资料、访问公司主页、播放课程、执行搜索。
- 相对安全导航：打开搜索结果列表、公司公开信息、公开 Newsletter、公开群组或活动详情；但动态滚动和内容访问仍可能进入推荐信号。
- 自动控制层应把所有会提交、切换、保存、接受、关注、连接、发送、加入、参加、申请、发布的按钮默认列入禁止动作；资料访问、消息打开和课程播放则单独标成“会留痕的读取”。

## 证据使用限制

- 本文所列入口是 LinkedIn 官方公开资料确认的能力面，不保证它们在每个账号中同时出现。
- Premium、Recruiter、Sales Navigator、Learning 企业授权、公司主页管理视图、文化页、消息主页、产品页和部分服务市场能力会因方案、权限、地区和灰度发布变化。
- 未经现场账号验证的页面文案、标签顺序和具体按钮不得作为稳定选择器或生产自动化合同。
