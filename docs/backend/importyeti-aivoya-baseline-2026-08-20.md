# ImportYeti × Aivoya 基础调研

- **Status:** Exploratory / No adoption decision
- **As of:** 2026-08-20
- **Purpose:** 为后续讨论 Voya 外部贸易数据源提供事实底稿与方向参考
- **Not authorized by this document:** 供应商选型、采购、生产激活、网页抓取、CRM/campaign/outreach/send

## 1. 结论先行

ImportYeti 适合作为 Voya 的**美国/墨西哥实体商品贸易行为证据源**，主要价值是发现真实进口买家、验证产品匹配、判断采购活跃度和供应链关系。

它不应被视为完整的全球市场数据库，也不能单独证明某个 importer、consignee 或物流商就是真实采购决策者。正确使用方式是：

```text
产品/HS 词汇
→ 有预算的 provider 查询
→ 企业身份与买家角色核验
→ raw provider evidence
→ canonical candidate / trade evidence
→ 联系人独立验证
→ 确定性 qualification
```

本调研只说明“可能有价值、如何评估”，不代表 Aivoya 已决定采用 ImportYeti。

## 2. 网站定位与主要能力

ImportYeti 是基于海运提单和海关申报数据构建的贸易情报平台。主要能力包括：

- 按公司、供应商、产品词或 HS/HTS Code 查询；
- 查看企业与供应商之间的历史贸易关系；
- 分析出货频率、重量、TEU、港口、航线和承运人；
- 查看企业主要供应商、供应商主要客户；
- 使用 Power Query 做组合筛选和聚合；
- 获取公开记录中存在的电话、邮箱和网站；
- 人工下载 CSV，或采购历史 Raw Data；
- 通过官方 API 获取公司、供应商、提单和聚合贸易数据。

### HS & HTS Code Explorer

HS Code 页面提供编码章节、描述、提单数量以及按编码/国家下钻的国家、进口商、生产商和供应商视图。它适合：

- 形成产品词、同义词和 HS 查询家族；
- 快速判断某类实体商品是否存在可观察的贸易流；
- 进入 Power Query 继续筛选。

它不是法律意义上的最终关税归类工具；客户产品的 HS Code 仍应由有证据、可审核的产品资料或专业归类确认。

## 3. 数据覆盖与盲区

| 数据集 | 历史范围 | 更新/延迟 | 运输覆盖 |
| --- | --- | --- | --- |
| 美国进口 | 2015 年起 | 月更，通常每月 3–4 日 | 仅海运 |
| 美国出口 | 2015 年起 | 月更，约 30–60 天延迟 | 以提单/航运数据为主 |
| 墨西哥进口、出口 | 2021 年起 | 月更，约 60 天延迟 | 海运、空运、铁路、公路/卡车 |
| 美国清关数据 | 约近 3 年 | 月更，约 365 天延迟 | 清关和部分跨境信息 |

当前公开 Beta API 重点覆盖美国进口、美国出口、墨西哥进口和墨西哥出口。

### 已知限制

- 美国进口不含空运和陆运；
- 企业可申请提单保密，因此“没有记录”不等于“没有采购”；
- 美国进口通常没有可靠货值，少数记录可能含 CIF；
- 美国出口缺少部分收货人和通知方名称；
- 官方说明约 85% 的墨西哥记录缺少外国交易方名称；
- 提单中的 importer 可能是物流商、关联公司或 importer of record；
- 产品描述、公司别名、联系方式和角色字段存在噪声；
- 不覆盖服务业、纯软件、国内贸易及未进入美国/墨西哥贸易流的企业。

因此，缺失必须保持 `UNKNOWN`，不能转换为否定事实。

## 4. 官方 API 基线

官方 Data API 当前标为 **Beta**，公开 OpenAPI 包含 26 个 GET 路径，使用请求头 `IYApiKey`。

### Endpoint 分组

| 分组 | 主要能力 | 代表性请求字段 |
| --- | --- | --- |
| Company / Supplier Search | 按名称、电话、网站定位 URL slug | `name`、`phone`、`website`、分页 |
| Company / Supplier Profile | 获取身份、别名、联系方式、贸易聚合、供应链关系 | company/supplier slug |
| BOL | 获取单条提单或企业提单列表 | 提单号、企业 slug、日期、分页 |
| Product | 按产品词查买家或供应商 | `product`、国家、排除国家、分页 |
| US Import Power Query | 查提单、聚合买家或供应商 | 日期、公司、供应商、产品、HS、国家、港口、重量、TEU 等 |
| US Export Power Query | 查出口提单和美国出口公司 | 日期、产品、HS、港口、目的国、企业、重量等 |
| MX Import / Export Power Query | 查申报、企业、供应商和报关代理 | RFC、Pedimento、HS/HTS、海关、运输方式、Incoterm、价值等 |
| Database Updated | 获取数据库最近更新时间 | 无 |

