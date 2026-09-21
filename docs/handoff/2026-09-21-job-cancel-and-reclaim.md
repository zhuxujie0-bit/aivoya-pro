# 生成任务的取消与僵死回收 · 2026-09-21

起因：铭哥在界面上看到一个内容资产生成任务停在「正在生成产品图 30%，已耗时 68:21」，
关掉弹窗后台仍在跑，**没有任何取消入口**。查证后发现是两件独立的事——一件是缺能力，
一件是既有机制被短路。

## 一、僵死任务永不回收（bug，非缺能力）

`JobReconciler` 本来就实现了心跳回收，配置也是对的
（`JOB_HEARTBEAT_MS=10s`、`JOB_STALE_AFTER_MS=120s`、`RECONCILE_INTERVAL_MS=60s`），
按设计那个任务应当在 2–3 分钟内被回收。没有回收，是因为这一行的判断顺序：

```ts
if (queueJob !== undefined || (job.status === 'RUNNING' && !heartbeatStale)) continue
```

`queueJob !== undefined` 无条件短路在最前面。而 worker 被 kill / 重启时，BullMQ 留在 Redis
里的那条 job 记录**并不会消失**（实测该任务的键 `aivoya:development:background-jobs:87da4797-…-0`
仍在），于是 reconciler 每一轮都把「队列里还有它」当成任务还活着的证据直接跳过，
心跳过期再久也回收不掉。

修复：心跳优先于队列视图。

```ts
if (!heartbeatStale && (queueJob !== undefined || job.status === 'RUNNING')) continue
```

### 红绿对照（本地真实数据库，直接驱动 `JobReconciler.tick()`）

造一个心跳过期 240 秒的 RUNNING 任务，并用假 queue 模拟「BullMQ 记录仍在」：

| | `tick()` 返回 | 任务状态 |
|---|---|---|
| 修复前 | `stale: 0` | `RUNNING`（**复现 bug**） |
| 修复后 | `stale: 1` | `QUEUED` + `WORKER_HEARTBEAT_EXPIRED` |

回归测试补在 `job-reconciler.integration.test.ts`——原有用例只覆盖了「心跳过期**且队列里没有**」
这一半，盲区正是这次的 bug。

> 该 integration 测试在本机跑不起来，原因与本次改动无关：`apps/worker/vitest.integration.config.ts`
> 把 `@aivoya/contracts` alias 到 `src/index.ts` 这个**文件**，于是子路径 `@aivoya/contracts/jobs`
> 被解析成 `index.ts/jobs` → ENOTDIR（`@aivoya/database` 已为 `/testing` 打过同类补丁）。
> 这是既有配置缺陷，未顺手改以免扩大范围。上面的红绿对照就是为此做的替代验证。

## 二、取消能力（新增）

`CANCELLED` 这个状态此前在 `products.service.ts` / `content-assets.service.ts` / `job-runner.ts`
里都会被**读取**，却没有任何写入方——没有接口、没有按钮。

### 为什么协作式取消几乎是现成的

`job-runner` 的每一次状态写入都带 `runningFence()` = `{ tenantId, id, generation, status:'RUNNING',
attemptCount }`。一旦 `status` 变成 `CANCELLED`，worker 自己的 `progress` / `succeed` / `fail`
全部匹配不到行，写不回去；`AbortSignal` 又已贯穿整条 pipeline（50 处）。所以**只要把 DB 状态翻过去
就够了**，不需要额外的进程间信号。

### 改动

| 层 | 内容 |
|---|---|
| `packages/database/src/jobs/job-store.ts` | `cancel()`：`ACCEPTED/QUEUED/RUNNING → CANCELLED` 的原子 `updateMany`（与 worker 的 `runningFence` 互斥），写 `errorCode='CANCELLED_BY_USER'`、`finishedAt`、`heartbeatAt=null`；0 行命中时统一交给 `getView` 收口——已终态则幂等返回当前视图，不存在/跨租户则由 RLS + `findUniqueOrThrow` 抛与其它读路径一致的 P2025 |
| `apps/api/src/content-assets/` | `ContentAssetWorkflowPort.cancelJob` + 三个实现；`POST /content-assets/jobs/:jobId/cancel`（复用类级 guard 与 `content.manage`）。`production` 实现先 `findFirst({tenantId,id})` → 404，再调 `JobStore.cancel`。固定生成类型（FACTORY_TOUR / DIGITAL_HUMAN）同样可取消，没有特殊化 |
| `apps/worker/src/processors/job-runner.ts` | ① `heartbeat()` 栅栏失配时抛 `JOB_EXECUTION_STALE`（此前静默吞掉），定时器识别后 `controller.abort()` —— 取消在**一个心跳周期（10s）**内被感知，而不必等下一次进度上报；② `progress()` 原先对**任何**终态都静默返回，会让取消失效，改为只对 `SUCCEEDED`（本次执行自己刚写的）静默，`CANCELLED/DEAD/BLOCKED` 一律视为必须中断的信号；③ 主 catch 识别「心跳 abort」直接 return 而不走 `fail()` —— 被叫停不是一次失败，不该多一条失败记录、不该计入重试 |
| `apps/web` | `QUEUED/RUNNING` 时显示「取消生成」；`CANCELLED` 从 `FAILED` 里**拆出来**单独呈现（中性样式、「已取消」），用户主动取消不该被告知「生成失败」；5 个新 i18n 键，中英双语 |

### 端到端验证（本机，真实任务）

对「costco提拉米苏」起一个真实海报任务，等它进入 `RUNNING`（正在调图像模型）后调取消：

| 验证点 | 结果 |
|---|---|
| 取消接口 | 200，状态立即 `CANCELLED / CANCELLED_BY_USER`，`finishedAt` 已写 |
| 2 分钟后是否被 worker 覆盖 | 否，仍是 `CANCELLED` |
| 是否产出内容资产 | **0 条** |
| 后续步骤 | `REGIONAL_COPY` 及之后全部 `PENDING`，流水线未继续推进 |

## 三、已知限制（如实记录）

**取消是协作式的，不会打断已经发出的 provider 调用。** 上面那次验证里
`IMAGE_GENERATION` 这个检查点会永远停在 `RUNNING`：图像那一步内部是多角度并发调用，
已经在途的 fetch 收不到 AbortSignal（信号没有接到各 provider 的 `fetch` 上），
它们跑完后写回会被 `runningFence` 挡掉——job 本身是终态、没有产出，前端按 presentation
显示「已取消」也不读这个检查点，但这一格的状态确实不再更新。

要做到立即中断，需要把 `AbortSignal` 接进
`apps/worker/src/content-assets/runtime/providers.ts` 的每个 `fetch` 调用点。那是更大的改动，
与当前「稳定性第一」的阶段目标相悖，本次刻意没做。

## 四、验证汇总

lint 0、typecheck 0、build 通过、`check:i18n` 3790 键、`check:dead-exports` 0 新增。

| workspace | 结果 |
|---|---|
| `packages/database` | 255 全过（含 3 个新测试） |
| `apps/api` | 211 通过 / 1 既有失败（`brand-profiles.controller.test.ts`，与本次无关） |
| `apps/worker` | 14 失败 / 618 通过 —— 与 main 基线逐字一致（失败均为需要真实 provider 的 live-mode 用例） |
| `apps/web` | 失败集合 ⊆ 基线；全量并发时 `ProductDetail.test.tsx` 与 `growth-run-api.test.ts` 偶发失败，单独运行 27/27 全过（多测试文件并发写同一个真实库的竞争，非本次引入） |

未推送任何远端。
