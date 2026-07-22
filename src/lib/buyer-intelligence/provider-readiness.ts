import type { ProviderRuntime } from "./providers"
import { createApolloAdapter, createImportYetiAdapter } from "./providers"

export type BuyerProviderKey = "importyeti" | "apollo" | "google" | "linkedin"
export type BuyerProviderMode = "demo" | "manual" | "backend-required" | "live-ready" | "not-configured"
export type BuyerProviderTone = "success" | "warning" | "muted"

export interface BuyerProviderEnv {
  TRADE_DATA_PROVIDER?: string
  IMPORTYETI_API_KEY?: string
  IMPORTYETI_BASE_URL?: string
  CONTACT_DATA_PROVIDER?: string
  APOLLO_API_KEY?: string
  WEB_RESEARCH_PROVIDER?: string
  PROFESSIONAL_NETWORK_PROVIDER?: string
}

export interface BuyerProviderReadiness {
  key: BuyerProviderKey
  name: string
  role: string
  mode: BuyerProviderMode
  stateLabel: string
  tone: BuyerProviderTone
  canRunNow: boolean
  safeConfig: Record<string, string>
  requiredEnv: string[]
  nextAction: string
  notes: string[]
}

export interface BuyerUsageSnapshot {
  cards: readonly {
    label: string
    value: string
    note: string
  }[]
  notes: string[]
}

export function buildBuyerProviderReadiness(input: {
  runtime: ProviderRuntime
  env?: BuyerProviderEnv
}): BuyerProviderReadiness[] {
  const env = input.env ?? {}
  const tradeDataProvider = env.TRADE_DATA_PROVIDER?.trim().toLowerCase() || "mock"
  const contactProvider = env.CONTACT_DATA_PROVIDER?.trim().toLowerCase() || "manual"
  const webProvider = env.WEB_RESEARCH_PROVIDER?.trim().toLowerCase() || "manual"
  const networkProvider = env.PROFESSIONAL_NETWORK_PROVIDER?.trim().toLowerCase() || "manual"

  return [
    importYetiReadiness(input.runtime, env, tradeDataProvider),
    apolloReadiness(input.runtime, env, contactProvider),
    manualReadiness({
      key: "google",
      name: "Google 研究包",
      role: "官网、采购页、新闻和时机信号核验",
      provider: webProvider,
      liveProvider: "google",
      requiredEnv: ["WEB_RESEARCH_PROVIDER"],
      manualLabel: "手动查询包可用",
      nextAction: "复制查询包到合规的搜索工具；后续可接入批准的 Web Research Provider。",
    }),
    manualReadiness({
      key: "linkedin",
      name: "LinkedIn / Sales Navigator",
      role: "决策人搜索条件和手动触达入口",
      provider: networkProvider,
      liveProvider: "linkedin",
      requiredEnv: ["PROFESSIONAL_NETWORK_PROVIDER"],
      manualLabel: "手动搜索包可用",
      nextAction: "手动在 LinkedIn 或 Sales Navigator 执行搜索；不做未授权自动抓取。",
    }),
  ]
}

export function buildBuyerUsageSnapshot(input: {
  savedBuyerCount: number
  campaignDraftCount: number
  uniqueSearchCount: number
  cacheHitCount: number
}): BuyerUsageSnapshot {
  return {
    cards: [
      {
        label: "买家搜索项目",
        value: String(input.uniqueSearchCount),
        note: "按唯一搜索任务统计",
      },
      {
        label: "已缓存买家",
        value: String(input.savedBuyerCount),
        note: "重复打开优先读本地缓存",
      },
      {
        label: "活动草稿",
        value: String(input.campaignDraftCount),
        note: "已带入证据与推荐文案",
      },
      {
        label: "缓存复用",
        value: String(input.cacheHitCount),
        note: "减少重复 provider 调用",
      },
    ],
    notes: [
      "ImportYeti 用于买家进口记录，Apollo 用于联系人补全，Google/LinkedIn 当前以手动包方式运行。",
      "添加 live API key 后，后端应记录真实 credits、cache hit/miss 和 provider request id。",
    ],
  }
}

