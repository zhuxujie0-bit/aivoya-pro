import type { Lead } from "./leads-data"

export const VOYA_IMPORTED_LEAD_TOTAL = 100_000
export const VOYA_VISIBLE_LEAD_LIMIT = 2_000

type VoyaTenant = "auto" | "hardware"

export interface VoyaSeedLead {
  id: string
  company: string
  contact: string
  email: string
  country: string
  industry: string
  title: string
  source: string
  verifyStatus: string
  icpScore: number
  stage: string
  dedupKey: string
}

const NAME_A = [
  "Summit", "Liberty", "Apex", "Ironclad", "Precision", "Midwest", "Pacific",
  "Frontier", "Titan", "Blue Ridge", "Great Lakes", "Empire", "Sierra",
  "Cascade", "Redwood", "Anchor", "Vanguard", "Keystone", "Cornerstone",
  "Patriot", "Heartland", "Coastal", "Northstar", "Granite", "Eagle",
]

const NAME_B: Record<string, string[]> = {
  "auto-parts": ["Auto Parts", "Motor Supply", "Automotive Group", "Car Components", "Parts Distributors"],
  machinery: ["Machinery", "Equipment Co", "Industrial Supply", "Power Systems"],
  hardware: ["Hardware", "Building Supply", "Home & Hardware", "Supply Co"],
  molds: ["Mold Works", "Tool & Die", "Precision Molding", "Plastics Group"],
  tools: ["Tooling", "Tool Supply", "Cutting Tools", "Workshop Supply"],
  fasteners: ["Fasteners", "Bolt & Nut Co", "Fastening Systems", "Industrial Fasteners"],
  electronics: ["Electronics", "Component Supply", "Circuit Systems", "Automation Parts"],
  packaging: ["Packaging Supply", "Container Group", "Label & Pack", "Fulfillment Supply"],
  furniture: ["Furniture Supply", "Office Interiors", "Contract Furnishings", "Home Goods"],
  textiles: ["Textile Supply", "Fabric Group", "Apparel Source", "Soft Goods"],
  medical: ["Medical Supply", "Clinical Products", "Healthcare Equipment", "Device Distribution"],
  solar: ["Solar Supply", "Energy Systems", "PV Components", "Renewable Hardware"],
  agriculture: ["Agri Supply", "Farm Equipment", "Irrigation Systems", "Harvest Parts"],
  marine: ["Marine Supply", "Boat Components", "Dock Equipment", "Waterfront Hardware"],
  construction: ["Construction Supply", "Contractor Depot", "Site Equipment", "Building Products"],
}

const FIRST = ["James", "Mary", "Robert", "Jennifer", "Michael", "Linda", "David", "Patricia", "John", "Susan", "Daniel", "Karen", "Mark", "Nancy", "Paul", "Lisa", "Steven", "Sandra", "Kevin", "Donna"]
const LAST = ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis", "Rodriguez", "Martinez", "Wilson", "Anderson", "Taylor", "Thomas", "Moore", "Jackson", "White", "Harris", "Martin", "Thompson"]
const TITLES = ["Purchasing Manager", "Procurement Director", "Sourcing Manager", "Buyer", "Owner", "VP Supply Chain", "Operations Manager", "Import Manager", "Category Manager", "CEO"]
const COUNTRIES = ["US", "US", "US", "US", "US", "US", "US", "CA", "MX", "GB", "DE", "AU"]
const SOURCES = ["智能客户搜索", "线索雷达", "导入"]
const VERIFY = ["verified", "verified", "verified", "risky", "unverified"]
const STAGES = ["new", "new", "contacted", "contacted", "opened", "replied", "quoted", "won", "lost"]

const AUTO_INDUSTRIES = [
  "auto-parts",
  "machinery",
  "electronics",
  "packaging",
  "solar",
  "construction",
  "agriculture",
  "marine",
]
const HW_INDUSTRIES = [
  "hardware",
  "molds",
  "tools",
  "fasteners",
  "furniture",
  "textiles",
  "medical",
  "electronics",
  "packaging",
  "construction",
]

const COUNTRY_LABELS: Record<string, string> = {
  US: "美国",
  CA: "加拿大",
  MX: "墨西哥",
  GB: "英国",
  DE: "德国",
  AU: "澳大利亚",
}

