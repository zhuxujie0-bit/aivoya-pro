---
name: agent-status
description: Use when reporting delivery progress on the 8-Agent / 24-Skill build — the hourly stock-take, "how far along are we", "which Skills are done", or before deciding what to dispatch next. Opens a terminal window with a measured status table.
---

# 24 个 Skill 的状态盘点

每小时汇报固定用这个格式。它属于本项目，跟着仓库走，不进公共 skill 库。

## 怎么用

```bash
open -a Terminal scripts/agent-status.command
```

或直接在终端里：

```bash
scripts/use-node26 node --version
scripts/use-node26 node scripts/agent-status.mjs
```

## 它测什么，不测什么

**测出来的**：每个 Skill 是否在它自己 Agent 的**真实入口**上答得出来。
做法是把该 Agent 的可移植模块装进真实注册表，用真实 CLI 跑仓库自带的用例，
判定全部来自 CLI 退出码。这一列每次运行都重新测。

**写下来的**：为什么没做完、卡在什么依赖上、预计什么时候好。
这些算不出来，是判断。表里单独标出，**不要把判断读成实测**。

**换家复核那一列也是写下来的**，它与「代码跑不跑得通」是两根独立的轴：
一个 Skill 可以全部用例通过，同时带着复核挖出的 Critical。

## 工作树忙的时候

某棵树上有 worker 在构建时，那棵树的产物是半写状态。
这种情况报 **忙**，不报失败——把构建中途的树当成坏掉的 Skill，
会造出一份假账，而假账比没有账更难纠正。

## 维护

`scripts/agent-status.mjs` 顶部的 `DESIGN` 是 24 个 Skill 的设计清单，
连同「为什么没做完 / 依赖 / 预计」。**状态变了要改这里**——
它是这份表里唯一需要人维护的部分，其余每次实跑重测。

`REVIEW` 是各 Agent 最近一次换家复核的结论，同样需要手工更新。
