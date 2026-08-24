# AIVO 媒体能力 API 目录（供 AIVOYA 接入）

更新日期：2026-08-19

## 1. 先说结论

本文件列出两层接口，不能混用：

1. **当前 AIVO 内部路由**：已经被 AIVO 网页使用，但依赖浏览器登录 Cookie、AIVO 用户算力和页面数据结构。它们不能直接暴露给 AIVOYA，也不能把 Fal、OpenAI、Ark、HeyGen 密钥交给 AIVOYA。
2. **AIVO 服务间 API**：该层已部分部署。AIVOYA 目前通过服务间 Token 调用图片 Job 创建与通用 Job 查询；视频、数字人及其他图像操作尚未接入 AIVOYA，不能把内部网页路由视为已开放的服务能力。

当前已验证的最小边界：

- `POST /api/v1/media/image-jobs`：创建图片任务，AIVOYA 当前仅映射 `poster` 与 `product_image`。
- `GET /api/v1/media/jobs/:id`：需要服务认证的通用任务查询。
- AIVOYA 默认 `AIVO_MEDIA_PROVIDER=mock`；生产环境是否切到 `live` 属于部署配置核验项，不能从代码默认值推断。
- AIVOYA 尚未接入 AIVO 的视频、数字人及其他图片编辑服务间接口。

推荐职责边界：

```text
AIVOYA：用户、租户、执笔 Agent、内容资产、业务配额与界面
    -> AIVO 服务间媒体 API
AIVO：供应商路由、供应商密钥、媒体 Job、结果标准化
    -> Fal / OpenAI / Ark / HeyGen
```

## 2. 当前可复用能力总览

| 模块 | 当前 AIVO 内部路由 | 当前供应商/模型 | 建议 AIVO API `operation` | 任务模式 |
| --- | --- | --- | --- | --- |
| 海报生成 | `POST /api/generate` | OpenAI GPT Image 或 Seedream 5 | `poster` | 异步 |
| 商品图生成 | `POST /api/generate`、`POST /api/generate-platform-main` | OpenAI GPT Image 或 Seedream 5 | `product_image` | 异步 |
| 商品图编辑 | `POST /api/ai-tool/regenerate` | Seedream 5 Edit，OpenAI 兜底 | `image_edit` | 异步 |
| 场景替换 | `POST /api/ai-tool/scene` | Fal Bria Background Replace | `scene_replace` | 异步 |
| 智能抠图 | `POST /api/ai-tool/cutout` | Fal EVF-SAM / BiRefNet | `cutout` | 异步 |
| AI 超清 | `POST /api/ai-tool/upscale` | Fal Aura SR | `upscale` | 异步 |
| 商品换色 | `POST /api/ai-tool/recolor` | Seedream 5 Edit，OpenAI 兜底 | `recolor` | 异步 |
| 产品图翻译 | `POST /api/ai-tool/translate` | Seedream 5 Edit，OpenAI 兜底 | `image_translate` | 异步 |
| 局部重绘 | `POST /api/ai-tool/inpaint` | 图片编辑 Provider | `inpaint` | 异步 |
| 扩图 | `POST /api/ai-tool/outpaint` | 图片编辑 Provider | `outpaint` | 异步 |
| 去文字 | `POST /api/ai-tool/text-removal` | 图片编辑 Provider | `text_remove` | 异步 |
| AI 拆图/裁剪 | `POST /api/ai-tool/crop` | AIVO 图像处理 | `image_crop` | 异步 |
| 爆款图复刻 | `POST /api/ai-tool/viral-image` | OpenAI / Fal 图片链路 | `viral_image` | 异步 |
| 文生/图生视频 | `POST /api/generate-video` | Fal / Ark，按模型配置路由 | `video_generate` | 异步 |
| 爆款视频复刻 | `POST /api/ai-tool/viral-video` | 视频 Provider | `viral_video` | 异步 |
| AI 编剧分镜 | `POST /api/video-storyboard` | LLM | `storyboard` | SSE / 短任务 |
| 分镜首帧 | `POST /api/storyboard-frames` | 图片 Provider | `storyboard_frames` | SSE / 异步 |
| 分镜视频与合成 | `POST /api/storyboard-video` | Fal / Ark / FFmpeg | `storyboard_video` | SSE / 异步 |
| TTS | `POST /api/tts` | 预置音色、Qwen 克隆音色或历史 HeyGen 音色 | `tts` | 异步 |
| 音色克隆 | `POST /api/voice-clone` | Fal Qwen Voice Clone | `voice_clone` | 异步 |
| 数字人任务 | `POST /api/spokesperson/jobs` | AIVO Job 编排 | `digital_human` | 异步 |
| 数字人对口型 | `POST /api/generate-video` | HeyGen Lip Sync | `digital_human_lipsync` | 异步 |
| 数字人背景图 | `POST /api/spokesperson/background/generate` | Seedream 5 | `digital_human_background` | 异步 |
| 数字人二次合成 | `POST /api/spokesperson/recompose` | FFmpeg 本地合成 | `digital_human_recompose` | 异步 |
| 长视频切片 | `POST /api/clip`，`GET /api/clip-status` | HeyGen AI Clipping / 本地剪辑链路 | `video_clip` | 异步 |
| 画幅重构 | `POST /api/clip-reframe` | FFmpeg / 本地处理 | `video_reframe` | 异步 |
| 资源上传 | `POST /api/upload` | Fal Storage / 本地降级 | `upload` | 同步 |
| 生成资产查询 | `GET /api/generations` | AIVO 数据库 | `assets_list` | 同步 |
| 项目查询 | `GET /api/projects` | AIVO 数据库 | 不建议由 AIVOYA 调用 | 同步 |

