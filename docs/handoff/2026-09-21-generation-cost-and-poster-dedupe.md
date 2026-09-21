# 生成成本、取消退额与海报重复合成 · 2026-09-21

起因：铭哥问「生成海报和产品手册，在什么阶段取消会决定花多少钱，两者应该会有细微不同」。
查下来有三件事：**扣费口径**（回答问题）、**取消不退额**（真 bug，已修）、
**海报被合成两次**（真浪费，已修）。外加一个顺带挖出来的测试缺陷。

本文所有数字都来自本机真实运行，不是推算。基准任务 `f14b3903`（POSTER、zh-CN、
两个真实上传文件），2026-09-21 07:07 跑完，SUCCEEDED。

---

## 一、成本口径：钱花在哪一段（实测时间线）

`content_asset_workflow_checkpoints` 里有每个阶段的起止时间和 `provider_id`。
有 `provider_id` 的就是真正对外付费的阶段（`runPaidProviderStage`），没有的是本地确定性
计算（`runDeterministicArtifactStage`），不花钱。

| 阶段 | 付费提供方 | 起点 | 终点 | 耗时 |
|---|---|---|---|---|
| EVIDENCE（视觉识别） | `openai-vision` | 1s | 18s | 17s |
| IMAGE_GENERATION（主图 + 3 张角度图） | `aivo-internal` | 18s | 108s | **90s** |
| REGIONAL_COPY_ZH_CN | `openai-copy` | 108s | 111s | 3s |
| REGIONAL_COPY_EN_US | `openai-copy` | 111s | 115s | 4s |
| BROCHURE_SPEC ×2 / HTML ×2 / PDF ×2 / MANIFEST / 海报合成 | — | 115s | 121s | 6s |

**结论：**

- 全程 121 秒里，**付费阶段占 114 秒（94%）**，免费阶段只有最后 6 秒。
- **18 秒之后取消，图片生成的钱已经在烧**；那一段就占了全程 90 秒、4 次图像调用
  （1 张主图 + 3 张角度图，见 `GENERATED_ANGLE_SPECS`）。
- **115 秒之后取消，一分钱都省不下来**——后面全是本地渲染。
- 一次完整运行的对外调用次数：视觉 1 + 图像 4 + 文案 2 = **7 次**。

### 海报和手册的成本差异：没有差异

铭哥预期「两者应该会有细微不同」，实测是**完全相同**。流水线根本看不到
`generationType`（见 `orchestration/pipeline.ts` 的头部注释与 `ContentAssetPipelineInput`
的类型定义——它没有这个字段）。用两条真实任务对照产物清单：

| | POSTER 任务 `3d4821e3` | PRODUCT_MANUAL 任务 `a747d0bf` |
|---|---|---|
| GENERATED_IMAGE | 4 | 4 |
| REGIONAL_COPY | 2 | 2 |
| BROCHURE_SPEC | 2 | 2 |
| HTML | 2 | 2 |
| PDF | 2 | 2 |
| MANIFEST | 1 | 1 |

逐项一致。差别只发生在最后一步 `JobRunner.materializeContentAsset`：
`posterModule` 挑那张 PNG，`productManualModule` 挑那份 PDF，其余产物留在
`ContentAssetWorkflowArtifact` 里不对外呈现。

**所以：选海报还是选手册，花的钱一模一样。** 但也因此——跑一次其实两样都做出来了，
只交付一样；想要另一样必须再跑一次、再花一次那 7 次调用的钱。这一点见第四节。

---

## 二、取消不退额（bug，已修 + 已验证）

`POST /content-assets/jobs/:jobId/cancel` 把任务置为 `CANCELLED`，但**没有释放配额预留**。
配额是三段式的：创建时 reserve、成功时 commit、失败时 release。取消这条路径两边都不走，
预留就永久挂在那里——`quota_buckets.reserved_value` 只增不减，用户的额度被白白占住。

证据（`usage_ledger`）：被取消的任务只有一条 `RESERVE`，没有对应的 `RELEASE`。

修复在 `ProductionContentAssetWorkflow.cancelJob`：`JobStore.cancel` 改为返回
`{ view, transitioned }`，只有**本次调用真的完成了状态跃迁**才释放配额，
避免并发重复取消导致重复释放。

