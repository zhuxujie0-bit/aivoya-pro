# 代码优化记录 · 2026-09-19（下午）

紧接同日的仓库瘦身（见 `2026-09-19-slim-down.md`）。目标是「不改行为的前提下去掉冗余、过时和低效的写法」，
一切以工具量化为起点，一切改动都与瘦身后的基线做同机对照。

## 1. 摸底结论（先说没问题的）

- 技术栈本身不老：React 19.2 / Vite 7 / TypeScript 5.9 / Prisma 7 / zod 4 / Vitest 4 / Node 26。
- 旧语法为零：`var`、`substr`、`indexOf(...) !== -1`、`new Buffer`、`Object.assign({}, …)`、`@ts-ignore` 在非测试源码里都是 0 处。
- 真正的问题集中在四类：React 19 编译器规则下的 lint 错误、未使用的变量/参数、零引用的死文件、少量重复实现与渲染期重复构造。

## 2. 做了什么

| 类别 | 内容 | 数量 |
|---|---|---|
| lint 错误 → 0 | `react-hooks/set-state-in-effect`（9 处，改为按 key 派生状态或渲染期调整状态，见下）、`react-hooks/purity`（1 处，`Date.now()` 改由定时器写入 state）、`react-refresh/only-export-components`（2 处）、`no-explicit-any`（3 处，改 `unknown` + 收窄）、未用变量/导入（6 处）、失效的 `eslint-disable` 指令（10 处） | 35 → 0 |
| 未用参数 | `tsc --noUnusedLocals --noUnusedParameters` 在 worker / media-engine / buyer-qualification 报出的 7 处：删掉参数并更新调用方（`pacingNote`、`buildBriefDraft`、`scoreDimension`、`isDeclarativeChineseMention`），文件内已有 `_` 前缀约定的沿用前缀 | 7 → 0 |
| 死文件 | knip 报 227 个「未使用文件」，逐个用全仓文本引用复核后只有 17 个是真零引用；删掉其中 13 个（web 4、worker 3、hscode 脚本 5、一个从未实现对象的 `describe.skip` 占位测试） | −2,587 行 |
| 重复实现 | `formatRelativeTime` 在 `RecentInquiries.tsx`、`lib/notifications/build.ts`、`lib/search-history.ts` 各写一遍；前两者语义完全相同，组件改为复用 lib 版本（`search-history` 的版本口径不同——按月/年回落——保留） | 3 → 2 |
| 渲染期开销 | `OrchestrationCanvas` / `RelatedJobsPanel` 每次渲染 `new Intl.DateTimeFormat`，改为按语言各建一次模块级复用 | 2 处 |

### set-state-in-effect 的改法（后续同类问题照此处理）

- **「prop/key 变了就重置」**：不用 effect，把 key 存进 state 一起比对——`activeIndex`（ProductCombobox）、`coverFit`（AssetCard）、`orders/error`（AdminRevenue）、`members`（ManageGroupsDialog）、`loading`（useAudienceLeads）都是这个模式：key 一变、新结果还没落地时，派生值自然回到初始态。
- **「关闭时清空」**：React 文档的 adjust-state-during-render（`prevOpen` 比对后直接 setState），见 ManageGroupsDialog。
- **「挂载时按导航状态打开」**：用 `useState` 惰性初始化读一次 `location.state`，effect 只负责清历史状态（Campaigns）。
- **「effect 里先 setLoading(true) 再请求」**：初始态已是 `true` 时这行是多余的；且规则会连带把 effect 里调用的外部回调一起报，请求体直接写进 effect（Campaigns）。
- 不要通过往 `eslint.config.js` 的豁免列表加文件来「解决」。

## 3. 验证（与 `f72a71dd` 基线同机对照）

| 项 | 优化后 | 基线 |
|---|---|---|
| `npm run lint`（全部 workspace） | **0 问题** | web 29 / api 2 / worker 4 |
| `npm run typecheck` / `npm run build` | 通过 | 通过 |
| `check:i18n` | 通过（3,785 键） | — |
| `apps/web` 测试 | 178 失败 / 28 文件 / 2,476 | 178 / 28 / 2,479（少的 3 个是删掉的占位 skip 用例） |
| `apps/worker` 单测 | 14 失败 / 6 文件 / 803 | **相同** |
| `apps/api` 单测 | 1 失败（brand-profiles 合同）/ 209 | **相同** |
| `packages/buyer-qualification` | 1,082 通过 | — |
| `packages/media-engine` | 42 通过 | — |
| `test:scripts` | 355，1–2 失败（security smoke 既有；approval-console 并行偶发，单跑 23/23） | 359，1 失败 |

## 4. 发现但没动的（需要决定）

1. **`apps/worker/src/discovery/`（38 文件、5,736 行）是一块从未编译、没有入口、没有外部引用的子系统。** `apps/worker/tsconfig.json` 把 `src/discovery/**` 显式排除在构建之外；`main.ts` 与全部 processors 都不引用它；`buyer-discovery-shadow-orchestrator.ts` 还 import 了一个在 git 历史里从未存在的 `./active-buyer-ranking-adapter.js`，导致 5 个测试文件一直无法收集（09-08 记录已知）。它对应 2026-08-20 的「搜索编排 v2 影子线」，web 侧 `search-orchestration-local-bridge.ts` 是它的客户端。整块移除或补完，是产品决定。
2. knip 还报了 158 个未使用导出、164 个未使用导出类型（多在 `packages/contracts`）。删导出属于 API 面收缩，收益低、扰动大，未做。
3. `packages/buyer-qualification/owner-parallel-lieying/`：坚鹏哥那边的并行实现，自带 README 且被 vitest 显式排除，零引用但有明确保留意图，未动。
4. `packages/database/src/admin/{plan-provisioning,pricing-catalog-seed}-cli.ts`：两个没有 npm script 入口、也没有文档引用的运维 CLI（同目录另外两个有入口）。可能是手工 `node dist/...` 跑的，未动。
5. 最大的几个文件（`search-leads-api.ts` 5,824 行、`inbound-email-prisma-repository.ts` 2,590 行）需要的是分模块重构，不是本轮「不改行为」的范围。
6. 依赖版本未升级（tailwind 3 → 4 等是迁移级工作）；`JSON.parse(JSON.stringify(x))` 27 处未改成 `structuredClone`，因为它们大多是刻意的 JSON 归一化（去 undefined、Date 转字符串），换掉会改语义。
7. `apps/desktop` 未动：桌面端同事有未合入的大分支（237 文件），这边改动会制造冲突。
