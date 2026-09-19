# GitHub Actions VPS 自动部署设计

> 运行时更新（2026-09-08）：项目现用 Node 26，执行以根 AGENTS.md、.nvmrc 和 docs/node-runtime.md 为准。下文 Node24 为历史记录；旧 use-node24 入口已于 2026-09-19 移除，不要按旧 PATH 强制切回24。

## 目标

当 `hackcrr/aivoya-pro` 的 `main` 分支收到新提交时，GitHub Actions 自动验证该提交，并将官网、`/system` Web 应用、API 与 Worker 发布到现有 VPS `217.15.164.253`。发布必须沿用当前 release 目录与 `current` 软链接结构，不直接覆盖现网文件，并在构建、迁移或健康检查失败时保持或恢复上一版本。

## 当前约束

- 生产运行时为 Node.js 24、npm 11、PostgreSQL 16、Redis、Nginx 和 systemd。
- 后台 release 位于 `/opt/aivoya/releases/<release-id>`，入口为 `/opt/aivoya/current`。
- 官网 release 位于 `/opt/aivoya-website/releases/<release-id>`，入口为 `/opt/aivoya-website/current`。
- 生产配置保存在 `/opt/aivoya/shared/.env`，不得上传到 GitHub 或写入 Actions 日志。
- GitHub Environment 名称当前为 `VPS_HOST`，包含 `VPS_HOST`、`VPS_USER`、`VPS_SSH_KEY` 三个 Secret。
- 当前 `main` 存在 `agent_runs` 与 `agent_runs_legacy` 的迁移整合冲突。流水线必须安全失败并保留现网，不能绕过、伪造或强行标记迁移成功。
- 仓库完整 `npm test` 当前存在与本功能无关的基线问题，因此部署门禁使用已在生产预发布环境验证通过的精确检查集合。

## 方案选择

采用“GitHub 校验 + SSH 上传源码 + VPS 新 release 构建和原子切换”。GitHub Actions 使用 Environment Secrets 中的 root SSH Key 连接 VPS；不在仓库中保存私钥或 VPS 密码。相比服务器直接 `git pull`，该方案不需要在 VPS 保存 GitHub 凭据，并且每次发布都与触发它的 Git commit SHA 一一对应。

暂不引入 Docker 镜像仓库、专用部署用户或蓝绿代理层，以控制本次改动范围。后续可以在不改变 release 接口的情况下升级这些边界。

## 组件

### GitHub Actions 工作流

新增 `.github/workflows/deploy-production.yml`：

- 触发：`push` 到 `main`，同时保留 `workflow_dispatch` 便于重跑同一流程。
- 权限：`contents: read`，不授予写仓库、PR 或云资源权限。
- 环境：`environment: VPS_HOST`，使三个 Environment Secrets 可用。
- 并发：固定 production concurrency group；不取消正在切换生产的任务，后续任务排队执行。
- 运行时：Ubuntu runner、Node.js 24、npm 11。
- 安装：`PUPPETEER_SKIP_DOWNLOAD=1 npm ci --include=dev`，避免 CI 下载当前发布不需要的浏览器二进制。
- 门禁：`verify:runtime`、`verify:web`、`verify:memory-boundary`、`verify:phase-one:production`、`db:validate` 和完整 `build`。
- 官网：在仓库根构建成功后，进入 `website/` 执行独立的 `npm ci --include=dev` 与 `npm run build`。
- SSH：使用临时私钥文件，`ssh-keyscan` 固定本次连接的 known_hosts；任务结束时 runner 自动销毁临时文件系统。
- 上传：用 `git archive` 生成只含当前提交受控文件的 tar 包，上传到 VPS 的 incoming 目录；不上传本地 `.env`、数据库、缓存、`node_modules` 或未跟踪文件。
- 执行：远程调用仓库内版本化的 `scripts/deploy-production.sh`，参数只接受完整 40 位 commit SHA。

### VPS 发布脚本

新增 `scripts/deploy-production.sh`，由 Actions 上传后在 VPS 以 root 执行：