function importYetiReadiness(runtime: ProviderRuntime, env: BuyerProviderEnv, tradeDataProvider: string): BuyerProviderReadiness {
  if (tradeDataProvider === "mock") {
    return {
      key: "importyeti",
      name: "ImportYeti 买家情报",
      role: "美国进口商、采购活跃度、供应商集中度",
      mode: "demo",
      stateLabel: "演示数据可用",
      tone: "success",
      canRunNow: true,
      safeConfig: { TRADE_DATA_PROVIDER: "mock", IMPORTYETI_API_KEY: "[not required]" },
      requiredEnv: ["TRADE_DATA_PROVIDER=mock"],
      nextAction: "继续用演示数据跑完整工作流；上线前切换 TRADE_DATA_PROVIDER=importyeti。",
      notes: ["不会消耗外部 credits。", "演示数据走同一套搜索、评分、线索池和活动草稿流程。"],
    }
  }

  const adapter = createImportYetiAdapter({
    runtime,
    tradeDataProvider,
    hasApiKey: Boolean(env.IMPORTYETI_API_KEY),
  })
  const configured = adapter.status.state === "live-ready"
  const backendRequired = tradeDataProvider === "importyeti" && runtime === "browser" && Boolean(env.IMPORTYETI_API_KEY)

  return {
    key: "importyeti",
    name: "ImportYeti 买家情报",
    role: "美国进口商、采购活跃度、供应商集中度",
    mode: configured ? "live-ready" : backendRequired ? "backend-required" : "not-configured",
    stateLabel: configured ? "实时接口已就绪" : backendRequired ? "等待后端代理" : "需要配置",
    tone: configured ? "success" : "warning",
    canRunNow: configured,
    safeConfig: {
      TRADE_DATA_PROVIDER: tradeDataProvider || "[missing]",
      IMPORTYETI_API_KEY: env.IMPORTYETI_API_KEY ? "[configured]" : "[missing]",
      IMPORTYETI_BASE_URL: env.IMPORTYETI_BASE_URL || "[provider default]",
    },
    requiredEnv: ["TRADE_DATA_PROVIDER=importyeti", "IMPORTYETI_API_KEY", "IMPORTYETI_BASE_URL"],
    nextAction: backendRequired ? "前端不会直连 ImportYeti；需要后端 provider route 代理并记录用量。" : "添加 ImportYeti API Key 后切换为 live provider。",
    notes: adapter.status.reasons,
  }
}

function apolloReadiness(runtime: ProviderRuntime, env: BuyerProviderEnv, contactProvider: string): BuyerProviderReadiness {
  if (contactProvider !== "apollo") {
    return {
      key: "apollo",
      name: "Apollo 联系人补全",
      role: "按公司域名、采购职位和资历查找联系人",
      mode: "manual",
      stateLabel: "手动包可用",
      tone: "success",
      canRunNow: true,
      safeConfig: { CONTACT_DATA_PROVIDER: contactProvider, APOLLO_API_KEY: "[not required]" },
      requiredEnv: ["CONTACT_DATA_PROVIDER=manual"],
      nextAction: "当前生成 Apollo 查询包；添加 key 后可接入联系人补全适配器。",
      notes: ["不会把未验证邮箱标记成已验证。"],
    }
  }

  const adapter = createApolloAdapter({
    runtime,
    contactEnrichmentProvider: contactProvider,
    hasApiKey: Boolean(env.APOLLO_API_KEY),
  })
  const liveReady = adapter.status.state === "live-ready"
  const backendRequired = runtime === "browser" && Boolean(env.APOLLO_API_KEY)
  return {
    key: "apollo",
    name: "Apollo 联系人补全",
    role: "按公司域名、采购职位和资历查找联系人",
    mode: liveReady ? "live-ready" : backendRequired ? "backend-required" : "not-configured",
    stateLabel: liveReady ? "实时接口已就绪" : backendRequired ? "等待后端代理" : "需要配置",
    tone: liveReady ? "success" : "warning",
    canRunNow: liveReady,
    safeConfig: {
      CONTACT_DATA_PROVIDER: contactProvider,
      APOLLO_API_KEY: env.APOLLO_API_KEY ? "[configured]" : "[missing]",
    },
    requiredEnv: ["CONTACT_DATA_PROVIDER=apollo", "APOLLO_API_KEY"],
    nextAction: "用后端 route 调 Apollo，结果再回写线索联系人，不能在浏览器暴露 key。",
    notes: adapter.status.reasons,
  }
}

function manualReadiness(input: {
  key: "google" | "linkedin"
  name: string
  role: string
  provider: string
  liveProvider: string
  requiredEnv: string[]
  manualLabel: string
  nextAction: string
}): BuyerProviderReadiness {
  const liveConfigured = input.provider === input.liveProvider
  return {
    key: input.key,
    name: input.name,
    role: input.role,
    mode: liveConfigured ? "backend-required" : "manual",
    stateLabel: liveConfigured ? "等待合规后端" : input.manualLabel,
    tone: liveConfigured ? "warning" : "success",
    canRunNow: !liveConfigured,
    safeConfig: { provider: input.provider },
    requiredEnv: input.requiredEnv,
    nextAction: liveConfigured ? "需要接入合规 provider 后端；当前不要直接抓取网页。" : input.nextAction,
    notes: liveConfigured ? ["当前前端不会发起 live 抓取。"] : ["手动模式不消耗外部 credits。"],
  }
}
