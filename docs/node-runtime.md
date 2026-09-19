# Node.js 运行时

Aivoya 统一使用 **Node.js 26 + npm 11**。`.nvmrc` 记录本次验证的补丁版本 26.8.1；`package.json` 的 engines 与安装前检查接受 26 系列，拒绝其他主版本。Node 26 当前为 Current，不标为 LTS。

## 本机与协作电脑

使用现有 nvm/fnm/Volta 或官方安装包安装 Node 26。nvm 用户可在仓库运行 `nvm install && nvm use`；其他工具按 `.nvmrc` 选择相同版本。先核对 `node --version` 与 `npm --version`，再执行 `npm ci`。

已有正确 PATH 时可直接使用 `npm run dev`、`npm test` 和 `npm run build`。自动化可用 `scripts/use-node26 <command>`；它优先当前 PATH 的 Node26，必要时查找 Homebrew，支持 `AIVOYA_NODE26_BIN` 显式指定目录，不改系统默认版本。

旧 `scripts/use-node24` 兼容入口已于 2026-09-19 移除；历史文档里的该命令一律改用 `scripts/use-node26`。历史报告里的 Node24 是当时的测试环境，不是当前执行要求。不要照旧报告再次给 PATH 注入 node@24。

Windows 用户使用原生 `node`/`npm` 与版本管理器；仓库 shell wrapper 可以在 Git Bash/WSL 中使用。CI 的 macOS/Windows/Linux job 通过 `.nvmrc` 或同版本配置选择26。

## 依赖与生产

跨 Node 主版本后在各自工作区运行 `npm ci` 重装依赖，尤其是 native addon；不要共享另一分支的 node_modules 或只拷贝24下的本机二进制。保留 npm11 与原锁定依赖，只有有兼容性证据时才升级库。

生产由既有 Actions 发布链负责。CI 使用26不代表服务器已自动升级；部署入口必须在任何数据迁移/切换服务之前核对服务器 runtime。代码迁移与实际服务器升级分别记录，健康检查仍然保留。

## 兼容性验收

依次验证：清洁安装、运行时校验、Prisma generate/validate、共享包构建、全工作区构建/typecheck/lint、单元测试、隔离数据库测试与 Web 启动。对失败区分 Node26 引入问题、基线缺陷和环境未具备条件，不把跳过的测试称为通过。
