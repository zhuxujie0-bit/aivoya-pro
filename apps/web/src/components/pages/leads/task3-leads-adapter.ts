import { countryIso } from "@/lib/country-iso"
import { isDisposableEmail, isEmailSyntaxValid } from "@/lib/email/email-syntax"
import type { VerificationStatus } from "@/data/mock"
import { originalText } from "@/i18n/types"
import { setLeadPresentation, type Lead, type LeadPresentation, type LeadStageEx } from "./leads-data"
import { task3SearchResultToDisplayResult, type Task3DisplayResult } from "../search/task3-real-data-workflow"

export interface LeadDrawerSourceProvenance {
  rawCountry: string
  missingContactName: boolean
  missingContactTitle: boolean
}

const DRAWER_SOURCE_PROVENANCE = new WeakMap<Task3DisplayResult, LeadDrawerSourceProvenance>()

/**
 * Shape a persisted lead like a Task 3 search result so the search view-model
 * builders (profiles / customers / dossiers) can render it in CompanyDrawer.
 */
export function leadRecordToDisplayResult(value: unknown): Task3DisplayResult {
  const row = recordValue(value)
  const company = recordValue(row.company)
  const contact = recordValue(row.contact)
  const evidence = arrayValue(row.evidence).map(recordValue)
  const result = task3SearchResultToDisplayResult({
    ...row,
    intelligence: {
      companyOverview: stringValue(recordValue(row.company).description),
      evidenceSummary: evidence.map((item) => stringValue(item.claim)).filter(Boolean),
      whyMatches: [],
      dataSources: arrayValue(row.sourceIds),
    },
  })
  DRAWER_SOURCE_PROVENANCE.set(result, {
    rawCountry: stringValue(company.country),
    missingContactName: !stringValue(contact.fullName),
    missingContactTitle: !stringValue(contact.title),
  })
  return result
}

export function getLeadDrawerSourceProvenance(result: Task3DisplayResult): LeadDrawerSourceProvenance | undefined {
  return DRAWER_SOURCE_PROVENANCE.get(result)
}

