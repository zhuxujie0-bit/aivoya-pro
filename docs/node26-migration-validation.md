# Node 26 迁移验证（2026-09-08）

## 变更

项目运行时从 Node24 改为 Node26，`.nvmrc` 为 26.8.1，npm 继续11。同步 engines、安装前校验、阶段验收脚本、本地启动入口、三个 CI workflow、部署/worker 版本检查、Node 类型定义和两份锁文件。

`use-node26` 优先使用当前 PATH；旧 `use-node24` 入口已于 2026-09-19 移除。历史文档保留当时结果并标明当前运行时，避免误导续接。Electron 自带的 Node24 类型依赖保留其上游要求，项目直接依赖的类型已为26.5.0。

类型升级暴露一处 Worker 图片 FormData 兼容问题：`BlobPart` 不接受可能由 SharedArrayBuffer 支撑的 Uint8Array。显式复制上传字节到普通 Uint8Array，保持内容/MIME不变；对应22项 provider 测试通过。

## 本机验证

环境：macOS arm64，官方 Node26.8.1（发行包 SHA256 已核验），npm11.19.0。使用独立 node_modules，不复用其他工作区安装。

| 检查 | 结果 |
|---|---|
| 全项目 npm ci | 通过，1403 packages |
| 全工作区 build/typecheck | 通过；升级类型后 Worker 的唯一 Blob 类型错误已修复并重跑 Worker build、全工作区 typecheck |
| 官网独立 npm ci/build | 通过 |
| 运行时/选择脚本/阶段合同测试 | 30项通过；另补旧入口转发测试 |
| 部署合同 | 114项通过；审查发现 PATH 探测/执行不一致后修复，两套部署测试60项重新通过 |
| 数据库包真实 ESM import | 通过，包含 CommonJS cron-parser 互操作 |
| 本地 PostgreSQL/PrismaPg/Argon2 native | 只读 SELECT 1、hash/verify 通过 |
| 可见浏览器 | Node26 Web开发服务启动，登录页渲染、显示/隐藏密码按钮响应通过 |
| 全量 lint 对照 | Node24/26均19个相同错误，迁移未新增 |
| 根脚本全集 | 最后完整运行330/332；两个已有失败见下 |
| 19个workspace测试全集 | Node26为5543通过/180失败/116跳过；Node24对照为5546通过/177失败/116跳过 |

三个仅出现在26全集运行中的UI失败均为5秒超时（Content文件夹、Inbox lead ID、Leads分页），以单worker定向重跑全部通过。其余workspace失败在24也复现：包括历史schema/fixture不适配、缺PostgreSQL集成fixture、过期契约数量/页面文案断言以及既有超时。这里不把整个测试仓库报为绿色，也不把缺fixture当作Node26不兼容。

根脚本两个已有失败：

- 审批控制台并发测试假定一定打印“不会覆盖”；某些交错中输家看到队列已空，唯一决策仍然成立。24和26均复现。
- `SECURITY_BINARY_FILE`：安全文本扫描器扫到已经跟踪的两个Worker MP4 fixture。24和26均复现，未移除检查或文件来制造绿灯。

## 团队执行与发布边界

按 [运行时说明](node-runtime.md) 选择26并重新安装依赖。CI从`.nvmrc`选择版本。

本变更未部署、未升级VPS系统Node、未更改生产配置。合并到main会触发原有发布，所以生产合并前须确认标准PATH和三个systemd进程均已选用Node26；新版部署脚本会在任何迁移/停服务前拒绝旧Node。应用/数据库既有失败另行处理，不混入此迁移。

基础复验命令：`npm run verify:runtime`、`npm run test:runtime`、`npm run test:deploy`、`npm run build`、`npm run typecheck`、`npm run lint`、`npm test`。运行时选择、编译、原生模块和启动兼容均已验证；跨OS CI和服务器实际运行以对应平台结果为准。
