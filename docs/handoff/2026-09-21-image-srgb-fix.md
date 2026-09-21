# 内容资产图像生成失败：参考图色彩描述未归一化 · 2026-09-21

## 现象

产品资料库点「生成内容资产 → 英文海报」，任务被接收后停在 `IMAGE_GENERATION`，
界面显示裸错误码 `CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED`，job 进 DEAD。
worker 日志只有 `{"stage":"IMAGE_HTTP","reason":"IMAGE_HTTP_ERROR","status":400}`。

## 根因

参考图是 iPhone 拍的照片，带 **Display P3** 的 ICC profile。OpenAI `images/edits`
只接受 sRGB，对这类输入返回 400：

```
"message": "Invalid image file or mode for image 1, please check your image file."
"type": "image_generation_user_error"
```

worker 把上传的原始字节直接塞进 multipart，没有做任何色彩空间归一化，于是**凡是用手机照片
当产品资料，海报/手册生成必挂**。

### 排除过程（每条都实测）

| 验证项 | 结果 |
|---|---|
| `gpt-image-2` 模型本身可用 | 200 ✓ |
| worker 的 undici FormData + 全局 Blob + ProxyAgent 写法 | 200 ✓ |
| `image[]` 与 `image` 两种字段名 | 均 200 ✓ |
| 小尺寸 sRGB 测试图（2.7 KB / 96×96） | 200 ✓ |
| **实际参考图（204 KB / 768×1024 / Display P3）** | **400 ✗** |
| **同一张图 `sharp().toColorspace('srgb').jpeg()` 之后** | **200 ✓** |

`sharp` 报原图 `space=srgb` 但 `icc=present` —— 像素是 RGB，问题出在那个 P3 的 ICC
描述上；归一化后 `icc=none`，服务端按 sRGB 解释就通过了。

## 修复

`apps/worker/src/content-assets/runtime/providers.ts`：新增 `toSrgbReferenceBytes()`，
在参考图 append 进 FormData 之前重编码为不带 ICC 的 sRGB JPEG。只改色彩描述与容器，
不裁剪、不缩放、不改朝向，「产品锁定」的前提（送进去的仍是用户那张真实产品照）不受影响。
转换本身失败时记一条 `IMAGE_COLORSPACE_NORMALIZE_FAILED` 并保留原字节交给 API 判断，不吞错。

`sharp` 是 `apps/worker` 已有依赖（^0.35.4），未新增任何包。

前端补上 `CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED` 的中英文案——此前它直接把内部错误码
显示给用户（违反 AGENTS.md「内部标识符不进 UI」）。修复后这条码指向真正的调用失败
（网络 / 额度 / 服务端），不再混入色彩空间问题。

## 验证

同一个产品（costco提拉米苏）、同一张 P3 照片：

| | 修复前 | 修复后 |
|---|---|---|
| job 状态 | DEAD，`CONTENT_ASSET_IMAGE_GENERATION_CALL_FAILED` | **SUCCEEDED 100** |
| checkpoints | EVIDENCE ✓ → IMAGE_GENERATION ✗，其余 PENDING | 11 步**全部 SUCCEEDED** |
| 海报产物 | 无 | `GET /jobs/:id/poster/en-US` → 200，1,516,900 字节，PNG 1024×1386 |

海报与手册共用这条流水线，本次 `REGIONAL_COPY` / `BROCHURE_SPEC` / `HTML` / `PDF`
中英四组也一并跑通。

回归：`apps/worker` 单测 14 失败 / 1 文件、`providers.test.ts` 14 失败 / 9 通过——
与 `main` 上逐字一致（均为需要真实 provider 的 live-mode 用例）；web 侧 content 与 i18n
相关 146 通过、1 失败（`ui-error-boundaries.test.tsx`，基线既有）；typecheck、eslint、
`check:i18n`（3,786 键）全部通过。

## 补充验证（铭哥独立复测）

09-21 13:09:36 铭哥用**另一个产品「无锡小笼包」**（同样是 iPhone 拍的 Display P3 照片）
在界面上点生成，13:11:17 成功出海报，耗时 1 分 41 秒。与本文档里用提拉米苏做的验证
（11:58:03 → 11:59:47，1 分 43 秒）互为独立证据。

修复前后同一条链路的对照（北京时间）：

| 任务 | 时间 | 结果 |
|---|---|---|
| `88fdb63d` | 11:17:58 | DEAD，5 秒（400 立即返回） |
| `41c70ae9` 提拉米苏 | 11:58:03 → 11:59:47 | SUCCEEDED |
| `3d4821e3` 小笼包 | 13:09:36 → 13:11:17 | SUCCEEDED |

### 一个被澄清的误解

一度怀疑「costco超市 / 无锡小笼包之前能生成、现在不行，是不是周末瘦身导致的回归」。
查证结论：**不是回归**。

- `content_assets` 表显示这两个产品**从未生成过任何内容资产**；铭哥随后确认，他当时只上传了
  资料、看了自动生成的**产品档案封面图**（`ProductProfileImage`，09-15 05:46 / 05:56 READY），
  那是另一条链路，与内容资产海报无关。
- 周末三个瘦身提交（`f72a71dd` / `50556da7` / `48585763`）对
  `apps/worker/src/content-assets`、`product-profile-images.ts`、`aivo-media-api.ts`、
  `packages/media-engine` 的改动行数均为 **0**。
- costco超市那张图本身也是 Display P3 —— 也就是说它只要走内容资产生成，一样会挂。

这属于**潜伏缺陷（latent defect）首次暴露**：这条路径此前从未被执行过，缺陷一直在，
只是没有输入触碰到它。把它归因到时间上相邻的瘦身，是**后此谬误（post hoc ergo propter hoc）**。

## 未做 / 已知缺口

**其余两条 `images/edits` 路径未改**，理由是收益与扰动不匹配，留给批量优化时决定：

- `apps/web/src/server/aivo-media-api.ts:506` —— legacy Web 的海报/图片 adapter，由
  `AIVO_MEDIA_PROVIDER` 控制且**默认 mock**；锚点图来自浏览器传来的 base64。修它需要给
  `apps/web` 新增 `sharp`（带原生二进制）依赖。
- `packages/media-engine/src/image-port.ts:131` —— 全仓**没有任何消费者**，且该包无 sharp 依赖。

**两个独立的稳定性缺陷（本次只记录，未修）：**

1. **僵死任务无回收**：`job-runner.ts` 每次执行都写 `heartbeatAt`，但全仓**没有任何地方读它**
   ——没有 stale/lease/reclaim 逻辑。worker 崩溃或重启时正在 RUNNING 的任务会永远停在 RUNNING。
   真机现象：任务 `87da4797` 在 worker 重启那一刻正在执行，此后 75 分钟心跳无更新、界面一直
   转圈显示「正在生成产品图 30%，已耗时 68:21」。已手工置为
   `DEAD / WORKER_RESTARTED` 让界面恢复，但机制缺口仍在。
2. **没有取消能力**：`CANCELLED` 这个状态在 `products.service.ts` / `content-assets.service.ts`
   / `job-runner.ts` 里都会被**读取**，却**没有任何写入方**——没有取消接口，前端也没有取消
   按钮。用户关掉弹窗后任务仍在后台跑，无法叫停。

未推送任何远端；本机 `main` 与云端保持同一提交。
