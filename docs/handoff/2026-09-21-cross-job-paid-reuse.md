# 跨任务复用：海报与手册不再重复付费生成 · 2026-09-21

起因：铭哥要求"查清海报和手册哪些资产共用、哪些单独；生成海报时手册也能用的部分，
生成手册时就跳过；注意前后顺序，不是所有用户都两样都要；让各情况下生成的资产都不重复"。

结论先说：**没有任何资产是某一种类型独有的**，两者跑的是同一条流水线；而**跨任务复用的
机制早就完整实现了**，只是因为指纹里混进了一个 per-run 的存储别名，从来没被触发过。

---

## 一、共用 vs 单独：实测边界

| 产物 | 付费 | 海报要 | 手册要 | 结论 |
|---|---|---|---|---|
| EVIDENCE_BUNDLE / PRODUCT_PROFILE（视觉识别） | ✅ | ✓ | ✓ | 共用 |
| GENERATED_IMAGE ×4（主图 + 3 张角度图） | ✅ | ✓ | ✓ | 共用 |
| REGIONAL_COPY ×2（中英文案） | ✅ | ✓ | ✓ | 共用 |
| BROCHURE_SPEC ×2 / HTML ×2 / PDF ×2 / MANIFEST | ❌ | — | ✓ | 共用（免费） |
| 海报 PNG | ❌ | ✓ | — | 共用（免费） |

流水线拿不到 `generationType`（`ContentAssetPipelineInput` 里没有这个字段），两种类型跑出来
的产物清单逐项一致。差别只在最后一步 `JobRunner.materializeContentAsset`：海报挑那张 PNG，
手册挑那份 PDF。**7 次付费调用（视觉 1 + 图像 4 + 文案 2）完全相同。**

所以"生成海报时手册也能用的部分"= 全部付费产物。

---

## 二、复用机制本来就在，只是从未被触发

`runPaidProviderStage` 里有一整套跨任务付费复用，设计完整、注释详尽：

```
新任务算出 requestKeyHash
  → 撞上 cawc_provider_request_key UNIQUE (tenant_id, provider_id, provider_request_key_hash)
  → store 给本行写一个派生哨兵避开唯一索引
  → 调用方检测到哨兵，转去读另一条 run 已验证的产物（reuseProviderRequest）
  → 在本 run 重新校验、重新指纹、重新落盘（复用值从不被直接信任）
```

它不生效的唯一原因：**指纹里混了 per-run 的 `artifactId`**。

```ts
// runEvidenceStage（修改前）
sources: uploads.map(({ source, artifact }) => ({
  artifactId: artifact.artifactId,   // ← 本次 run 为同一张图重新登记的 INPUT_IMAGE 行 id
  sourceId: source.sourceId,          // ← file_uploads.id，跨 run 稳定
  sha256: source.sha256,              // ← 内容标识，跨 run 稳定
  width, height,
}))
```

artifact 表按 `workflow_run_id` 隔离，同一张图每跑一次就换一个 artifactId。它对"这次付费请求
在语义上是什么"零贡献，却让两次完全相同的请求永远算出不同的键。`runImageStage` 的
`references` 同样带了它。

实测佐证：输入完全相同的两条历史任务（`a747d0bf` 手册 / `f14b3903` 海报，同产品同文件），
连 `input_fingerprint` 都不同（`e6327859…` vs `6f792e04…`）。

**修复**：两处指纹去掉 `artifactId`。`REGIONAL_COPY` 不用改——它的指纹由
`regionalCopyInput` 构成，本来就是纯语义的，拿到相同的 `semanticOutputFingerprint` 就会算出
相同的键（链式生效）。

---

## 三、顺带修掉的两个真缺陷

复用路径从未被执行过，所以里面藏着两个只有在它真跑起来之后才会暴露的问题。

### 3.1 复用会丢掉全部角度图

