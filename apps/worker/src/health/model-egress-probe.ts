/**
 * 启动时探一次模型出网。
 *
 * 今天查到的根因是一个过期的本地代理端口：模型调用全部失败，抽取拿不到知识，产品概览、
 * 六维评分、内容生成因此一片空白——而 worker 启动日志、健康检查、界面都一声不吭，看起来
 * 就像「这个产品本来就没数据」。健康检查只探 PostgreSQL 和 Redis，从来没有探过出网。
 *
 * 这里刻意不把出网列为启动条件：模型服务短暂抖动就拒绝启动，比现在更糟——排队的作业连
 * 落库的机会都没有。探针只负责在启动日志里把话说清楚，让「一直是空的」有据可查。
 */
export interface ModelEgressProbeInput {
  /** 模型 base URL；未配置模型时传 undefined，探针直接跳过。 */
  readonly baseUrl?: string | undefined
  readonly apiKey?: string | undefined
  readonly fetchImpl: typeof fetch
  readonly timeoutMs?: number | undefined
}

export type ModelEgressProbeResult =
  | { readonly status: 'skipped'; readonly reason: 'not-configured' }
  | { readonly status: 'reachable'; readonly baseUrl: string; readonly durationMs: number }
  | { readonly status: 'unreachable'; readonly baseUrl: string; readonly durationMs: number; readonly detail: string }

const DEFAULT_TIMEOUT_MS = 5_000

export async function probeModelEgress(input: ModelEgressProbeInput): Promise<ModelEgressProbeResult> {
  const baseUrl = input.baseUrl?.trim()
  if (!baseUrl) return { status: 'skipped', reason: 'not-configured' }

  const started = Date.now()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  try {
    const response = await input.fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
      method: 'GET',
      signal: controller.signal,
      ...(input.apiKey ? { headers: { Authorization: `Bearer ${input.apiKey}` } } : {}),
    })
    const durationMs = Date.now() - started
    // 401/403 说明网络是通的，只是这个 key 不让列模型——那不是出网问题，别误报。
    if (response.ok || response.status === 401 || response.status === 403) {
      return { status: 'reachable', baseUrl, durationMs }
    }
    return { status: 'unreachable', baseUrl, durationMs, detail: `HTTP ${response.status}` }
  } catch (error) {
    return {
      status: 'unreachable',
      baseUrl,
      durationMs: Date.now() - started,
      // 只留错误类别与短消息：出网失败常把带凭据的 URL 塞进 cause，不能进日志。
      detail: error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error',
    }
  } finally {
    clearTimeout(timeout)
  }
}

/** 一行 JSON，和 worker 其它启动输出保持同一形状。 */
export function formatModelEgressProbe(result: ModelEgressProbeResult): string {
  if (result.status === 'skipped') {
    return `${JSON.stringify({ event: 'model_egress_probe', status: 'skipped', reason: result.reason })}\n`
  }
  if (result.status === 'reachable') {
    return `${JSON.stringify({
      event: 'model_egress_probe', status: 'reachable', baseUrl: result.baseUrl, durationMs: result.durationMs,
    })}\n`
  }
  return `${JSON.stringify({
    event: 'model_egress_probe',
    status: 'unreachable',
    baseUrl: result.baseUrl,
    durationMs: result.durationMs,
    detail: result.detail,
    // 说清后果，否则这行日志会被当成无关紧要的告警略过。
    impact: 'Knowledge extraction, scoring and content generation will produce empty results until egress is restored.',
    proxy: process.env.OPENAI_IMAGE_PROXY_URL ?? process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? null,
  })}\n`
}