const INDUSTRY_LABELS: Record<string, string> = {
  "auto-parts": "汽车配件",
  machinery: "机械设备",
  hardware: "五金建材",
  molds: "精密模具",
  tools: "工具刀具",
  fasteners: "紧固件",
  electronics: "电子元器件",
  packaging: "包装材料",
  furniture: "家具家居",
  textiles: "纺织服装",
  medical: "医疗用品",
  solar: "光伏新能源",
  agriculture: "农业设备",
  marine: "船舶用品",
  construction: "建筑工程",
}

const AUTO_ICP = {
  countries: ["US"],
  industries: ["auto-parts", "machinery"],
  titles: ["Purchasing", "Procurement", "Buyer", "Owner", "Sourcing", "Import"],
}

const HARDWARE_ICP = {
  countries: ["US"],
  industries: ["hardware", "molds", "tools", "fasteners"],
  titles: ["Purchasing", "Procurement", "Buyer", "Owner", "Sourcing", "Import"],
}

export function generateVoyaSeedLead(tenant: VoyaTenant, index: number): VoyaSeedLead {
  const industries = tenant === "auto" ? AUTO_INDUSTRIES : HW_INDUSTRIES
  const industry = industries[index % industries.length]
  const company = `${NAME_A[index % NAME_A.length]} ${NAME_B[industry][Math.floor(index / NAME_A.length) % NAME_B[industry].length]} ${String(index + 1).padStart(6, "0")}`
  const first = FIRST[index % FIRST.length]
  const last = LAST[Math.floor(index / FIRST.length) % LAST.length]
  const domain = `${slug(company).slice(0, 28)}.com`
  const email = `${first.toLowerCase()}.${last.toLowerCase()}.${index + 1}@${domain}`
  const country = COUNTRIES[index % COUNTRIES.length]
  const title = TITLES[Math.floor(index / 7) % TITLES.length]
  const verifyStatus = VERIFY[index % VERIFY.length]
  const stage = STAGES[Math.floor(index / 11) % STAGES.length]
  const source = SOURCES[index % SOURCES.length]
  const icp = tenant === "auto" ? AUTO_ICP : HARDWARE_ICP

  return {
    id: `voya-${tenant}-${String(index + 1).padStart(6, "0")}`,
    company,
    contact: `${first} ${last}`,
    email,
    country,
    industry,
    title,
    source,
    verifyStatus,
    icpScore: icpScore({ country, industry, title, verifyStatus }, icp),
    stage,
    dedupKey: dedupKey({ company, email }),
  }
}

export function generateVoyaAivoyaLeads(limit = VOYA_VISIBLE_LEAD_LIMIT): Lead[] {
  const safeLimit = Math.max(0, Math.min(VOYA_IMPORTED_LEAD_TOTAL, Math.round(limit)))
  const autoCount = Math.min(70_000, Math.ceil(safeLimit * 0.7))
  const hardwareCount = Math.max(0, safeLimit - autoCount)
  return [
    ...Array.from({ length: autoCount }, (_, index) => voyaSeedLeadToAivoyaLead(generateVoyaSeedLead("auto", index))),
    ...Array.from({ length: hardwareCount }, (_, index) => voyaSeedLeadToAivoyaLead(generateVoyaSeedLead("hardware", index))),
  ]
}