`persistOutput` 会写主图**加上 `extraImages` 里的 3 张角度图**，而 `loadReusableOutput` 只读回
主图，返回的对象里没有 `extraImages`。复用出来的那次生成会少掉 3 张角度图，
`GENERATED_IMAGE` 从 4 个变成 1 个，手册的 PRODUCT_OVERVIEW 页跟着少图——两次生成的产物
不再等价。修复：一并按 `GENERATED_ANGLE_SPECS` 的固定枚举读回角度图；与原始路径一致，
缺某个角度不算失败（单张角度图失败时本来就是跳过的）。

### 3.2 一次失败会把那批图永久拉黑

store 里原本这样处理"真 key 被别的行占着，而那行已终态失败"：

```ts
} else {
  // The equivalent request already failed permanently elsewhere; the same deterministic
  // request would fail again, so this is not retryable.
  fail('CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT')
}
```

前提"同样的确定性请求会再次失败"是错的——失败绝大多数来自上游瞬时状况（限流、超时、
供应商 5xx），与请求内容无关。

**这是本次实测撞上的真实故障**：任务 `aabed43a` 因一次 `CONTENT_ASSET_VISION_CALL_FAILED`
失败（我随即探测出网完全正常，HTTP 通、鉴权通），它的 FAILED checkpoint 就此占住那个 key；
接下来同一批图的任务 `0fc72542` 直接 `CONTENT_ASSET_PROVIDER_REQUEST_KEY_CONFLICT` 且不可重试。
**效果等于：用户第一次生成失败后，那批图被永久拉黑，换任何内容类型、隔多久都再也生成不出来。**
改指纹之前撞不上所以没暴露，改完立刻就成了必现故障。

不能把 key 从失败行身上挪走——`guard_content_asset_workflow_checkpoint_update` 触发器明确
禁止修改已开工行的 `provider_request_key_hash`（那是"我们为这个请求付过费"的审计事实，
有意做成不可变；实测尝试改写会被拒，任务报 `CONTENT_ASSET_CHECKPOINT_WRITE_FAILED`）。

**修复**：引入第二种哨兵。

| 哨兵 | domain separator | 含义 |
|---|---|---|
| reuse | `content-asset-workflow-reuse/1` | 有别人已验证的成果，去读它，不要付费 |
| superseded（新增） | `content-asset-workflow-superseded/1` | 没有成果可读，照常自己付费提交 |

两者都 ≠ 真 key，所以 `isReuseInProgress` 不能再用"≠ 真 key 即复用"的宽松判据，改为精确匹配
reuse 哨兵；`assertCheckpointIdentity` 则三种值都接受。

---

## 四、验证

### 单元（红绿对照）

新增 `同一批上传的第二次生成算出同一组付费请求键，跨任务复用才能命中`：构造两条不同的 run
（新 jobId、新 artifactId、上传一个字节不变），断言四个付费阶段的 requestKeyHash 逐个相同。
换回旧指纹跑该用例 → 红（`EVIDENCE` 的键 `b321682c…` vs `b9ffe00c…`）；新指纹 → 绿。

新增 `让位哨兵表示"没有成果可复用"，本阶段必须照常自己提交，而不是当成复用`：断言走完整
提交路径、`loadReusableOutput` 未被调用、`findReusableProviderRequest` 未被调用。

`apps/worker` **634 / 634**，`packages/database` **255 / 255**。

### 真机 E2E（真实付费运行，本地完整栈）

**正向 —— 先海报后手册**（产品 `p06-left-product`，2 张图）：

| 任务 | 类型 | 总耗时 | 付费阶段耗时 | GENERATED_IMAGE |
|---|---|---|---|---|
| `2003718e` | POSTER | 108s | 103.6s | 4 |
| `316feba5` | PRODUCT_MANUAL | **5s** | **0.3s** | 4 |

**反向 —— 先手册后海报**（产品 `360一体式水冷ARO8`，1 张图）：

| 任务 | 类型 | 总耗时 | 付费阶段耗时 | GENERATED_IMAGE |
|---|---|---|---|---|
| `3f64e2ae` | PRODUCT_MANUAL | 119s | 114.8s | 4 |
| `6b0f249f` | POSTER | **4s** | **0.2s** | 4 |

**产物等价性**（正向那一组，逐个 artifact 的内容指纹）：

