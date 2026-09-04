# 阶段一执行日志（2026-09-04）

计划见 `project_context/14-demo-release-plan-20260904.md`。本文件只记执行事实与实测数据，不重复计划内容。

## T0 冻结基线 — 已完成 2026-09-04T10:23:36+0800

| 项 | 值 |
|---|---|
| `personal/integration/content-pipeline-test-20260901` | `86eec387d9d3d7e8d20b739d7b476766c939254f` |
| `personal/main` | `d845e5680cf4aede38ca0c5149f68f3fd60e7282` |
| 本地 HEAD | `86eec387`（与远端一致） |
| merge-base | `75994661c6b592397063861c1697eab2b93b48ce` |
| left/right count（main…integration） | 7 / 13 |
| 候选 worktree | `git status --porcelain=v1` 为空 |
| `git diff --check main...HEAD` | 无空白问题 |

### 实测发现：main 的 7 个提交不含 integration 缺少的内容

`main@d845e568` 的 tree 与 merge-base `75994661` 的 tree **完全相同**（均为 `32bef2b9`）。
那 7 个提交（#104、#145–#150、#151、#153–#156）全部是把 integration 的工作合回 main 的 merge commit，
内容已在 integration 历史中。因此：

- `git diff 75994661 personal/main` 为空。
- `git merge-tree --write-tree personal/main personal/integration/...` 退出码 0，**零冲突**，结果 tree `ca404e4f`。

含义：T6 的 integration→main 合并预期无冲突，候选无需先反向合入 main。此结论在 T6 执行前必须用当次实时 SHA 重新验证。

## 前置清理 — 已完成，经用户确认

### 坏引用（阻塞 `git fetch`）

仓库存在 9 个名字带 ` 2` 的重复副本（6 个 ref 文件 + 3 个空目录），使 `git fetch` 直接 `fatal: bad object` 中断，
T0 的"重新 fetch"因此不可靠。逐个验证结果：6 个 ref 全部指向对应现存分支的**祖先提交**，不含独有工作。

已删除，`git for-each-ref` 不再报 broken name，`git fetch personal --prune` 退出码 0。

被删除的引用：

```text
refs/heads/feat/digital-human-live-e2e-20260903 2
refs/heads/integration/content-pipeline-test-20260901 2
refs/heads/worktree-handoff-linkedin-local-board 2
refs/remotes/forge/handoff/linkedin-local-board-codex-20260901 2
refs/remotes/personal/integration/content-pipeline-test-20260901 2
refs/remotes/personal/main 2
refs/heads/agent/project-knowledge 2                    (空目录)
refs/remotes/forge/agent/media-engine 2                 (空目录)
refs/remotes/forge/agent/project-knowledge 2            (空目录)
```

### ProductFolders 重复副本

`apps/web/src/components/pages/content/` 下的两个未跟踪副本已删除。删除前核验：

- 全仓 `grep` 无任何代码、配置或测试引用它们。
- 文件名 `.test 2.tsx` 不匹配 vitest 默认 glob（`.test` 后需紧邻扩展名），不会被收集。
- `ProductFolders.test 2.tsx` 与正式文件 SHA-256 完全相同；`ProductFolders 2.tsx` 是 09-01 的旧版本。

### 共同成因（未解决，需关注）

两类污染同源：项目位于 `Local send/` 目录下，某个文件同步或备份工具在 09-01～09-03 做过目录级复制，
产生 macOS 风格的 ` 2` 重名副本。**只要该工具仍在运行，污染会再次出现**，且下次可能落在更关键的路径上。
建议确认并停用对本仓库目录的同步；本轮未处理。

## 波次 1 派工 — 进行中

两个任务文件域不重叠，在独立 worktree 并行执行，均由 Codex Luna（`gpt-5.6-luna`，effort high，`workspace-write`）承担。

| 任务 | 分支 | worktree | 报告 |
|---|---|---|---|
| T1 生产 Web DB 只读诊断 | `fix/stage1-t1-web-db-diagnostics` | `.worktrees/winston-a-upload-20260903` | `/tmp/aivoya-t1-report.md` |
| T4 SMTP/IMAP 安全降级 | `fix/stage1-t4-mail-auth-degrade` | `.worktrees/winston-f-mail-20260903` | `/tmp/aivoya-t4-report.md` |

两条派单均写死：exact files、实现合同、验收命令、提交信息、越界即停条件。
均禁止 push、禁止开 PR、禁止连接生产、禁止发送真实邮件。
T4 额外禁止新增 migration（复用既有 `ChannelAccount.status` 与 `lastError`）。

主控保留：T1 的真实 workflow 触发与生产诊断、T2/T3 的启动、T6 的 main 合并、T7 的生产验收。