export function task3LeadToLead(value: unknown): Lead {
  const row = recordValue(value)
  const company = recordValue(row.company)
  const contact = recordValue(row.contact)
  const scores = recordValue(row.scores)
  const evidence = arrayValue(row.evidence).map(recordValue)
  const sourceIds = arrayValue(row.sourceIds).map(stringValue)
  const country = stringValue(company.country)
  const capturedAt = stringValue(evidence[0]?.capturedAt)
  // Provenance belongs to the Lead itself, not every company-level evidence row. A newly imported
  // overseas company can dedup into an existing company; that must not relabel the original lead.
  const fromOverseas = sourceIds.some((id) => id.startsWith("overseas-"))
  const manuallyAdded = evidence.some((item) => stringValue(item.providerId) === "manual")
  const fromDesktop = evidence.some((item) => stringValue(item.providerId) === "desktop")
  const verification = recordValue(row.verification)
  const relationTypes = arrayValue(row.myRelations)
    .map((item) => stringValue(recordValue(item).relationType))
    .filter((item): item is 'SEARCHED' | 'CLAIMED' | 'IMPORTED' => ['SEARCHED', 'CLAIMED', 'IMPORTED'].includes(item))
  const phoneVerification = mapVerificationStatus(stringValue(verification.phone))
  const emailVerification = mapVerificationStatus(stringValue(verification.email))
  const customsVerification = mapVerificationStatus(stringValue(verification.reverseEvidence))
  const customsEvidence = evidence.find((item) => stringValue(item.providerId) === "importyeti")
  const tradeStats = recordValue(company.tradeStats)

  const lead: Lead = {
    id: stringValue(row.id) || `task3-${stringValue(company.name)}`,
    company: stringValue(company.name) || originalText("未命名公司"),
    country: country === "United States" ? originalText("美国") : country || "—",
    // 合并取舍：countryIso 用 #17 的映射表（旧的 slice 会把 Poland 截成 PO、Germany 截成 GE），
    // role 文案用 #9 的「客户」口径。两个 PR 改的是相邻两行的不同东西，各取其一。
    countryIso: countryIso(country),
    role: stringValue(company.category) || originalText("真实数据客户"),
    contact: {
      // 知道具体是谁就写人名，只有公司邮箱就写邮箱地址——两者都是「我们确实掌握的标识」。
      // 不写「待补全联系人」：收件人只留 info@ 这类公司邮箱是外贸常态，不是数据缺陷，
      // 而且这行字会一路带进开发任务受众、会话标题等所有下游展示。
      // 存量数据里桌面端同步曾把「待补全联系人」当姓名写进库，所以不能只判空——
      // 这类占位语要和空值一样对待（项目其他模块已有同款哨兵判断）。
      name: contactDisplayName(contact),
      title: stringValue(contact.title) || originalText("采购 / 负责人"),
    },
    verification: [phoneVerification, emailVerification, customsVerification],
    scores: {
      credibility: numberValue(scores.credibility),
      maturity: numberValue(scores.maturity),
      priority: numberValue(scores.priority),
    },
    stage: mapStage(stringValue(row.stage)),
    source: fromOverseas ? originalText("海外线索") : manuallyAdded ? originalText("手动添加") : fromDesktop ? originalText("桌面端导入") : originalText("搜索"),
    relationTypes,
    lastActivity: fromOverseas ? originalText("海外线索") : manuallyAdded ? originalText("手动添加客户 · 刚刚") : fromDesktop ? originalText("桌面端导入") : originalText("搜索"),
    phone: stringValue(company.phone) || stringValue(contact.phone)
      ? {
        number: stringValue(company.phone) || stringValue(contact.phone),
        status: phoneVerification === "pass" ? originalText("已验证") : phoneVerification === "fail" ? originalText("无效") : originalText("待验证"),
        region: [stringValue(company.city), stringValue(company.state), country].filter(Boolean).join(", "),
        lineType: originalText("公开号码"),
        verifiedAt: capturedAt.slice(0, 10) || originalText("待验证"),
      }
      : null,
    // format 与 disposable 此前是写死的 true / false：不管填什么地址，界面都盖一个
    // 「格式 ✓」「非一次性邮箱」。同一张卡片里 mx / smtp 是真的，于是四个结论里两真两假，
    // 用户没法分辨哪个能信。现在两者都按地址真算。
    email: stringValue(contact.email)
      ? {
        address: stringValue(contact.email),
        format: isEmailSyntaxValid(stringValue(contact.email)),
        mx: emailVerification === "pass",
        smtp: emailVerification === "pass",
        risk: emailVerification === "pass" ? originalText("低") : emailVerification === "fail" ? originalText("高") : originalText("中"),
        disposable: isDisposableEmail(stringValue(contact.email)),
      }
      : null,
    customs: customsVerification === "pending" && !customsEvidence
      ? null
      : {
        ok: customsVerification === "pass",
        ...(numberValue(tradeStats.shipments) > 0 ? { shipments: numberValue(tradeStats.shipments) } : {}),
        ...(stringValue(tradeStats.hsCode) ? { hsCode: stringValue(tradeStats.hsCode) } : {}),
        ...(customsVerification === "pass"
          ? {}
          : { failReason: customsVerification === "fail" ? originalText("海关贸易数据未验证通过") : originalText("暂无确定的海关贸易记录") }),
      },
    nextReview: "2026-07-29",
    ...(stringValue(row.ownerMemberId) ? { ownerMemberId: stringValue(row.ownerMemberId) } : {}),
    ...(stringValue(row.ownerName) ? { ownerName: stringValue(row.ownerName) } : {}),
    intentProducts: evidence.map((item) => stringValue(item.claim)).filter(Boolean).slice(0, 3),
    campaign: originalText("待加入首轮触达活动"),
    timeline: [
      {
        date: capturedAt.slice(5, 10) || originalText("今天"),
        text: fromOverseas ? originalText("海外线索入池") : manuallyAdded ? originalText("手动添加客户入池") : fromDesktop ? originalText("桌面端导入") : originalText("搜索"),
        current: true,
      },
      ...evidence.slice(0, 2).map((item) => ({
        date: stringValue(item.capturedAt).slice(5, 10) || originalText("证据"),
        text: stringValue(item.claim),
      })),
    ],
    aiInsight: evidence[0]
      ? `${originalText("建议先复核联系人，再基于证据切入：")}${stringValue(evidence[0].claim)}`
      : originalText("真实数据客户已入库，建议先运行三级验证再进入触达序列。"),
    dealProbability: Math.min(45, Math.max(6, Math.round(numberValue(scores.priority) * 0.35))),
  }

  const presentation: LeadPresentation = {
    ...(!stringValue(company.name) ? { company: { key: 'leads.unnamedCompany' } } : {}),
    ...(country === "United States" ? { country: { key: 'leads.countryUnitedStates' } } : {}),
    ...(!stringValue(company.category) ? { role: { key: 'leads.realDataLead' } } : {}),
    // 没有人名时不再覆盖成「待补全联系人」——底层已降级为邮箱地址，直接显示它即可。
    // 只有连邮箱都没有时才留空（由渲染层省略），而能进客户库的客户本就有邮箱。
    ...(!stringValue(contact.title) ? { contactTitle: { key: 'leads.procurementOrOwner' } } : {}),
    lastActivity: { key: fromOverseas ? 'leads.sourceOverseas' : manuallyAdded ? 'leads.manualCustomerJustNow' : fromDesktop ? 'leads.sourceDesktopImport' : 'leads.sourceSearch' },
    ...(lead.phone ? {
      phone: {
        status: { key: phoneVerification === "pass" ? 'leads.phoneVerified' : phoneVerification === "fail" ? 'leads.phoneInvalid' : 'leads.pendingVerification' },
        lineType: { key: 'leads.publicNumber' },
        ...(!capturedAt.slice(0, 10) ? { verifiedAt: { key: 'leads.pendingVerification' } } : {}),
      },
    } : {}),
    ...(customsVerification !== "pass" && lead.customs ? {
      customsFailReason: { key: customsVerification === "fail" ? 'leads.customsNotVerified' : 'leads.noConfirmedCustomsRecords' },
    } : {}),
    campaign: { key: 'leads.pendingFirstOutreachCampaign' },
    timeline: [
      {
        ...(!capturedAt.slice(5, 10) ? { date: { key: 'leads.today' } } : {}),
        text: { key: fromOverseas ? 'leads.timelineOverseasAdded' : manuallyAdded ? 'leads.timelineManualAdded' : fromDesktop ? 'leads.sourceDesktopImport' : 'leads.sourceSearch' },
      },
      ...evidence.slice(0, 2).map((item) => ({
        ...(!stringValue(item.capturedAt).slice(5, 10) ? { date: { key: 'leads.evidence' } } : {}),
      })),
    ],
  }
  return setLeadPresentation(lead, presentation)
}

function mapStage(stage: string): LeadStageEx {
  if (stage === "verified" || stage === "qualified") return originalText("已验证")
  if (stage === "in_campaign") return originalText("已触达")
  if (stage === "disqualified") return originalText("高风险")
  return originalText("新发现")
}

function mapVerificationStatus(status: string): VerificationStatus {
  if (status === "verified") return "pass"
  if (status === "undeliverable") return "fail"
  return "pending"
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0
}

/** 姓名 → 邮箱 → 空。把占位语「待补全联系人」视同没有姓名。全站共用，勿在各处重写。 */
export function contactDisplayName(contact: Record<string, unknown>): string {
  const name = stringValue(contact.fullName)
  if (name && name !== "待补全联系人") return name
  return stringValue(contact.email) || ""
}