```
generated-image                 7ade8f66f089  ==  7ade8f66f089
generated-image:context-scene   2af433a065bf  ==  2af433a065bf
generated-image:detail-macro    e13b6c5e78cf  ==  e13b6c5e78cf
generated-image:side-profile    0a66e234f0a8  ==  0a66e234f0a8
```

各类产物数量也逐项相同（EVIDENCE_BUNDLE 1、PRODUCT_PROFILE 1、GENERATED_IMAGE 4、
REGIONAL_COPY 2、BROCHURE_SPEC 2、HTML 2、PDF 2、MANIFEST 1）。3.1 的角度图修复确实生效。

**拉黑修复**：在被 `aabed43a` 的 FAILED checkpoint 拉黑的那批图上重跑，任务 `807e1171`
拿到让位哨兵（`8ae7ea3def39` ≠ 被占用的 `42fec5c30730`）并正常跑完 SUCCEEDED。

---

## 五、各情况下的行为（回答"不是所有用户都要两样"）

| 场景 | 行为 |
|---|---|
| 只生成海报 | 正常付费 7 次调用，与修改前完全一致 |
| 只生成手册 | 同上 |
| 先海报后手册 | 第二次 0 次付费调用（实测 108s → 5s） |
| 先手册后海报 | 第二次 0 次付费调用（实测 119s → 4s） |
| 重复生成同一类型 | 同样复用 |
| 换了图 / 换了产品 | sha256 变 → 键变 → 正常付费，不会误复用 |
| 只换语言（zh-CN ↔ en-US） | 仍然复用——两个语言的文案本来每次就都生成 |
| 两条任务并发同一批图 | 第二条撞上 WAITING_PROVIDER，抛可重试错误等第一条完成，不会重复付费 |

复用按**内容指纹**匹配，与 `generationType`、与先后顺序都无关，所以顺序任意都成立。
不预生成、不改变第一次的行为——只在"确实已经有一份已验证成果"时才跳过。

---

## 六、已知限制

**一次失败会让那批输入的复用能力失效。** 失败行永久持有真 key（触发器规定不可变），
此后同输入的任务都走让位路径、各自独立付费，成功的那次持有的也是让位哨兵，所以不会有行
以 SUCCEEDED 状态持有真 key，复用对这批输入不再命中。生成本身完全正常，只是省不到钱。

根治要把 `findReusableProviderRequest` 的查找维度从"谁持有那个唯一 key"改成"同输入同 provider
的 SUCCEEDED 行"（唯一索引继续只负责防止并发重复提交，复用判据回归内容）。那需要新索引和
迁移，与当前"稳定性第一、不加新功能"阶段冲突，本次不做。

**配额照常扣。** 复用的那次生成付费调用是 0，但仍然 reserve + commit 一整份额度——额度计的是
"交付的资产数"而不是"API 调用数"，第二次确实交付了一份新资产。实测 `used` 32 → 34。

---

## 七、改动清单

| 文件 | 改动 |
|---|---|
| `apps/worker/src/content-assets/orchestration/pipeline.ts` | EVIDENCE 与 IMAGE_GENERATION 的 stageInputFingerprint 去掉 `artifactId`；`loadReusableOutput` 一并读回角度图 |
| `apps/worker/src/content-assets/orchestration/paid-provider-stage.ts` | 新增 `deriveSupersededRequestKeyHash`；`isReuseInProgress` 改为精确匹配 reuse 哨兵；`assertCheckpointIdentity` 接受三种值 |
| `packages/database/src/content-assets/content-asset-workflow-store.ts` | FAILED holder 不再 fail，改写让位哨兵；新增 `deriveSupersededRequestKeyHash` |
| 两个测试文件 | 新增两条回归用例；reuse 哨兵改为按 store 的真实算法计算 |

云端 `origin` 未改动，仍停在 `48585763`。

---

## 八、2026-09-21 傍晚补记：铭哥实测暴露的取消死锁，以及复用判据的根本性修正

上面第六节写的"已知限制"（失败行永久持有真 key，那批输入不再命中复用）低估了严重性。
铭哥当天下午的全流程体验直接撞上了它的一个更糟的形态。