export function voyaSeedLeadToAivoyaLead(lead: VoyaSeedLead): Lead {
  const verified = lead.verifyStatus === "verified"
  const risky = lead.verifyStatus === "risky"
  const country = COUNTRY_LABELS[lead.country] ?? lead.country
  const role = INDUSTRY_LABELS[lead.industry] ?? lead.industry
  const domain = lead.email.split("@")[1] ?? ""

  return {
    id: lead.id,
    company: lead.company,
    country,
    countryIso: lead.country,
    role,
    contact: {
      name: lead.contact,
      title: lead.title,
    },
    verification: ["pending", verified ? "pass" : risky ? "fail" : "pending", "pending"],
    scores: {
      credibility: lead.icpScore,
      maturity: maturityScore(lead),
      priority: lead.icpScore,
    },
    stage: stageLabel(lead.stage),
    source: "Voya",
    lastActivity: `Voya ${lead.source}导入 · ${stageLabel(lead.stage)}`,
    phone: null,
    email: {
      address: lead.email,
      format: true,
      mx: verified,
      smtp: verified,
      risk: verified ? "低" : risky ? "高" : "中",
      disposable: false,
    },
    customs: null,
    nextReview: "2026-07-29",
    intentProducts: productsForIndustry(lead.industry),
    campaign: lead.stage === "contacted" || lead.stage === "opened" ? "Voya 已触达线索复盘" : "待加入首轮触达活动",
    timeline: [
      { date: "Voya", text: `原始来源：${lead.source}` },
      { date: "评分", text: `ICP ${lead.icpScore} · ${role} · ${lead.title}` },
      { date: "邮箱", text: `${domain || "邮箱域名待确认"} · ${verified ? "已验证" : risky ? "风险" : "未验证"}`, current: true },
    ],
    aiInsight: `${country}${role}线索，联系人职位为 ${lead.title}。建议按 Voya ICP 评分优先处理，先复核邮箱和公司域名后进入触达。`,
    dealProbability: Math.min(48, Math.max(4, Math.round(lead.icpScore * 0.36))),
  }
}

export function getVoyaLeadLibraryStats() {
  return {
    total: VOYA_IMPORTED_LEAD_TOTAL,
    visible: VOYA_VISIBLE_LEAD_LIMIT,
    tenants: [
      { key: "auto", name: "宁波锦程汽配有限公司", total: 70_000 },
      { key: "hardware", name: "台州精工五金模具有限公司", total: 30_000 },
    ],
    industries: Array.from(new Set([...AUTO_INDUSTRIES, ...HW_INDUSTRIES])),
  }
}

function maturityScore(lead: VoyaSeedLead): number {
  const stageBoost: Record<string, number> = {
    new: 0,
    contacted: 8,
    opened: 14,
    replied: 22,
    quoted: 28,
    won: 34,
    lost: -12,
  }
  return Math.max(0, Math.min(100, Math.round(55 + (stageBoost[lead.stage] ?? 0) + (lead.verifyStatus === "verified" ? 29 : lead.verifyStatus === "risky" ? 12 : 4))))
}

function stageLabel(stage: string): Lead["stage"] {
  if (stage === "contacted" || stage === "opened") return "已触达"
  if (stage === "replied") return "已回复"
  if (stage === "quoted") return "询盘中"
  if (stage === "won") return "成交"
  if (stage === "lost") return "高风险"
  return "新发现"
}

function productsForIndustry(industry: string): string[] {
  const map: Record<string, string[]> = {
    "auto-parts": ["刹车片", "轮毂轴承", "悬挂系统"],
    machinery: ["机械设备", "工业零部件"],
    hardware: ["五金冲压件", "建筑五金"],
    molds: ["精密模具", "塑料模具"],
    tools: ["刀具", "工具配件"],
    fasteners: ["紧固件", "螺栓螺母"],
    electronics: ["电子元器件", "自动化配件"],
    packaging: ["包装材料", "标签耗材"],
    furniture: ["家具配件", "家居用品"],
    textiles: ["纺织面料", "服装辅料"],
    medical: ["医疗耗材", "设备配件"],
    solar: ["光伏支架", "新能源配件"],
    agriculture: ["农机配件", "灌溉系统"],
    marine: ["船舶五金", "码头设备"],
    construction: ["建筑材料", "工程设备"],
  }
  return map[industry] ?? [industry]
}

function dedupKey(lead: { company: string; email: string }): string {
  return `${norm(lead.company)}|${norm(lead.email)}`
}

function icpScore(
  lead: { country: string; industry: string; title: string; verifyStatus: string },
  icp: { countries: string[]; industries: string[]; titles: string[] },
): number {
  let score = 0
  if (icp.countries.some((country) => norm(country) === norm(lead.country))) score += 25
  if (icp.industries.some((industry) => norm(industry) === norm(lead.industry))) score += 30
  if (icp.titles.some((title) => norm(lead.title).includes(norm(title)))) score += 30
  if (norm(lead.verifyStatus) === "verified") score += 15
  else if (norm(lead.verifyStatus) === "risky") score += 7
  return Math.max(0, Math.min(100, Math.round(score)))
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "")
}

function norm(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim()
}
