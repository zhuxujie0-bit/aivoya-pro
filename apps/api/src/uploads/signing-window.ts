/**
 * 预签名地址的**签发时刻对齐**：把签名时间按固定窗口向下取整，让同一窗口内为同一个对象签出的
 * 地址逐字节相同。
 *
 * 为什么需要它：AWS SigV4 预签名把签发时刻写进 `X-Amz-Date`，签名本身也由它推导，所以每调用一次
 * 就得到一个不同的 URL。而浏览器（以及 Cache API、CDN）是**按完整 URL 做缓存键**的——URL 一变
 * 就是全新资源，必然重新下载。于是列表页每进一次就把所有图重下一遍：实测本地相隔 3 秒的两次签发，
 * 路径相同而 `X-Amz-Date` 与签名完全不同；线上内容资产页仅海报就有 12 张、合计 16 MB
 * （单张均值 1.3 MB），这些字节在每次切回该页时全部重传。
 *
 * 对齐之后，同一窗口内的请求拿到完全一致的 URL，浏览器直接命中自己的 HTTP 缓存，不再发起下载。
 *
 * **有效期必须补偿，否则会造出快过期的地址。** 取整会把签发时刻往前挪最多一个窗口，若直接沿用原来的
 * expiresIn，在窗口末尾签出的地址就只剩很短的寿命（极端情况下几秒）。所以这里把有效期加上一个窗口
 * 长度：无论在窗口的哪个位置签发，拿到手的地址**至少**还有调用方要求的那么久可用。
 * 代价是最长寿命变成「原值 + 窗口」，这是为可缓存性付的、可预期的价格。
 *
 * 窗口按 UTC 绝对时间取整（而不是相对进程启动时间），因此多个 API 实例各自计算也会落在同一个窗口，
 * 签出的地址依然一致——否则负载均衡会让缓存命中率退回原点。
 */

/** 窗口长度。10 分钟：足够让一次浏览会话内的反复切换全部命中，又不会让地址的寿命长得离谱。 */
export const SIGNING_WINDOW_SECONDS = 10 * 60

/** 把某个时刻向下取整到所属窗口的起点。 */
export function signingWindowStart(now: Date, windowSeconds = SIGNING_WINDOW_SECONDS): Date {
  const windowMs = windowSeconds * 1000
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs)
}

/**
 * 补偿后的有效期：原值 + 一个窗口。
 * 保证在窗口任意位置签发的地址，剩余可用时间都不短于调用方要求的 `expiresInSeconds`。
 */
export function windowCompensatedExpiry(
  expiresInSeconds: number,
  windowSeconds = SIGNING_WINDOW_SECONDS,
): number {
  return expiresInSeconds + windowSeconds
}
