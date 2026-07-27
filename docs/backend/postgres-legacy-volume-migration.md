# 本地旧 PostgreSQL 卷迁移

此命令仅用于开发机上旧卷中 `aivoya_migrator` 仍是超级用户的过渡。它不会删除卷、不会执行 `docker compose down -v`，也不适用于生产或远程数据库。

## Preconditions

- `APP_ENV=development`。
- `LEGACY_DATABASE_URL` 与 `DATABASE_BOOTSTRAP_URL` 都必须是 `127.0.0.1`、`localhost` 或 `[::1]` 上的 `aivoya` 数据库；脚本会拒绝其他主机。
- `LEGACY_DATABASE_URL` 必须以旧的超级用户 `aivoya_migrator` 登录。
- 先保留可恢复备份。迁移不会自动清理或重建命名卷。

## Run once

在项目根目录设置受控的本地连接和开发密码，然后运行：

```sh
APP_ENV=development \
LEGACY_DATABASE_URL='postgresql://aivoya_migrator:<legacy-password>@127.0.0.1:5432/aivoya' \
DATABASE_BOOTSTRAP_URL='postgresql://aivoya_bootstrap:<bootstrap-password>@127.0.0.1:5432/aivoya' \
AIVOYA_BOOTSTRAP_PASSWORD='<bootstrap-password>' \
AIVOYA_MIGRATOR_PASSWORD='<new-migrator-password>' \
AIVOYA_APP_PASSWORD='<new-app-password>' \
AIVOYA_WORKER_PASSWORD='<new-worker-password>' \
npm run db:migrate-legacy-roles
```

首次运行时，脚本通过旧的受控连接创建一个随机命名、短寿命的过渡超级用户。它用该会话把 PostgreSQL 初始 bootstrap 角色从 `aivoya_migrator` 重命名为持久的 `aivoya_bootstrap`，设置目标密码，再只通过 `DATABASE_BOOTSTRAP_URL` 执行规范化 role bootstrap 重建非超级的 `aivoya_migrator`。最后会删除过渡角色；完成后仅 `aivoya_bootstrap` 是登录超级用户。这个重命名步骤避免 PostgreSQL 16 对 initdb bootstrap 角色“必须保持超级用户”的约束。

## Verify / repeat safely

将同一组 `DATABASE_BOOTSTRAP_URL` 与 `AIVOYA_*_PASSWORD` 写入未提交的本地 `.env`，或在每次命令前再次显式传入；随后可使用 bootstrap 路径重复执行规范脚本。该操作幂等：

```sh
npm run db:bootstrap-roles
```

`db:migrate-legacy-roles` 也会优先连接 `DATABASE_BOOTSTRAP_URL`；一旦 bootstrap 管理员已经存在，它不会再尝试旧 migrator 密码。不要把这些开发凭据用于生产，也不要通过删除 volume 来“修复”迁移。