## 3. 当前内部接口的使用说明

### 3.1 图片与商品图

| 路由 | 最小请求字段 | 当前响应重点 |
| --- | --- | --- |
| `POST /api/generate` | `prompt`, `imageUrl?`, `ratio?` | `imageUrl` |
| `POST /api/ai-tool/cutout` | `imageUrl`, `prompt?` | `url`, `subject`, `bbox` |
| `POST /api/ai-tool/upscale` | `imageUrl` | `url` |
| `POST /api/ai-tool/scene` | `imageUrl`, `prompt` | `url` |
| `POST /api/ai-tool/recolor` | `imageUrl`, `prompt` | `url` |
| `POST /api/ai-tool/translate` | `imageUrl`, `targetLang`, `mode?`, `protectedTerms?` | `url` |
| `POST /api/ai-tool/inpaint` | `imageUrl`, `maskUrl`, `prompt?` | `url` |
| `POST /api/ai-tool/outpaint` | `imageUrl`, `direction`, `amount` | `url` |
| `POST /api/ai-tool/text-removal` | `imageUrl` | `url` |
| `POST /api/ai-tool/regenerate` | `imageUrl` | `url` |

图片编辑类路径会先做 URL 白名单校验，并以 AIVO 当前用户为扣费主体。返回的媒体 URL 通常是 AIVO 的 `/api/m/...` 代理地址或 Fal Storage URL。

### 3.2 视频、分镜与营销视频

| 路由 | 最小请求字段 | 当前响应/过程 |
| --- | --- | --- |
| `POST /api/generate-video` | `prompt`, `images?`, `model?`, `ratio?`, `duration?`, `requestKey?` | 创建或恢复视频任务，需继续查状态 |
| `POST /api/video-status` | 视频任务标识 | 任务进度、成功视频 URL 或失败信息 |
| `POST /api/video-storyboard` | `brief`, `language?`, `platform?`, `durationS?`, `presenter?` | SSE 输出计划和候选分镜 |
| `POST /api/storyboard-frames` | `shots`，以及项目/语言等上下文 | SSE 输出各镜首帧进度与图片 |
| `POST /api/storyboard-video` | `shots`，以及音频/语言/模型等上下文 | SSE 输出镜头生成、拼接和成片进度 |
| `POST /api/ai-tool/viral-video` | 商品/参考图与视频复刻参数 | 返回视频复刻任务或结果 |
| `POST /api/clip` | `videoUrl` 或 `videoUrls` 或 `assetId`，以及 `prompt`、比例、片段数等 | 返回切片 Job；随后查询状态 |
| `GET /api/clip-status` | `id` | 切片任务状态与视频结果 |
| `POST /api/clip-reframe` | 视频来源和画幅参数 | 画幅重构结果 |

