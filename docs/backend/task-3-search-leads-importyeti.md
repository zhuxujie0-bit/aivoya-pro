# Task 3: Search And Leads With ImportYeti Buyer Intelligence

## Goal

Turn Aivoya's Customer Search and Lead Pool into a buyer-intelligence workflow for Chinese factories and export sales teams.

The workflow should answer:

1. Which companies are real potential buyers?
2. What import evidence proves they buy similar products?
3. Which companies are worth enriching through Google and Apollo?
4. Which contacts should salespeople approach first?
5. Which leads are ready to enter outreach?

## Workflow

```text
Product profile
-> AI builds search strategy
-> ImportYeti finds importing companies
-> AI classifies and filters buyers
-> Google verifies company identity, domain, and activity
-> Apollo enriches likely decision-makers
-> AI explains buyer fit and outreach angle
-> User saves qualified buyers to Lead Pool
```

## Wave 1 Scope

- Shared domain contracts for factory profiles, buyer searches, search strategy, evidence, scoring, provider usage, providers, enrichment packages, and lead handoff.
- Pure scoring and deduplication utilities.
- Frontend-safe provider skeletons and payload/query builders for ImportYeti, Apollo, and Google verification.
- No UI changes.
- No live provider calls from browser code.
- No secrets in browser bundles or logs.

## Provider Error Taxonomy

- `missing_config`
- `authentication_failed`
- `authorization_failed`
- `validation_failed`
- `rate_limited`
- `credit_exhausted`
- `provider_unavailable`
- `timeout`
- `malformed_response`
- `record_not_found`
- `duplicate_request`
- `cancelled_request`
- `unknown_provider_error`

## Search Stages

1. 读取产品资料
2. AI 生成英文关键词和 HS Code 策略
3. ImportYeti 查找真实进口商
4. AI 过滤货代和低匹配公司
5. Google 核验官网、行业和地区
6. Apollo 查找采购/供应链负责人
7. AI 生成推荐买家和开发理由

## Buyer Scoring

Opportunity score is separate from confidence score.

| Factor | Weight |
| --- | ---: |
| Product match | 25 |
| Shipment recency | 20 |
| Shipment frequency | 15 |
| China sourcing | 10 |
| Supplier concentration | 10 |
| Buyer type match | 10 |
| Google verification | 5 |
| Apollo contactability | 5 |

Never award points for absent evidence. Unknown data is not negative data.
