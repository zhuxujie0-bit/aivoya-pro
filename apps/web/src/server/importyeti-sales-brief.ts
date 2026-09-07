import type { CompanyTradeDetail } from "./importyeti-company-profile"

export const IMPORTYETI_SALES_BRIEF_SCHEMA_VERSION = "importyeti-sales-brief-v1"

export interface ImportYetiSalesBrief {
  buyerSummary: string
  purchaseSignals: string[]
  productFocus: string[]
  supplierInsights: string[]
  targetRoles: string[]
  outreachAngle: string
  nextSteps: string[]
  cautions: string[]
  source: "openai" | "deterministic"
  model: string
  generatedAt: string
  schemaVersion: string
}

export interface ImportYetiSalesBriefEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  OPENAI_BASE_URL?: string
}

export interface GenerateImportYetiSalesBriefInput {
  detail: CompanyTradeDetail
  env: ImportYetiSalesBriefEnv
  fetch?: typeof fetch
  now: string
}

const DEFAULT_MODEL = "gpt-4.1-mini"

export async function generateImportYetiSalesBrief(
  input: GenerateImportYetiSalesBriefInput,
): Promise<ImportYetiSalesBrief> {
  const fallback = deterministicSalesBrief(input.detail, input.now)
  const apiKey = input.env.OPENAI_API_KEY?.trim()
  if (!apiKey || !input.fetch) return fallback

  const model = input.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL
  const baseUrl = (input.env.OPENAI_BASE_URL?.trim() || "https://api.openai.com").replace(/\/+$/u, "")
  try {
    const response = await input.fetch(`${baseUrl}/v1/responses`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        input: [
          {
            role: "system",
            content: [
              "You turn verified US customs company-profile evidence into a concise sales brief for a Chinese export sales representative.",
              "Use only supplied evidence. Never invent purchase intent, pain points, budgets, contacts, or supplier dissatisfaction.",
              "Write Simplified Chinese except company names, product terms, HS codes, and role titles.",
              "Return JSON only with string buyerSummary and string arrays purchaseSignals, productFocus, supplierInsights, targetRoles, nextSteps, cautions, plus string outreachAngle.",
              "Prioritize concrete shipment volume, recency, trend, products/HS codes, supplier concentration, new-supplier signals, China sourcing share, target roles, and an actionable first approach.",
            ].join(" "),
          },
          { role: "user", content: JSON.stringify(input.detail) },
        ],
        text: { format: { type: "json_object" } },
      }),
    })
    if (!response.ok) return fallback
    const payload = await response.json() as unknown
    const parsed = parseSalesBriefPayload(outputText(payload))
    if (!parsed) return fallback
    return {
      ...parsed,
      source: "openai",
      model,
      generatedAt: input.now,
      schemaVersion: IMPORTYETI_SALES_BRIEF_SCHEMA_VERSION,
    }
  } catch {
    return fallback
  }
}

function parseSalesBriefPayload(content: string): Omit<ImportYetiSalesBrief, "source" | "model" | "generatedAt" | "schemaVersion"> | null {
  if (!content) return null
  try {
    const value = JSON.parse(content) as Record<string, unknown>
    const buyerSummary = cleanString(value.buyerSummary)
    const outreachAngle = cleanString(value.outreachAngle)
    if (!buyerSummary || !outreachAngle) return null
    return {
      buyerSummary,
      purchaseSignals: stringArray(value.purchaseSignals),
      productFocus: stringArray(value.productFocus),
      supplierInsights: stringArray(value.supplierInsights),
      targetRoles: stringArray(value.targetRoles),
      outreachAngle,
      nextSteps: stringArray(value.nextSteps),
      cautions: stringArray(value.cautions),
    }
  } catch {
    return null
  }
}

function outputText(payload: unknown): string {
  if (!isRecord(payload)) return ""
  if (typeof payload.output_text === "string") return payload.output_text
  if (!Array.isArray(payload.output)) return ""
  for (const item of payload.output) {
    if (!isRecord(item) || !Array.isArray(item.content)) continue
    for (const content of item.content) {
      if (isRecord(content) && typeof content.text === "string") return content.text
    }
  }
  return ""
}

function deterministicSalesBrief(detail: CompanyTradeDetail, generatedAt: string): ImportYetiSalesBrief {
  const company = detail.profile.identity?.title || detail.slug
  const shipments = detail.totalShipments ?? detail.profile.shipmentSummary.totalShipments
  const recentTeu = detail.monthlyTeuRecent ?? detail.profile.shipmentSummary.monthlyTeuRecent
  const priorTeu = detail.monthlyTeuPrior ?? detail.profile.shipmentSummary.monthlyTeuPrior
  const chinaShare = detail.chinaShipmentSharePct ?? detail.profile.shipmentSummary.chinaShipmentSharePct
  const hsCodes = collectHsCodes(detail)
  const suppliers = detail.profile.suppliers.slice(0, 5).map((supplier) => supplier.name).filter(Boolean) as string[]
  const purchaseSignals = [
    shipments === undefined ? "" : `累计进口 ${formatNumber(shipments)} 票`,
    recentTeu === undefined ? "" : `近 12 个月月均 ${formatNumber(recentTeu)} TEU`,
    priorTeu === undefined ? "" : `前 12 个月月均 ${formatNumber(priorTeu)} TEU`,
    detail.lastShipmentDate ? `最近提单 ${detail.lastShipmentDate}` : "",
  ].filter(Boolean)
  const supplierInsights = [
    suppliers.length ? `主要供应商包括：${suppliers.join("、")}` : "",
    detail.newSupplierSignal ? "近期出现新增供应商，存在供应商评估或切换窗口。" : "",
    chinaShare === undefined ? "" : `中国采购占比约 ${formatNumber(chinaShare)}%。`,
  ].filter(Boolean)
  return {
    buyerSummary: `${company} 是累计进口 ${formatNumber(shipments ?? 0)} 票的持续采购方，适合以可验证的产品与供货能力切入。`,
    purchaseSignals,
    productFocus: hsCodes.length ? hsCodes : ["需根据 HS 编码和供应商明细进一步确认具体采购品类。"],
    supplierInsights,
    targetRoles: ["Procurement Director", "Strategic Sourcing Manager", "Supply Chain Manager"],
    outreachAngle: "用匹配的产品规格、样品验证、MOQ、交期和稳定供货能力切入采购团队。",
    nextSteps: ["确认重点 HS 编码对应的产品规格", "补全采购或战略寻源负责人", "准备目录、样品、MOQ 与交期方案"],
    cautions: [chinaShare !== undefined && chinaShare < 10 ? "当前中国采购占比较低，先验证供应商准入和切换意愿。" : "不要把海关活跃度直接表述为明确采购意向。"],
    source: "deterministic",
    model: "deterministic-v1",
    generatedAt,
    schemaVersion: IMPORTYETI_SALES_BRIEF_SCHEMA_VERSION,
  }
}

function collectHsCodes(detail: CompanyTradeDetail): string[] {
  const values: string[] = []
  const visit = (nodes: CompanyTradeDetail["profile"]["hsCodes"]) => {
    for (const node of nodes) {
      if (node.hsCode) values.push(`HS ${node.hsCode}${node.description ? ` · ${node.description}` : ""}`)
      visit(node.children)
    }
  }
  visit(detail.profile.hsCodes)
  return values.slice(0, 12)
}

function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(cleanString).filter(Boolean).slice(0, 12) : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 20 }).format(value)
}
