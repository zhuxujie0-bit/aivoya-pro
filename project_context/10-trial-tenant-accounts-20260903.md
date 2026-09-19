# 客户体验租户账号清单（2026-09-03）

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

10 个相互隔离、且与 szyq 主环境隔离的体验租户。每个租户预置一个 `tenant_admin`
管理员，交给一家体验客户；客户 admin 在「成员管理」里自行创建本公司子账号
（勾选功能：销售 / 运营 / 采购，或再建管理员）。

- 创建脚本：`scripts/provision-trial-tenants.mts`（幂等，可重跑重置密码）
- 隔离机制：Postgres RLS（FORCE）按 `tenant_id` 硬隔离；已抽验 trial-c01 登录后
  产品列表为空，看不到主租户任何数据
- 登录验证：c01 / c02 / c05 / c10 四个 admin 实际登录均 204，`/me` 返回
  `tenant_admin` 角色与全量权限（含 `member.manage`）
- 密码策略：统一默认模式 `Aivoya2026-c<两位序号>`（12 位，满足登录最小长度），
  **交付客户后应要求其立即修改**

## 账号表

| # | 租户 slug | 租户名 | 管理员账号 | 默认密码 | 角色 |
|---|---|---|---|---|---|
| 1 | trial-c01 | 体验租户 trial-c01 | `admin@trial-c01.local` | `Aivoya2026-c01` | tenant_admin |
| 2 | trial-c02 | 体验租户 trial-c02 | `admin@trial-c02.local` | `Aivoya2026-c02` | tenant_admin |
| 3 | trial-c03 | 体验租户 trial-c03 | `admin@trial-c03.local` | `Aivoya2026-c03` | tenant_admin |
| 4 | trial-c04 | 体验租户 trial-c04 | `admin@trial-c04.local` | `Aivoya2026-c04` | tenant_admin |
| 5 | trial-c05 | 体验租户 trial-c05 | `admin@trial-c05.local` | `Aivoya2026-c05` | tenant_admin |
| 6 | trial-c06 | 体验租户 trial-c06 | `admin@trial-c06.local` | `Aivoya2026-c06` | tenant_admin |
| 7 | trial-c07 | 体验租户 trial-c07 | `admin@trial-c07.local` | `Aivoya2026-c07` | tenant_admin |
| 8 | trial-c08 | 体验租户 trial-c08 | `admin@trial-c08.local` | `Aivoya2026-c08` | tenant_admin |
| 9 | trial-c09 | 体验租户 trial-c09 | `admin@trial-c09.local` | `Aivoya2026-c09` | tenant_admin |
| 10 | trial-c10 | 体验租户 trial-c10 | `admin@trial-c10.local` | `Aivoya2026-c10` | tenant_admin |

分配给具体客户公司时，在下表登记（slug 不改，只登记归属）：

| 租户 | 客户公司 | 对接人 | 交付日期 | 备注 |
|---|---|---|---|---|
| trial-c01 | | | | |
| trial-c02 | | | | |
| …… | | | | |

## 生产环境开通步骤

本清单目前只在本地库生效。要在生产环境开通同一批账号：

1. 在生产机以 `DATABASE_DIRECT_URL`（提权 DSN，只用于此脚本）执行：
   `DATABASE_URL="$DATABASE_DIRECT_URL" scripts/use-node26 npx tsx scripts/provision-trial-tenants.mts`
2. 抽验任一 admin 登录 + 产品列表为空
3. 客户开始使用后，提醒其 admin 修改默认密码

## 安全注意

- 本文件含默认密码明文，属内部交接材料；铭哥已确认按此方式入库。
  仓库为私有仓库；若未来仓库可见范围变化，先轮换全部默认密码。
- 体验租户的 `.local` 邮箱不可收信，密码找回不可用——忘记密码由我们重跑
  脚本重置（脚本幂等，重跑即重置为默认密码）。
