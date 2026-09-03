import type { VerificationStatus } from "@/data/mock"
import type { Lead, LeadStageEx } from "./leads-data"
import { task3SearchResultToDisplayResult, type Task3DisplayResult } from "../search/task3-real-data-workflow"

/**
 * Shape a persisted lead like a Task 3 search result so the search view-model
 * builders (profiles / customers / dossiers) can render it in CompanyDrawer.
 */
export function leadRecordToDisplayResult(value: unknown): Task3DisplayResult {
  const row = recordValue(value)
  const evidence = arrayValue(row.evidence).map(recordValue)
  return task3SearchResultToDisplayResult({
    ...row,
    intelligence: {
      companyOverview: stringValue(recordValue(row.company).description),
      evidenceSummary: evidence.map((item) => stringValue(item.claim)).filter(Boolean),
      whyMatches: [],
      dataSources: arrayValue(row.sourceIds),
    },
  })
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

  return {
    id: stringValue(row.id) || `task3-${stringValue(company.name)}`,
    company: stringValue(company.name) || "未命名公司",
    country: country === "United States" ? "美国" : country || "—",
    countryIso: country === "United States" ? "US" : (country.slice(0, 2).toUpperCase() || "—"),
    role: stringValue(company.category) || "真实数据线索",
    contact: {
      name: stringValue(contact.fullName) || "待补全联系人",
      title: stringValue(contact.title) || "采购 / 负责人",
    },
    verification: [phoneVerification, emailVerification, customsVerification],
    scores: {
      credibility: numberValue(scores.credibility),
      maturity: numberValue(scores.maturity),
      priority: numberValue(scores.priority),
    },
    stage: mapStage(stringValue(row.stage)),
    source: fromOverseas ? "海外线索" : manuallyAdded ? "手动添加" : fromDesktop ? "桌面端导入" : "搜索",
    relationTypes,
    lastActivity: fromOverseas ? "海外线索" : manuallyAdded ? "手动添加客户 · 刚刚" : fromDesktop ? "桌面端导入" : "搜索",
    phone: stringValue(company.phone) || stringValue(contact.phone)
      ? {
        number: stringValue(company.phone) || stringValue(contact.phone),
        status: phoneVerification === "pass" ? "已验证" : phoneVerification === "fail" ? "无效" : "待验证",
        region: [stringValue(company.city), stringValue(company.state), country].filter(Boolean).join(", "),
        lineType: "公开号码",
        verifiedAt: capturedAt.slice(0, 10) || "待验证",
      }
      : null,
    email: stringValue(contact.email)
      ? {
        address: stringValue(contact.email),
        format: true,
        mx: emailVerification === "pass",
        smtp: emailVerification === "pass",
        risk: emailVerification === "pass" ? "低" : emailVerification === "fail" ? "高" : "中",
        disposable: false,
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
          : { failReason: customsVerification === "fail" ? "海关贸易数据未验证通过" : "暂无确定的海关贸易记录" }),
      },
    nextReview: "2026-07-29",
    ...(stringValue(row.ownerMemberId) ? { ownerMemberId: stringValue(row.ownerMemberId) } : {}),
    ...(stringValue(row.ownerName) ? { ownerName: stringValue(row.ownerName) } : {}),
    intentProducts: evidence.map((item) => stringValue(item.claim)).filter(Boolean).slice(0, 3),
    campaign: "待加入首轮触达活动",
    timeline: [
      {
        date: capturedAt.slice(5, 10) || "今天",
        text: fromOverseas ? "海外线索入池" : manuallyAdded ? "手动添加客户入池" : fromDesktop ? "桌面端导入" : "搜索",
        current: true,
      },
      ...evidence.slice(0, 2).map((item) => ({
        date: stringValue(item.capturedAt).slice(5, 10) || "证据",
        text: stringValue(item.claim),
      })),
    ],
    aiInsight: evidence[0]
      ? `建议先复核联系人，再基于证据切入：${stringValue(evidence[0].claim)}`
      : "真实数据线索已入池，建议先运行三级验证再进入触达序列。",
    dealProbability: Math.min(45, Math.max(6, Math.round(numberValue(scores.priority) * 0.35))),
  }
}

function mapStage(stage: string): LeadStageEx {
  if (stage === "verified" || stage === "qualified") return "已验证"
  if (stage === "in_campaign") return "已触达"
  if (stage === "disqualified") return "高风险"
  return "新发现"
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