### E2E 验证（本机真实数据库）

```
创建任务   reserved 2 → 3      RESERVE  14:40:39
取消任务   reserved 3 → 2      RELEASE  14:40:45
used 保持 28 不变（取消不计入已用量）
```

### 顺带清理

修复前遗留的两笔悬空预留（`87da4797` 已 DEAD、`62564a8b` 已 CANCELLED）已经走正规
`QuotaService.release` 路径释放（写 `usage_ledger`，不是手改 `quota_buckets`）。
清理后：`phase0.test.jobs used=28 reserved=0`。

### 一个需要知道的不对称

取消时释放的是**全额预留**，不按阶段折算。也就是说用户在第 110 秒取消，我们已经付了
7 次调用里的 6 次，但他的配额一分不扣。这对用户有利、对我们不利。目前是有意保留的
——按阶段部分扣费需要一套阶段计价，现阶段不做（「稳定性第一，不加新功能」）。
记在这里，是为了将来算成本时不要以为取消是免费的。

---

## 三、海报被合成两次（浪费，已修 + 已验证）

`pipeline.ts` 的海报合成原本写在 `for (const locale of LOCALES)` 里，两个 locale 各合成
一次、各上传一次。但海报的文案和排版都固定走 `POSTER_COPY_LOCALE`（= `en-US`，原因见它
自己的注释：特征项是视觉阶段的英文原文，不能让模型改写，所以中文标题配英文要点会变成
一张看着像坏掉的图，于是整张海报统一用英文）。**也就是说两次合成的输入逐字节相同。**

### 实测证据（修复前的两条真实任务）

```
job a747d0bf   zh-CN 槽  sha256 c3fb57fb…  1276722 字节
               en-US 槽  sha256 c3fb57fb…  1276722 字节   ← 完全相同
job 1421c4c4   zh-CN 槽  sha256 96ad45b3…  1413762 字节
               en-US 槽  sha256 96ad45b3…  1413762 字节   ← 完全相同
```

MinIO 里确实存了两份：`poster-image:zh-CN` 和 `poster-image:en-US`。

### 修复

合成一次、上传一次，两个 locale 槽引用同一个对象。对外形状不变——
`contentAssetWorkflowJobResultSchema` 仍然要求「一个 zh-CN + 一个 en-US」两个槽，
`JobRunner` 仍然按请求的 locale 去查，所以哪个 locale 都不会 404。
`filename` 保持 `poster-{locale}.png` 不变，下载文件名不受影响。
对象键去掉了 locale 后缀（现在就是 `poster-image`），因为这个对象已经与语言无关。

### 验证

**单元（红绿对照）**：`content-asset-pipeline.test.ts` 原本断言 `poster: 4`
（2 语言 × 2 次运行）。换回旧实现跑新断言 → 红；新实现 → 绿，`poster: 2`。
新增断言锁住「两个槽共享 objectKey/sha256/byteSize」且「存储里只有一个 poster 对象」。

**真机 E2E**（任务 `f14b3903`，真实付费运行）：

```
两个槽的 objectKey  …/f14b3903-…/poster-image     ← 同一个，无 locale 后缀
两个槽的 sha256     6c3014fe…                      ← 相同
MinIO 对象清单      修复前 a747d0bf: poster-image:en-US, poster-image:zh-CN（2 个）
                    修复后 f14b3903: poster-image（1 个）
GET jobs/…/poster/zh-CN  → HTTP 200, 1282786 字节
GET jobs/…/poster/en-US  → HTTP 200, 1282786 字节, 字节完全一致
```

省下的是：每次运行一次 Pillow 合成（1.3 MB 级 PNG）+ 一次对象存储上传 + 1.3 MB 常驻存储。
不省 API 钱——海报合成本来就是免费阶段。

---

## 四、未决：一次运行能不能同时交付海报和手册

第一节已经证明，跑一次就把海报和手册都做出来了，只是只交付一样。让一次运行交付两样，
**需要改数据库约束**，不是改代码就能做到的：

```
generation_records      UNIQUE (tenant_id, background_job_id)
content_asset_versions  UNIQUE (tenant_id, generation_record_id)
```