### 3.3 音色与数字人

| 路由 | 最小请求字段 | 当前响应/过程 |
| --- | --- | --- |
| `POST /api/spokesperson/jobs` | 可选 `inputs` | 创建数字人 6 步工作流 Job |
| `GET /api/spokesperson/jobs` | 无 | 当前用户数字人 Job 列表 |
| `GET /api/spokesperson/jobs/:id` | Job ID | 当前 Job 与各阶段结果 |
| `POST /api/voice-clone` | `jobId`, `requestKey`, `audioUrl` 或 `videoUrl`, `consent` | 克隆音色任务与状态 |
| `POST /api/tts` | `jobId`, `requestKey`, `text`, `voiceId`, `speed?`, `targetLang?` | 配音任务与音频 URL |
| `POST /api/generate-video` | 数字人 Job 相关字段、音频/视频输入、`requestKey` | 对口型任务 |
| `POST /api/spokesperson/background/generate` | 背景描述和 Job 上下文 | Seedream 背景图片 |
| `POST /api/spokesperson/recompose` | Job ID、人物大小/位置/柔化等合成参数 | 本地 FFmpeg 二次合成结果 |

数字人流程依赖 AIVO 的用户会话、算力账本、Job 归属和供应商回调，绝不能把现有网页路由直接暴露为外部接口。

### 3.4 文件、资产与下载

| 路由 | 用途 | 重要限制 |
| --- | --- | --- |
| `POST /api/upload` | 上传图片、音频、视频 | `multipart/form-data`；当前需 AIVO 登录；图片单个上限 25 MB、视频单个上限 100 MB、请求总上限 200 MB |
| `GET /api/generations` | 当前用户最近已完成生成资产 | 当前基于 AIVO 用户，不是 AIVOYA tenant |
| `POST /api/generations` | 资产保存兜底 | 正常生成流程一般由服务端自动保存 |
| `PATCH /api/generations` | 把 pending 视频资产标为完成 | 仅内部流程使用 |
| `POST /api/download` | 图片下载和 jpg/png/webp 转码 | AIVO 订阅/水印规则会参与 |
| `GET /api/projects` | 当前 AIVO 用户项目列表 | 应由 AIVOYA 自己维护项目，不建议跨系统复用 |

## 4. AIVOYA 应调用的统一 API 契约（待实现）

### 4.1 认证和共用 Header

```http
Authorization: Bearer <AIVO_INTERNAL_SERVICE_TOKEN>
Content-Type: application/json
Idempotency-Key: <aivoya-tenant-and-request-unique-key>
X-AIVO-Workspace: <aivoya-tenant-id>
```

- Token 只保存在 AIVOYA 后端/Worker 环境变量，绝不下发给浏览器或 Agent。
- AIVO 不返回 Fal、OpenAI、Ark、HeyGen 的原始字段、模型密钥或 Provider Job ID。
- `X-AIVO-Workspace` 用于审计与幂等归属；正式实施时应由服务端 Token 声明的租户绑定校验，不能完全相信请求头。

### 4.2 创建统一媒体任务

```http
POST /api/v1/media/jobs
```

请求：

```json
{
  "operation": "poster",
  "request": {
    "prompt": "为德国工业展生成精冲齿板海报，突出 IATF16949 和 ±0.01mm 精度",
    "input_urls": ["https://aivoya-storage.example/gear.png"],
    "aspect_ratio": "4:5",
    "language": "de-DE",
    "options": {
      "quality": "high"
    },
    "metadata": {
      "tenant_id": "tenant_123",
      "content_plan_id": "plan_456",
      "source": "aivoya.zhibi"
    }
  }
}
```

成功必须立即返回 `202 Accepted`：

```json
{
  "id": "amj_01JPOSTER",
  "state": "queued",
  "operation": "poster",
  "created_at": "2026-08-03T08:00:00.000Z",
  "status_url": "/api/v1/media/jobs/amj_01JPOSTER"
}
```

