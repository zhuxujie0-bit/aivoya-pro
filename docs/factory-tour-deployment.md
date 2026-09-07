# 工厂巡礼部署说明

本文描述当前工厂巡礼媒体管线的 provider 开关、沙箱约束、临时目录幂等边界和 Ark 配置。本文不改变 worker runtime 的模块注册状态；该可达性问题不在本次改动范围内。

## 快速启动

仓库只跟踪 `.env.example`，用于列出配置项和非敏感的本地开发默认值。真实凭据不得写入仓库，即使仓库为私有仓库；生产机由运维侧在 `/opt/aivoya/shared/.env` 维护私密配置（建议权限为 `0600`）。发布归档会显式排除 `.env` 和 `.env.*`，运行时从运维侧配置读取。

新机器 clone 后，本地开发可先复制示例并按需填入本地配置：

```bash
cp .env.example .env
docker compose up -d
npm ci
npm run db:deploy
npm run dev
```

生产部署不依赖仓库内的 `.env` 文件；请由运维流程在 `/opt/aivoya/shared/.env` 注入生产配置，并按机器调整本机路径类变量（如浏览器可执行路径）。

## 首帧 provider

`FACTORY_TOUR_FRAME_PROVIDER` 在创建首帧 provider 时读取：

- 未设置或设置为 `openai`：默认使用 OpenAI Images API，生产环境必须提供图片 API key。
- 只有精确设置为 `codex-cli` 时：才使用本机 Codex CLI 内置生图路径。这是测试期节省成本的路径，不是正式生产接入的默认路径。
- 其他值会被拒绝并报 `FACTORY_TOUR_FRAME_PROVIDER_INVALID`。

OpenAI 图片配置遵循内容资产管线的回退顺序：

1. key：`OPENAI_IMAGE_API_KEY`，回退 `OPENAI_API_KEY`；
2. base URL：`OPENAI_IMAGE_BASE_URL`，回退 `OPENAI_BASE_URL`，再回退 `https://api.openai.com`；
3. model：`OPENAI_IMAGE_MODEL`，回退 `gpt-image-1`。

OpenAI key 缺失时首帧生成明确失败，不切换到本地 Codex、不生成占位图。运行时代码只从进程环境读取凭据，不把凭据写入日志或输出；生产共享配置由运维侧私密文件 `/opt/aivoya/shared/.env` 提供（见「快速启动」）。

## Codex CLI 沙箱

Codex CLI 路径只有在 `FACTORY_TOUR_FRAME_PROVIDER=codex-cli` 时才启动。其默认 sandbox 是 `workspace-write`，并将每张图的输出目录作为 `codex exec` 的工作目录，因此目标文件位于该 sandbox 的可写工作区内。

通常不需要放宽权限。若测试环境确实需要显式放宽，可通过 `CodexFrameProviderOptions.sandbox` 传入 `danger-full-access`；工厂巡礼服务的环境入口是 `FACTORY_TOUR_CODEX_SANDBOX=danger-full-access`。这是显式 opt-in，代码不会默认选择该模式。可选值为 `read-only`、`workspace-write`、`danger-full-access`；`read-only` 无法完成输出文件写入。

## 临时目录与幂等边界

当前首帧、Ark clip 和最终组装缓存默认使用 `os.tmpdir()` 下的目录：

- 首帧：`aivoya-codex-frames/`；
- clip：`aivoya-ark-clips/`；
- final cut：`aivoya-factory-tour-cuts/`；组装过程还会创建 `aivoya-factory-tour-*` 临时目录并在完成后清理。

这些目录不是持久化存储。系统重启、临时目录清理、容器替换或多实例切换都可能使同一个 idempotency key 看不到此前的缓存；本说明只把它视为当前实现的幂等边界，不把临时文件当作跨进程的持久幂等记录。

`maxPaidClips` 与 `ArkClipMediaProvider.paidSubmissions` 目前只存在于 provider 实例内。进程重启后计数丢失，因此付费片段可能重复生成；这个边界不能由当前实例级 ceiling 消除。持久化的付费提交账本、跨进程幂等和 worker runtime 注册均未在本次改动中实现。

## ARK 环境变量

| 变量 | 当前用途 |
| --- | --- |
| `ARK_VIDEO_ENABLED` | 必须为 `true` 才允许 Ark 视频路径；仍需同时配置 `ARK_API_KEY`。 |
| `ARK_API_KEY` | Ark API 鉴权 key；仅从进程环境读取。 |
| `ARK_BASE_URL` | Ark API base URL，默认 `https://ark.cn-beijing.volces.com/api/v3`。 |
| `ARK_MODEL_ID` | 创建任务使用的模型 ID；默认 `doubao-seedance-2-0-260128`。provider 上报的 model 与此函数来源一致。 |
| `ARK_FETCH_TIMEOUT_MS` | Ark 创建/轮询单次 fetch 的超时，默认 `60000` ms。 |