### 8.1 取消一次，那批图就永久生成不了（我引入的回归）

现象：连续三次生成全部 DEAD 在 `CONTENT_ASSET_PROVIDER_RECOVERY_REQUIRED`。

因果链（实测）：09:03:13 取消了任务 `41d2c6b7` → 它的 EVIDENCE checkpoint 永远停在 RUNNING
并持有那次付费请求的 requestKeyHash → 09:03:26 / 09:05:10 / 09:05:50 三次同输入的生成全部撞上
它，被 `startCheckpoint` 判成"被弃用任务持有的在飞请求"直接失败，而错误信息给的出路是
"重试那个任务来安全地解决它"——可那个任务已被取消，永远不会重试。死锁。

取消只改 `background_job` 的状态，worker 靠 runningFence 失配自行退出，checkpoint 就留在原地。
**在付费请求指纹还混着 per-run artifactId 的时候这撞不上**（两次算不出同一个 key），
是跨任务复用生效之后才暴露的，所以这是本次改动引入的回归。

修复（`ProductionContentAssetWorkflow.abandonCancelledCheckpoints`）：取消是用户主动、有序的
操作而非进程崩溃，有条件给它一个明确终态，于是把该 run 里 RUNNING/WAITING_PROVIDER 的
checkpoint 收进 FAILED（`CONTENT_ASSET_CANCELLED_BY_USER`）。PENDING 不必动（没开工、不持有
key，触发器也只允许它转 RUNNING）；SUBMISSION_UNKNOWN 不能动（触发器规定必须先转
WAITING_PROVIDER 做供应商侧恢复）。

实测：取消时 IMAGE_GENERATION 正在 RUNNING → 被收进 FAILED；随后同一批图重新生成
**SUCCEEDED（117s）**，修复前此处必 DEAD。

### 8.2 复用判据从"谁持有唯一键"改为"同输入同 provider 已成功"

8.1 修好之后立刻暴露出第二层问题：取消产生的 FAILED holder 同样永久占着真 key，于是
**用户每取消一次，那批图就永久退化成每次全额付费**——复用形同虚设。实测确认：同一批图连跑
两次，两次都在对着那条失败记录写让位哨兵（逐字节验算 `deriveSupersededRequestKeyHash`
匹配），两次都独立付了全额。

根因是判据本身错了：`cawc_provider_request_key` 唯一键的职责是**防止并发重复提交**（互斥锁），
不是"谁有成果"。持有者一旦终态失败就再也不会成功，却仍然永久占位。

修复：`findReusableProviderRequest` 改为按**内容**查——
`(tenantId, providerId, step, inputFingerprint, status='SUCCEEDED')`，取最早成功的一条；
新增索引 `cawc_reusable_idx`（migration `20260921180000_cawc_reusable_idx`）。
`inputFingerprint` 本身已含 provider 身份，所以它相同即代表请求等价。
worker 侧：让位哨兵的情况下也先查一次，找到就复用，找不到才自己提交
（`reuseProviderRequest` 现在如实返回 undefined，由两个调用点各自决定处置——reuse 哨兵视为
竞态并抛可重试，让位哨兵回落到正常提交）。

实测（那批被失败记录污染的图）：第三次生成 EVIDENCE **0.1s**（复用命中），
IMAGE_GENERATION 仍 80.8s——因为复用的是最早那条 vision 结果，它与中间那次自己调用出的
结果不同（LLM 输出不确定），下游指纹链式失配；**第四次生成 5s，四个付费阶段全部 0.0–0.1s**，
完全复用。机制收敛。

### 8.3 顺带修的两处体验问题

- **删除提示没有撤销**：`DELETE /assets/:id` 服务端实现就是 `service.archive`（软删除，旁边就有
  restore 端点），归档路径一直有撤销按钮，删除路径漏了。补上，并把停留时间放到 10 秒。
- **提示太淡**：`<Toaster>` 用的是 sonner 默认样式，成功/失败几乎无色。加 `richColors`
  （语义化底色）与 `closeButton`（可手动关闭）。