### 代表性响应字段

- 企业/供应商身份：名称、别名、地址、国家、网站、电话；
- 贸易规模：总提单数、近期提单、时间序列、重量、TEU；
- 关系：主要供应商、主要客户、供应商国家、集中度和贸易线路；
- 产品：原始/规范化产品描述、HS/HTS Code 及描述；
- 运输：港口、船名、航次、SCAC、集装箱、数量和重量；
- 墨西哥申报：RFC、Pedimento、报关代理、Incoterm、运输方式、商业/海关/美元价值；
- 计费遥测：收费成功响应通常包含 `requestCost` 和 `creditsRemaining`。

公开 API 没有 `fields`、`select` 或 `columns` 一类字段投影参数。一个 endpoint 请求返回其固定结构；官方只公开按“返回记录数”计算 data credits，没有公开字段级计费。

### Data credits

| 接口类型 | 公开规则 |
| --- | --- |
| 公司/供应商搜索 | 不消耗购买的 data credits，但仍需 API Key |
| 数据库更新时间 | 不消耗购买的 data credits，但仍需 API Key |
| 公司/供应商完整档案 | 1 credit / 返回记录 |
| 单条提单或单条申报详情 | 0.1 credit / 返回记录 |
| 提单列表、产品搜索、列表/聚合型 Power Query | 每 10 条 1 credit，按实际返回数缩放 |

文档中的通用 schema 示例与部分 endpoint 描述存在不一致，例如某些免费搜索响应仍展示 `requestCost: 1`，BOL detail 的通用示例也可能展示 `1`。实际集成应以 endpoint operation description 和真实响应中的 `requestCost` 为准，并在合同中确认失败、分页和重复请求的扣费规则。

### 未公开的 API 限制

截至本次调研，公开资料没有给出：

- RPS、每日/月度请求数和并发上限；
- 429、退避和重试策略；
- `page_size` 最大值；
- credit 有效期、结转和超额规则；
- 失败请求是否扣费；
- Enterprise 是否包含固定 credits；
- API credit 包的美元单价。

“未公开”不等于“没有限制”。

## 5. 公开套餐与价格

### Supply Chain

| 套餐 | 截至 2026-08-20 的公开价格 | 主要能力 |
| --- | --- | --- |
| Free | $0 | 无限人工搜索、美国进口数据 |
| Professional | $50/月，按年支付 $600/用户 | 无限人工搜索和下载、Premium 功能 |
| 30 天短期版 | $130/用户 | 一次性 30 天 |
| 小企业优惠 | $300/年 | 年营收低于 $2M，需符合资格 |
| Enterprise | $1,000/组织/月起 | 无限席位、数据定制、API、SSO |

物流行业的独立 Professional 套餐约为 $130/月。Aivoya 的用途更接近 Supply Chain / Sales Prospecting。

官方已提供 Buy Credits 页面，但没有公开展示 credit 包数量、美元价格、阶梯折扣或 Enterprise 内含额度，不能据此计算真实“每个合格买家”的美元成本。

## 6. 调用方式与合规边界

推荐优先级：

1. 官方 API：适合生产集成；
2. Enterprise / Custom Raw Data：适合大规模历史分析；
3. Professional 人工下载或 Power Query 导出：适合小规模验证；
4. Free 人工查询：适合前期验证产品、HS 和已知买家；
5. 直接采购/处理原始海关数据：清洗与实体归一成本高；
6. 第三方非官方 scraper/API：不建议用于 Aivoya。

公开政策的关键边界：

- 标准 Terms 禁止未经授权的机器人、数据挖掘、转售、再分发及用于商业产品；
- Human Usage Policy 将人工查看约 50,000 条相关记录列为可接受示例，将 50,000,000 条批量提单和脚本每天 100,000 次请求列为滥用示例；
- 匿名网页浏览约 25 个页面/IP 后要求登录；
- `robots.txt` 的 Allow 不构成商业授权，Terms 和签署的数据许可仍然适用。

Aivoya 是商业、多租户产品。如未来采用，必须通过书面合同确认 API/Raw Data 的缓存、保留、衍生分析、多租户展示和再分发边界；不得把网页内部接口或浏览器抓取当作免费 API。

## 7. 对 Voya 的价值判断

| 场景 | 价值 | 原因 |
| --- | --- | --- |
| 找美国真实进口买家 | 高 | 有真实提单和供应商关系 |
| 验证产品匹配 | 高 | 有产品描述、HS、历史采购 |
| 判断采购规模和活跃度 | 高 | 有次数、重量、TEU、时间序列 |
| 判断采购时机 | 中高 | 可观察近期采购和供应商变化 |
| 分析竞品供应链 | 高 | 有买家—供应商、国家、港口关系 |
| 估算完整 TAM | 中低 | 数据流、货值和保密记录不完整 |
| 找决策人/验证邮箱 | 低至中 | 联系方式稀疏且必须二次验证 |
| 覆盖美墨之外市场 | 低 | 只能看到与当前数据流相关的交易方 |

