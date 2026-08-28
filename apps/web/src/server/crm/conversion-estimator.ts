export const CONVERSION_ESTIMATE_VERSION = "conversion-estimate/v1"

export interface ConversionEstimateInput {
  credibility: number | null
  maturity: number | null
  priority: number | null
  stage: string
  verificationStatus: string
  intent: string
  inboundCount: number
  outgoingCount: number
  lastInteractionAt: Date | null
  now?: Date
}

export interface ConversionEstimate {
  valuePercent: number | null
  state: "estimated" | "insufficient_data"
  label: string
  version: typeof CONVERSION_ESTIMATE_VERSION | null
  reasons: string[]
  asOf: string | null
  dataCompleteness: number
}

/**
 * Versioned, deterministic propensity estimate from persisted CRM facts. This is deliberately not
 * a calibrated probability: it never reads LLM/classifier confidence and never writes the existing
 * conversionProbability/calibrated fields.
 */
export function estimateConversion(input: ConversionEstimateInput): ConversionEstimate {
  const scores = [input.credibility, input.maturity, input.priority]
  const availableScores = scores.filter((value): value is number => typeof value === "number" && Number.isFinite(value))
  const hasBehavior = input.inboundCount > 0 || input.outgoingCount > 0
  const completenessParts = availableScores.length + (input.verificationStatus !== "unknown" ? 1 : 0)
    + (hasBehavior ? 1 : 0) + (input.intent ? 1 : 0) + (input.stage && input.stage !== "new" ? 1 : 0)
  const dataCompleteness = Math.round(completenessParts / 7 * 100)
  if (!availableScores.length && !hasBehavior) {
    return { valuePercent: null, state: "insufficient_data", label: "证据不足", version: null, reasons: ["暂无真实评分或互动"], asOf: null, dataCompleteness }
  }

  const reasons: string[] = []
  let value = 5
  if (input.credibility !== null) value += clamp(input.credibility) * 0.08
  if (input.maturity !== null) value += clamp(input.maturity) * 0.25
  if (input.priority !== null) value += clamp(input.priority) * 0.12
  if (input.inboundCount > 0) {
    value += 15 + Math.min(10, (input.inboundCount - 1) * 5)
    reasons.push(`客户真实回复 ${input.inboundCount} 次`)
  }
  const intentWeight: Record<string, number> = {
    "询盘": 12, "要资料": 10, "约会议": 15, "砍价": 8, "一般沟通": 3, "投诉": -15,
  }
  value += intentWeight[input.intent] ?? 0
  if (input.intent) reasons.push(`当前意图：${input.intent}`)
  if (input.verificationStatus === "verified") {
    value += 5
    reasons.push("联系人已验证")
  }
  const stageWeight: Record<string, number> = { verified: 8, qualified: 15, in_campaign: 5, disqualified: -30 }
  value += stageWeight[input.stage] ?? 0
  if (input.stage && input.stage !== "new") reasons.push(`线索阶段：${input.stage}`)
  if (input.lastInteractionAt) {
    const days = Math.max(0, ((input.now ?? new Date()).getTime() - input.lastInteractionAt.getTime()) / 86_400_000)
    if (days > 30) {
      value -= Math.min(20, Math.floor((days - 30) / 15) * 5 + 5)
      reasons.push(`最近互动距今 ${Math.floor(days)} 天`)
    }
  }
  if (input.priority !== null) reasons.push(`真实优先级 ${Math.round(input.priority)}`)
  const valuePercent = Math.round(Math.max(2, Math.min(85, value)))
  return {
    valuePercent,
    state: "estimated",
    label: "规则估计",
    version: CONVERSION_ESTIMATE_VERSION,
    reasons: reasons.slice(0, 5),
    asOf: (input.lastInteractionAt ?? input.now ?? new Date()).toISOString(),
    dataCompleteness,
  }
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value))
}