1. 校验 commit SHA、固定目录、运行用户和必要服务，拒绝路径穿越或非预期参数。
2. 用 commit SHA 与 UTC 时间创建唯一 backend release；已存在且完整的 release 可幂等复用，冲突的残缺目录直接失败。
3. 解压由 Actions 上传的受控源码，设置 `aivoya:aivoya` 权限，记录 `.release-commit`。
4. 以 `aivoya` 用户、Node 24/npm 11、`PUPPETEER_SKIP_DOWNLOAD=1` 安装完整构建依赖并构建根工作区与官网。
5. 运行与 Actions 相同的轻量生产门禁，防止 runner 与 VPS 环境差异。
6. 将官网 `dist` 复制到新的 website release，所有权设为 `www-data:www-data`。
7. 在 `/opt/aivoya/backups/<release-id>` 创建权限为 `0700` 的备份，包含 PostgreSQL custom-format dump、角色定义、邮件 SQLite、生产 `.env`、systemd unit、Nginx 配置以及切换前的两个软链接目标；验证 `pg_restore -l` 可读取 dump。
8. 服务保持在线时，使用 `DATABASE_DIRECT_URL` 对生产库执行 `prisma migrate deploy`。迁移失败时退出，不切换软链接、不停止现网服务。
9. 迁移成功后停止 Aivoya Worker、API 和 Web runtime，原子切换 backend 与 website 两个 `current` 软链接，再启动服务。
10. 在有限等待窗口内检查本机 `/health/live`、`/health/ready`、`/system/` 与官网首页，并执行 `nginx -t`。
11. 健康检查失败时把两个软链接恢复到发布前目标并重启旧服务；数据库迁移不做自动逆向回滚，因为向后迁移可能破坏已经写入的数据。所有允许自动发布的迁移必须保持对上一应用版本向后兼容。
12. 成功后输出 release SHA、健康状态和可回滚版本，不输出 Secret、连接串或 `.env` 内容。

## 数据与失败路径

```text
push main
  -> GitHub checkout + production gates
  -> archive exact commit
  -> upload incoming archive
  -> VPS build in new release
  -> validated backup
  -> Prisma migrate deploy
       -> failure: keep current links and running services
  -> switch current links + restart
       -> health failure: restore old links + restart old services
  -> success
```

同一个 commit 的重复任务不得并发执行。任何一步非零退出都使 Action 失败。发布脚本不能调用 `git reset --hard`、`git clean`、删除生产数据库、删除旧 release，或读取后回显 Secret。

## 测试策略

- Shell 静态检查：`bash -n scripts/deploy-production.sh`。
- Workflow 结构测试：Node 测试读取 YAML 文本并断言触发分支、最小权限、Environment、并发策略、Secret 引用、门禁顺序以及远程脚本调用存在。
- 发布脚本契约测试：在临时目录和命令替身下验证参数拒绝、迁移先于停服、失败不切换、健康失败回滚、敏感信息不输出；测试不得连接真实 VPS。
- 仓库验证：生产门禁、完整 build、官网 build、`git diff --check`。
- GitHub 验证：推送分支后先通过 `workflow_dispatch` 或合并后的 push 观察 Actions；由于当前迁移冲突尚未修复，首次生产步骤预期在迁移门禁失败并保持现网。迁移修复后再次 push，才把成功切换作为验收标准。

## 安全与运维

- SSH 私钥仅保存在 GitHub Environment Secret `VPS_SSH_KEY`，仓库只引用 Secret 名称。
- `VPS_HOST` 与 `VPS_USER` 同样从 Environment Secrets 获取。
- Action 日志禁止启用 shell trace，发布脚本禁止输出环境变量。
- 备份默认保留，不在本次工作中自动删除；后续单独设计保留周期。
- release 目录默认保留，不在本次工作中自动删除；回滚始终使用明确的软链接目标。
- 迁移冲突修复不属于本工作流实现范围。流水线只负责检测、失败关闭和保护现网。

## 验收标准

- `main` push 自动创建一条 production deployment run。
- 工作流能读取 `VPS_HOST` Environment 中的三个 Secret，但日志中不出现其值。
- 构建或迁移失败时，`/opt/aivoya/current`、`/opt/aivoya-website/current` 和三个 systemd 服务保持在可用旧版本。
- 迁移成功时，两个软链接指向同一 Git commit 对应的新 release，三个服务 active，公网官网、`/system`、API readiness 均正常。
- 工作流与脚本可以对同一 commit 安全重跑，不修改或清理用户数据。