### 对前置 Agents 的建议位置

- **析微：** 从客户材料形成可审核的产品词、同义词、应用和 HS Code；
- **观澜：** 生成 Exact / Synonym / HS / Category / Regional 查询家族，并约束 provider calls 和 credits；
- **ImportYeti 数据层：** 返回候选企业与 raw trade evidence；
- **猎影：** 做实体核验、去重、真实买家角色判断和联系人补全；
- **知音：** 仅使用 canonical、tenant-scoped、带来源和时效的证据做确定性判断。

禁止直接采用：

```text
ImportYeti 显示它是 importer
→ 它一定是合格买家
```

还必须验证 operating company、物流/代理角色、产品相关性、企业身份和联系人当前任职关系。

## 8. 利用率最大化方向

建议采用四级成本漏斗：

1. **免费定位：** 公司/供应商搜索和数据库更新时间；
2. **低成本发现：** 产品→公司或聚合 Power Query；
3. **重点档案：** 只对去重、高价值候选调用 1-credit profile；
4. **小样本深挖：** 只对最终候选抽取少量完整提单。

优化原则：

- 优先用 Power Query 直接获取符合条件的完整记录，避免“先付费取提单号，再逐条付费取详情”；
- 保存一次响应中的完整数据，不因新增字段重复请求；
- 先查免费数据库更新时间，数据未更新不刷新；
- 按增量时间窗口拉取，不反复下载全历史；
- 记录每个 tenant、Agent、query 和候选的 `requestCost`；
- 将候选发现、公司核验、贸易深挖、联系人验证拆成独立成本层；
- 联系方式必须通过独立来源验证，不能直接进入外发；
- 缺失保持 `UNKNOWN`。

## 9. 与 Aivoya 当前仓库的关系

仓库已经包含 ImportYeti 的搜索流程说明、provider 骨架、candidate/trade canonicalization 和 shadow discovery substrate。当前状态真相以：

- `docs/qualification-agent-state.md`
- `docs/qualification-agent-roadmap.md`

为准。现状仍是 shadow/inactive：

- live provider 未进入生产 registry；
- ImportYeti trade evidence 尚未正式 wiring 到知音 qualification；
- `maxCredits` 尚未成为 durable runtime 强制预算；
- 商业 license 尚未成为强制 admission gate；
- importer、consignee、物流商和真实买家的角色仍需显式核验。

旧的 buyer-intelligence summary/runbook 描述的是较早的 demo/legacy Web 路径，不应覆盖较新的 worker discovery 与 qualification 状态。本调研不修改任何开发状态。

## 10. 后续讨论问题

在任何采购或试点前，需向 ImportYeti 确认：

1. API credit 包美元单价、有效期和结转；
2. RPS、并发、日/月限额与 429 策略；
3. Enterprise 是否包含 credits；
4. 失败、分页、重试和重复请求的扣费；
5. 多租户 SaaS、缓存、衍生评分和数据展示许可；
6. Raw Data 与 API 的价格临界点；
7. SLA、字段更新频率和历史保留；
8. 真实产品样本下的召回、误判和每个合格买家成本。

## Sources

官方来源，均于 2026-08-20 核验：

- [ImportYeti — Our Data](https://www.importyeti.com/our-data)
- [ImportYeti — Dataset Info](https://www.importyeti.com/dataset-info)
- [HS & HTS Code Explorer](https://www.importyeti.com/hs-codes)
- [Power Query Filter Guide](https://www.importyeti.com/filter-guide)
- [ImportYeti API Overview](https://www.importyeti.com/yeti-api)
- [ImportYeti Data API Documentation — Beta](https://data.importyeti.com/)
- [Supply Chain Pricing](https://www.importyeti.com/pricing/supply-chain)
- [Logistics Pricing](https://www.importyeti.com/pricing/logistics)
- [Historical Raw Data](https://www.importyeti.com/feature/sales-prospecting/raw-data)
- [Terms of Service](https://www.importyeti.com/policies/terms)
- [Human Usage Policy](https://www.importyeti.com/policies/human-usage)
- [robots.txt](https://www.importyeti.com/robots.txt)
- [Yeti Updates / Changelog](https://www.importyeti.com/changelog)
- [2022 API Announcement](https://www.linkedin.com/posts/importyeti_yeti-love-update-27-explore-our-new-api-activity-7008453797647634432-ZaKc)
- [2026 Usage-Based API Pricing Announcement](https://www.linkedin.com/posts/importyeti_yeti-love-update-129-new-api-pricing-activity-7482829450309668864-n_Zf)
