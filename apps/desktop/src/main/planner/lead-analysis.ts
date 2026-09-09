import type { LeadCandidatePayload } from '@aivoya/contracts'
import type { ChatModel } from '../ai-models.js'

const SOCIAL_KINDS = new Set(['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'tiktok', 'pinterest', 'xing'])

// 采集完成后，把这批线索交给 DeepSeek 写一段自然语言的「汇报 + 推荐」。
// 只喂摘要（公司名/域名/简介/联系方式数量/地区/角色），不发全文；失败返回 null，由调用方静默跳过。
export async function analyzeLeads(input: {
  readonly query: string
  readonly locale: 'zh-CN' | 'en-US'
  readonly candidates: readonly LeadCandidatePayload[]
}, model: ChatModel): Promise<string | null> {
  const { query, locale, candidates } = input
  if (candidates.length === 0) return null
  const rows = candidates.slice(0, 30).map((candidate) => ({
    name: candidate.displayName,
    domain: candidate.primaryDomain,
    desc: candidate.description,
    emails: candidate.contacts.filter(({ kind }) => kind === 'email').length,
    phones: candidate.contacts.filter(({ kind }) => kind === 'phone').length,
    socials: candidate.contacts.filter(({ kind }) => SOCIAL_KINDS.has(kind)).length,
    region: [candidate.city, candidate.region, candidate.country].filter(Boolean).join(', '),
    roles: candidate.companyRoles,
  }))
  const zh = locale !== 'en-US'
  const system = zh
    ? [
      '你是资深 B2B 外贸获客顾问。下面是这次为某个产品/需求找到的一批潜在客户线索（已附摘要）。',
      '写一段简短、口语化的中文分析（180-300字，可用简单分段，不要用 markdown 标题符号），分两部分：',
      '一、概况：这次找到多少家、大致都是些什么类型的公司（制造商/经销商/批发商/零售商/服务商等），其中多少家有邮箱可直接触达。',
      '二、优先推荐：挑出 3-5 家最值得优先联系的，逐条按「公司名 —— 一句话理由」写。理由只能基于给到的信息',
      '（有邮箱、有官网、简介对口、看起来是目标类型、联系方式齐全等），不要编造没有的信息；信息太少就说明「资料较少，可先看官网」。',
      '语气像同事跟你汇报，直接给结论。',
    ].join('\n')
    : [
      'You are a seasoned B2B lead-gen advisor. Below is a batch of leads found for a product/need (with summaries).',
      'Write a short, conversational analysis (180-300 words, simple paragraphs, no markdown headers) in two parts:',
      '1) Overview: how many were found, what kinds of companies (manufacturer/distributor/wholesaler/retailer/service), and how many have an email for direct outreach.',
      '2) Top picks: choose 3-5 worth contacting first, each as "Company — one-line reason". Base reasons only on the given info',
      '(has email, has website, on-topic summary, looks like the target type, complete contacts); do not invent anything.',
      'Sound like a colleague giving you a quick verdict.',
    ].join('\n')
  try {
    const response = await fetch(`${model.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${model.apiKey}` },
      signal: AbortSignal.timeout(40_000),
      body: JSON.stringify({
        model: model.model,
        temperature: model.temperature ?? 0.6,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: JSON.stringify({ query, count: candidates.length, leads: rows }) },
        ],
      }),
    })
    if (!response.ok) {
      console.warn(`[lead-analysis] ${model.label} 返回 HTTP ${response.status}`)
      return null
    }
    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    const text = data.choices?.[0]?.message?.content?.trim()
    return text || null
  } catch (error) {
    console.warn('[lead-analysis] 模型调用异常:', error instanceof Error ? error.message : error)
    return null
  }
}