### 4.3 查询、取消和事件

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/api/v1/media/jobs/:id` | 查询 `queued`、`running`、`succeeded`、`failed`、`cancelled` |
| `POST` | `/api/v1/media/jobs/:id/cancel` | 取消未进入终态的任务 |
| `GET` | `/api/v1/media/jobs/:id/events` | SSE 读取任务进度，支持 `Last-Event-ID` |

成功终态示例：

```json
{
  "id": "amj_01JPOSTER",
  "state": "succeeded",
  "operation": "poster",
  "result": {
    "output_urls": ["https://aivo-output.example/amj_01JPOSTER/01.webp"],
    "mime_type": "image/webp",
    "generation_parameters": {
      "model": "bytedance/seedream/v5/pro/text-to-image",
      "aspect_ratio": "4:5"
    }
  }
}
```

失败终态必须是稳定错误码，不把供应商原文直接透给前端：

```json
{
  "id": "amj_01JPOSTER",
  "state": "failed",
  "error": {
    "code": "PROVIDER_REQUEST_FAILED",
    "message": "Image provider rejected the request"
  }
}
```

建议的稳定错误码：`AIVO_SERVICE_AUTH_INVALID`、`VALIDATION_ERROR`、`INPUT_URL_NOT_ALLOWED`、`PROVIDER_NOT_CONFIGURED`、`PROVIDER_RATE_LIMITED`、`PROVIDER_REQUEST_FAILED`、`JOB_NOT_FOUND`、`JOB_NOT_CANCELLABLE`、`IDEMPOTENCY_CONFLICT`。

## 5. AIVOYA 接入顺序

### 第一批：图片能力

1. `poster`
2. `product_image`
3. `scene_replace`
4. `cutout`
5. `upscale`
6. `recolor`
7. `image_translate`

原因：输入和输出都是图片，统一 Job 模型最简单；AIVOYA 生成完成后下载 `output_urls` 到自己的 MinIO/S3，再创建 `ContentAsset`。

### 第二批：视频内容能力

1. `storyboard`
2. `storyboard_frames`
3. `video_generate`
4. `storyboard_video`
5. `video_clip`

视频必须统一采用异步任务；AIVOYA Worker 轮询或监听 SSE，不能在 HTTP 请求中等待视频成片。

### 第三批：语音和数字人

1. `voice_clone`
2. `tts`
3. `digital_human_lipsync`
4. `digital_human_background`
5. `digital_human_recompose`

这部分要增加素材授权记录、克隆音色归属、失败退款和供应商回调验签，不能只复制图片 API。

## 6. 当前实施状态

| 项目 | 状态 |
| --- | --- |
| AIVO 内部媒体能力 | 已存在，可复用 |
| AIVO 用户 API Key 的生成/哈希验证函数 | 已存在，但未接入外部媒体路由 |
| AIVO 服务间 Token 鉴权 | 未实现 |
| `/api/v1/media/jobs` 创建接口 | 未实现 |
| AIVO 媒体 Job 表、幂等记录、事件表 | 未实现 |
| AIVO 统一查询、取消、SSE 接口 | 未实现 |
| AIVOYA `AivoApiProvider` | 未实现 |
| AIVOYA Worker 下载结果并创建 `ContentAsset` | 未实现 |
| MCP Server | 未实现，且应在 REST API 稳定后再做 |

相关实施计划见：[AIVO Media API 与 MCP Gateway 计划](./superpowers/plans/2026-07-24-aivo-media-api-mcp.md)。

## 7. 给 AIVOYA 开发者的最低接入规则

1. AIVOYA 只从自己的服务端/Worker 调用 AIVO，不允许 Vite 前端直接请求 AIVO。
2. AIVOYA 不保存 Fal、OpenAI、Ark、HeyGen 的密钥；所有供应商密钥只留在 AIVO。
3. AIVOYA 创建任务后只保存 `aivo_job_id`，持续查询状态或消费 SSE；成功后立即下载并归档结果，不能长期依赖供应商临时 URL。
4. 每一个创建请求都必须带幂等键；同一业务动作重复提交只能得到同一个 Job。
5. AIVOYA 自己保存 tenant、用户、内容计划和业务配额；AIVO 只保存为媒体执行、审计和成本归属所必需的关联信息。
