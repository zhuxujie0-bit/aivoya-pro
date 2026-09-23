# 回坚鹏：`/api/v1/credits/spend` 已上线

> 2026-09-23 08:00。针对桌面端 1.0.10 的扣费对接。结论先行：**端点已上线，桌面端不用提 PR，也不用改键格式。**

## 一、已上线，可直接联调

```
POST /api/v1/credits/spend
Headers: Idempotency-Key: unlock-email:<domain> / unlock-customs:<domain|company>
Body:    { "key": "lead.enrich" | "lead.verify", "amount": 1, "reason": "desktop:unlock-email" }
```

生产实测（未认证请求）：`POST /api/v1/credits/spend` → **401 `{"code":"AUTH_REQUIRED"}`**，
带 `x-request-id`，说明已到达应用、只差登录态。你那边带上会话即可。

另外此前标注暂不可达的 `POST /api/v1/content/generate-text` 现在也已可达（部署侧 `/api/*`
的转发已统一：应用层有的路由都会自动对外可达）。

## 二、和你提的契约对照：一致的部分

| 你的约定 | 实现 |
|---|---|
| 路径 `/api/v1/credits/spend` | ✅ 相同 |
| `Idempotency-Key: <action>:<domain>` | ✅ 原样支持，**同一线索同一动作重试不会重复扣** |
| Body `{ key, amount, reason }` | ✅ 相同；`amount` 可省略默认 1 |
| 成功 200 `{ ok: true, remaining }` | ✅ 相同，另多一个字段 `replayed`（见下） |
| 额度不足拦截 | ✅ 见下，状态码是 409 |

## 三、需要你知道的六处细节

1. **额度不足回 409，响应体 `{ "code": "QUOTA_EXCEEDED" }`。**
   你的桌面端 402/409 都拦，所以不用改；只是提醒这个端点不会出现 402。

2. **幂等按自然月分片，你的键不用改。** 服务端落账时自动变成 `desktop:<你的键>:<YYYY-MM>`：
   同月内重试/双击/断网重发只扣一次；**下个月再解锁同一个域名会重新计费**
   （额度也是按月重置的，两边口径一致）。如果产品上希望「同一域名永久只扣一次」，告诉我们改。

3. **公司名做键没问题。** `unlock-customs:Hayes Pest Control`、带中文的公司名都能用——
   服务端对含空格/非 ASCII 的键取哈希后使用，不会被拒，同一输入永远对应同一笔扣费。

4. **多了一个 `replayed` 字段。** `true` 表示这把键本月已经扣过、这次没有再扣。
   你可以据此区分「刚扣掉」和「之前已扣过」，也可以忽略它。

5. **扣费即确认、不可撤回。** 你现在的流程「扣成功才执行解锁」是对的，保持即可。
   万一扣完解锁失败，这 1 个额度需要运营侧手动调回——服务端等不到桌面端的成败信号，
   所以没有做自动退款。

6. **租户没开通该计量器时放行、不扣**，返回 `{ ok: true, remaining: 0, replayed: false }`。
   这时的 `remaining: 0` **不代表余额用尽**——只有 409 才是额度不足。
   如果你打算在按钮上显示剩余额度，建议读 `/me` 的 entitlements，而不是用这里的 `remaining` 判定能否点击。

## 四、你可能要补的一个分支：400

| 情况 | 状态码 | code |
|---|---|---|
| 没带 `Idempotency-Key` | 400 | `IDEMPOTENCY_KEY_REQUIRED` |
| `key` 不在可购买清单、`amount` 不是 1–100 的整数 | 400 | `VALIDATION_FAILED` |

你目前的分支是「402/409 拦截、404/网络异常放行」，400 没有明确归属。
400 只可能是请求本身有问题（客户端 bug），**建议按 fail-open 放行并打日志**，
和你对 404 的处理保持一致，不要因此卡住用户的解锁。

## 五、联调建议（三步，测试租户上跑）

1. `POST /credits/spend`，key 用 `lead.enrich` → 期望 200，`replayed: false`
2. `GET /me`，看 `lead.enrich` 的 `used` 是否 +1
3. 同一个 `Idempotency-Key` 再调一次 → 期望 200，`replayed: true`，`used` 不变

三步都对，就说明扣费、幂等、余额三件事都通了。

## 六、参考

- 完整扣费机制与全部端点：`docs/credit-charging-endpoints.md`（第九节是本端点的完整契约）
- 实现：`apps/api/src/credits/`
