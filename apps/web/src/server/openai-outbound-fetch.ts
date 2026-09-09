import { ProxyAgent, fetch as proxiedFetch, type Dispatcher } from "undici"

/**
 * OpenAI 出网在部分部署环境需要经代理（OPENAI_IMAGE_PROXY_URL / HTTPS_PROXY）。
 * Node 原生 fetch 不读代理环境变量，因此这里显式构建 undici ProxyAgent——worker 侧
 * (`apps/worker/src/content-assets/runtime/providers.ts`) 早就这么做了，web 服务端的
 * OpenAI 调用（活动文案、增长建议、growth-run、产品解析）此前一直漏掉，在需要代理的
 * 环境里会直接抛 fetch failed。
 *
 * 同一个 runtime 的 fetch 往往既打外网也打本机 canonical API，所以代理必须按目标主机
 * 选择：只有非回环、非私网地址才走代理，否则本机请求会被塞进代理而失败。
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "0.0.0.0"])

function isDirectHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "")
  if (LOOPBACK_HOSTS.has(host)) return true
  if (host.endsWith(".local") || host.endsWith(".internal")) return true
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true
  return false
}

function targetHostname(input: Parameters<typeof fetch>[0]): string | undefined {
  const raw = typeof input === "string" ? input
    : input instanceof URL ? input.href
    : (input as Request).url
  try {
    return new URL(raw).hostname
  } catch {
    return undefined
  }
}

export function resolveOutboundProxyUrl(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const candidate = env.OPENAI_IMAGE_PROXY_URL || env.HTTPS_PROXY || env.https_proxy
  return candidate?.trim() || undefined
}

/**
 * 构建一个按目标主机分流的 fetch。没有配置代理时原样返回全局 fetch，行为不变。
 */
export function createOutboundFetch(
  env: Record<string, string | undefined> = process.env,
): typeof fetch {
  const proxyUrl = resolveOutboundProxyUrl(env)
  if (!proxyUrl) return (input, init) => globalThis.fetch(input, init)

  // node_modules 的 undici 与 Node 内置 fetch 可能版本不一致（dispatcher 接口不互通），
  // 因此代理路径整体换用 undici 自带的 fetch，保证 ProxyAgent 与传输层同版本。
  let dispatcher: Dispatcher | undefined
  return (input, init) => {
    const hostname = targetHostname(input)
    if (!hostname || isDirectHost(hostname)) return globalThis.fetch(input, init)
    dispatcher ??= new ProxyAgent(proxyUrl)
    return proxiedFetch(
      input as never,
      { ...(init as never as Record<string, unknown>), dispatcher } as never,
    ) as unknown as Promise<Response>
  }
}

/**
 * 进程级共享实例，供 vite.config.ts 装配各 runtime、以及自带 fetch 回落的模块使用。
 *
 * 注意：代理地址在模块加载时读取，所以启动器必须在 import 之前把 .env 写进
 * process.env（`start-local.mjs` 通过子进程 env 传入，满足这一点）。若之后改为
 * 加载顺序更晚的 dotenv，这里会静默退回直连。
 */
export const outboundFetch: typeof fetch = createOutboundFetch()
