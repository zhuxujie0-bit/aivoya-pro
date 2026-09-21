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

## 未做

- 只改了 `images/edits` 这一条路径。产品解析、封面生成等其他用到参考图的链路是否有同样缺口，
  未逐一排查（铭哥要求先不扩大范围）。
- 未推送任何远端；本机 `main` 与云端保持同一提交。