两道硬唯一索引串起来 = 一个 job → 一条 GenerationRecord → 一份 ContentAssetVersion。
而 `generation_records` 这张表上还有 RLS 策略、`reject_immutable_row_change` 不可变行触发器、
`enforce_generation_record_lifecycle` 生命周期触发器，以及 4 个外键依赖（其中
`digital_human_recoveries` 引用的是复合键 `(tenant_id, id, background_job_id)`）。

这属于产品决策 + 迁移，跟当前阶段「稳定性第一，其次优化 UI 与使用逻辑，不加新功能」
冲突，**本次不做**，留给铭哥决定。三个方向供参考：

1. **放宽约束、一次运行落两份资产**：用户价值最直接（一次钱两样东西），但要动
   上面那张表的唯一索引，是本文档里唯一一个有真实回滚风险的改动。
2. **复用已有运行**：第二次请求同一产品 + 同一批输入文件的另一种类型时，识别到已有成功
   运行，跳过全部付费阶段直接挑产物落资产。保留现有 schema，但需要一个稳定的输入指纹
   （现在的 `request_hash` 不行——实测同类型同语言的两次运行 hash 也不同，它含易变输入）。
3. **不动**：接受「要两样就跑两次」，把成本差异在 UI 上讲清楚。

### 另一处已测但**建议不要动**的浪费

`REGIONAL_COPY` 是付费阶段，两个语言各调一次（共 2 次），而最终只交付一个语言。
看上去砍掉一个能省 1/7 的调用。**但不要砍**：`composeContentAssetBrochurePair` 会把两个
语言的 spec 交叉校验，`CONTENT_ASSET_BROCHURE_FACT_DRIFT` 就来自这里。砍掉一个语言等于
删掉一条事实一致性保护，用一条正确性保障换 14% 的调用量，不划算。

---

## 五、顺带修掉的测试缺陷：单元测试在对外发真实请求

跑 `npm test --workspace @aivoya/worker` 时发现 `providers.test.ts` 有 14 个失败，
且每个失败耗时 375–460ms——那是真实网络延迟。

原因：`providers.ts` 在**模块加载时**就把传输层定死了。

```ts
const openAiProxyUrl = process.env.OPENAI_IMAGE_PROXY_URL || process.env.HTTPS_PROXY || …
const openAiDispatcher = openAiProxyUrl ? new ProxyAgent(openAiProxyUrl) : undefined
const openAiFetch = openAiDispatcher ? （undici proxiedFetch） : （globalThis.fetch）
```

只要机器上配了 `HTTPS_PROXY`（开发机上普遍有），整个模块此后永远走 undici 的
`proxiedFetch`，测试里的 `vi.stubGlobal('fetch', …)` 根本拦不到它。于是那些
「live mode」用例带着假 key `test-key` **真的打到了 api.openai.com**，拿 401 变红。
CI 上没有代理，所以一直是绿的——这就是为什么它只在本机红。

修复：代理解析改为惰性（每次调用读一次 env，`ProxyAgent` 按 URL 缓存复用，不是每次新建），
测试的 env 清理列表里加上三个代理变量。生产行为不变：有代理照样走代理。

结果：`apps/worker` **632/632 全绿**（此前 618/632），单个文件耗时从数秒降到 44ms，
单元测试不再对外发请求。

---

## 验证汇总

| 范围 | 结果 |
|---|---|
| `npm run check` 的 lint / build / typecheck | 0 错误；`verify:runtime`、`verify:web`、`verify:memory-boundary`、`check:dead-exports` 全过 |
| `apps/worker` | **632 / 632**（修复前 618 / 632） |
| `packages/database` | 255 / 255 |
| `packages/contracts` 等共享包 | 全绿 |
| `apps/api` | 211 通过 + 1 既有失败（`brand-profiles.controller.test.ts`，与本次无关） |
| `apps/web` | 176 失败 / 27 文件 / 2459 —— 在既有基线内（基线 175–178 / 27–28），本次未改动任何 web 文件 |
| `packages/buyer-qualification` | 全量并发时偶发 1 个失败；单独运行 39 / 39 通过，属负载相关偶发 |
| 真机 E2E | 取消退额 reserved 3→2；海报单对象 + 双 locale 接口均 200 |

云端 `origin` 未改动，仍停在 `48585763`（按铭哥「暂时不动云端」的要求）。
