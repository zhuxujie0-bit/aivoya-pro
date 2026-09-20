/**
 * growth-run 的 OpenAI Agent 执行器（调用、JSON 解析、摘要提炼）。
 *
 * 从 growth-run-api.ts 纯搬迁而来，不改变任何逻辑。
 */

import type { AgentDef } from "./agent-defs"
import type { GrowthAgentKey, GrowthProduct } from "./types"
import { asArray, extractJsonObject, isRecord, parseJson, stringValue, truncate } from "./shared"

export function buildAgentUserContent(
  def: AgentDef,
  product: GrowthProduct,
  priorOutputs: Array<{ cnName: string; name: string; output: unknown }>,
): string {
  const knowledgeLines = [
    `产品名称：${product.productName}`,
    `一句话摘要：${product.summary}`,
    `整体可信度：${product.confidence}`,
    "析微七维知识：",
    `- 事实证据 facts: ${fmtArr(product.knowledge.facts)}`,
    `- 能力优势 advantages: ${fmtArr(product.knowledge.advantages)}`,
    `- 客户收益 benefits: ${fmtArr(product.knowledge.benefits)}`,
    `- 适用角色 roles: ${fmtArr(product.knowledge.roles)}`,
    `- 应用场景 scenarios: ${fmtArr(product.knowledge.scenarios)}`,
    `- 限制条件 limits: ${fmtArr(product.knowledge.limits)}`,
    `- 可信度依据 credibility: ${fmtArr(product.knowledge.credibility)}`,
  ].join("\n")

  const priorLines = priorOutputs
    .map((p) => `【${p.cnName} ${p.name} 的输出】\n${truncate(JSON.stringify(p.output), 3500)}`)
    .join("\n\n")

  return [
    knowledgeLines,
    "",
    "===== 上游 Agent 已产出的结果（请充分利用，保持一致） =====",
    priorLines,
    "",
    `===== 你的任务（${def.cnName} · ${def.name}） =====`,
    `请严格输出如下结构的 JSON 对象（只输出 JSON 本体）：`,
    def.schemaHint,
  ].join("\n")
}

function fmtArr(arr: string[]): string {
  return arr.length ? arr.join("；") : "（无）"
}

/* ============================== OpenAI 调用 ============================== */

export async function runAgentJson(input: {
  def: AgentDef
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  userContent: string
}): Promise<{ output: Record<string, unknown>; summary: string }> {
  const { def, baseUrl, model, apiKey, fetchImpl, userContent } = input

  const first = await callOpenAiJson({ baseUrl, model, apiKey, fetchImpl, system: def.system, userContent })
  let obj = extractJsonObject(first)
  if (!obj) {
    const retry = await callOpenAiJson({
      baseUrl,
      model,
      apiKey,
      fetchImpl,
      system:
        def.system +
        "\n\n重要：上一次输出无法被解析为合法 JSON。请只输出一个合法的 JSON 对象，不要任何多余字符、不要代码块围栏。",
      userContent,
    })
    obj = extractJsonObject(retry)
  }
  if (!obj) {
    throw new Error(`${def.cnName} 返回结果无法解析为 JSON。`)
  }

  const summary = deriveSummary(def.key, obj)
  return { output: obj, summary }
}

export async function callOpenAiJson(input: {
  baseUrl: string
  model: string
  apiKey: string
  fetchImpl: typeof fetch
  system: string
  userContent: string
}): Promise<string | null> {
  let response: Response
  try {
    response = await input.fetchImpl(`${input.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: input.model,
        // GPT-5.x models (e.g. gpt-5.6-luna) reject `max_tokens` (require `max_completion_tokens`)
        // and only allow the default temperature — using either broke every LLM agent with HTTP 400.
        // 4000 gives scoring agents (知音) room to emit many buyers without truncating the JSON.
        max_completion_tokens: 4000,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: input.userContent },
        ],
      }),
    })
  } catch (error) {
    throw new Error(`无法连接 OpenAI：${error instanceof Error ? error.message : String(error)}`)
  }
  const raw = await response.text()
  if (!response.ok) {
    throw new Error(`OpenAI 返回错误 HTTP ${response.status}：${raw.slice(0, 200)}`)
  }
  return readChatCompletion(parseJson(raw))
}

function readChatCompletion(payload: Record<string, unknown>): string | null {
  const choices = Array.isArray(payload.choices) ? payload.choices : []
  for (const choice of choices) {
    const record = choice && typeof choice === "object" ? (choice as Record<string, unknown>) : {}
    const message =
      record.message && typeof record.message === "object" ? (record.message as Record<string, unknown>) : {}
    const content = stringValue(message.content)
    if (content) return content
  }
  return null
}

/* ============================== 摘要提炼 ============================== */

export function deriveSummary(key: GrowthAgentKey, obj: Record<string, unknown>): string {
  switch (key) {
    case "guanlan": {
      const markets = asArray(obj.targetMarkets)
        .map((m) => (isRecord(m) ? stringValue(m.country) : undefined))
        .filter(Boolean)
      const kw = asArray(obj.searchKeywords).length
      return `锁定 ${markets.length} 个目标市场（${markets.slice(0, 3).join("、")}），提炼 ${kw} 组搜索关键词。`
    }
    case "lieying": {
      const buyers = asArray(obj.buyers)
      const names = buyers.map((b) => (isRecord(b) ? stringValue(b.company) : undefined)).filter(Boolean)
      return `发现 ${buyers.length} 家候选买家${names.length ? `（如 ${names.slice(0, 2).join("、")}）` : ""}。`
    }
    case "zhiyin": {
      const scored = asArray(obj.scored)
      const top = scored
        .map((s) => (isRecord(s) && typeof s.score === "number" ? s.score : 0))
        .sort((a, b) => b - a)[0]
      return `完成 ${scored.length} 家买家的价值匹配打分${top ? `，最高分 ${top}` : ""}。`
    }
    case "zhibi": {
      const n = asArray(obj.outreach).length
      return `生成 ${n} 条渠道原生触达文案（含产品证据引用）。`
    }
    case "shouheng": {
      const verdict = stringValue(obj.verdict) ?? "unknown"
      const blockers = asArray(obj.blockers).length
      return `合规审查结论：${verdict === "pass" ? "通过" : "需修正"}${blockers ? `，${blockers} 项阻断` : ""}。`
    }
    case "feishu": {
      const plan = asArray(obj.plan)
      return `制定 ${plan.length} 条渠道触达执行计划（仅计划，未实际发送）。`
    }
    case "fupan": {
      const rate = stringValue(obj.expectedReplyRate)
      const next = asArray(obj.nextActions).length
      return `完成闭环复盘${rate ? `，预期回复率 ${rate}` : ""}，给出 ${next} 项下一步行动。`
    }
    default:
      return "已完成。"
  }
}
