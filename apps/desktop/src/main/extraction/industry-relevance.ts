import type { LeadCandidatePayload } from '@aivoya/contracts'
import type { ChatModel } from '../ai-models.js'

// 域名黑名单拦不住“是真公司、但不是目标行业”的混入：真实采集里 dentons.com（全球最大律所）
// 因为写了一篇《澳洲汽车市场》报告，被当成汽车冲压件线索，还抓走了 12 个律师邮箱。
//
// 也不能只看 AI 生成的简介：实测 ensun.io（B2B 搜索平台）被简介成
// “一家提供金属冲压服务的公司”——那是幻觉。所以要把**目标行业**作为输入显式判定。

export type RelevanceKind = 'target' | 'directory' | 'media_or_research' | 'unrelated_industry'

export interface RelevanceVerdict {
  readonly kind: RelevanceKind
  readonly reason: string
}

export function isDroppable(verdict: RelevanceVerdict | null): boolean {
  return verdict !== null && verdict.kind !== 'target'
}

/**
 * 证据够不够做「排除」这个决定。
 *
 * 实测库里 730 条候选有 669 条没有简介（92%）——绝大多数判定其实只有一个商品标题
 * 加一个域名可看。模型在这种输入下只能猜，而猜错的方向是致命的：
 * tristar.eu（页面路径就是 /insect-killers/）被判 unrelated_industry，
 * zokomovoesolution.com（标题里写着 Trader）也被判 unrelated_industry——
 * 两家都是货真价实的目标客户，就这么从用户眼前消失了。
 *
 * 排除是有代价的动作，必须由证据支撑；证据不足时一律保留交给人工看。
 * 判 target 不需要过这道闸——保留从不造成损失。
 */
export function hasEvidenceToExclude(candidate: LeadCandidatePayload): boolean {
  // 门槛按信息量取，不按字节：中文一句话就有 20 来字，40 会把正常简介挡在外面。
  if ((candidate.description ?? '').trim().length >= 20) return true
  if (candidate.evidence.length >= 2) return true
  // 官网真的被打开过并抓到了内容，也算拿到了第一手材料。
  return candidate.sources.some(({ provider, pageTitle }) =>
    provider === 'official_website' && (pageTitle ?? '').trim().length > 0)
}

/**
 * 这家企业自己的门面上是否就写着目标产品。
 *
 * 用来兜住 unrelated_industry 这一类判定——它的定义是「主营明显属于另一个产业」，
 * 而一家官网标题写着 "Mosquito and Tick Outdoor Pest Control Services" 的公司，
 * 无论如何都不满足这个定义。实测 mosquitosquad.com、execpcp.com 都被这样误杀过。
 *
 * 只看企业自己的门面（名字 / 简介 / 域名 / 官网页面标题），不看随便哪个页面的正文——
 * 律所写一篇《灭蚊市场报告》，它的官网标题里不会有 mosquito，dentons.com 照样排除得掉。
 */
export function frontageMentionsProduct(candidate: LeadCandidatePayload, product: string): boolean {
  const terms = product.toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length >= 3 && !STOP_TERMS.has(term))
  if (terms.length === 0) return false
  const frontage = [
    candidate.displayName,
    candidate.description ?? '',
    candidate.primaryDomain ?? '',
    ...candidate.sources
      .filter(({ provider }) => provider === 'official_website')
      .map(({ pageTitle }) => pageTitle ?? ''),
  ].join(' ').toLowerCase()
  return terms.some((term) => frontage.includes(term))
}

// 这些词太泛，出现在门面上说明不了任何事。
const STOP_TERMS = new Set([
  'the', 'and', 'for', 'with', 'products', 'product', 'company', 'ltd', 'inc', 'llc',
  'supplier', 'suppliers', 'manufacturer', 'manufacturers', 'wholesale', 'distributor', 'distributors',
])

export async function judgeIndustryRelevance(
  candidate: LeadCandidatePayload,
  target: { readonly product: string; readonly roles: readonly string[] },
  model: ChatModel,
): Promise<RelevanceVerdict | null> {
  try {
    const response = await fetch(`${model.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${model.apiKey}` },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: model.model,
        response_format: { type: 'json_object' },
        temperature: model.temperature ?? 0,
        messages: [
          { role: 'system', content: [
            '你在为 B2B 获客做线索筛查。判断“这家企业是否属于目标行业”，只输出 JSON：',
            '{"kind": "target|directory|media_or_research|unrelated_industry", "reason": "20字以内中文理由"}',
            '',
            'target              = 实体企业，且主营落在目标产品**所属的产业领域**内。',
            '                      不要求主营与目标产品逐字一致：目标是“汽车冲压件”时，',
            '                      精密金属加工、钣金件、金属零部件制造、模具冲压等都算 target，',
            '                      因为它们能供应或采购这类产品。制造、贸易、采购、使用方皆可。',
            'directory           = B2B 目录、企业名录、供应商平台、贸易撮合平台、榜单站。',
            '                      判据：它的业务是**罗列/撮合别的公司**，自己不生产不经营该产品。',
            'media_or_research   = 行业媒体、资讯站、市场研究/咨询报告机构',
            'unrelated_industry  = 是真企业，但主营明显属于**另一个产业**（律所、地产、餐饮、',
            '                      软件、招聘等），只是恰好写了一篇相关文章。',
            '',
            '经销、批发、零售、贸易该产品的企业**都算 target**——采购方同样是客户。',
            '只有在能看出它主营明显是另一个产业时才判 unrelated_industry；',
            '仅仅“页面是一个商品详情页、看不出公司简介”不构成判它非目标的理由，',
            '那种情况判 target。漏掉真实客户的代价远高于多留一条待人工确认的线索。',
            '（此条针对的是律所写了一篇行业报告这类情形，不是针对卖这个产品的小商家。）',
          ].join('\n') },
          { role: 'user', content: JSON.stringify({
            targetProduct: target.product,
            targetRoles: target.roles,
            company: {
              name: candidate.displayName,
              domain: candidate.primaryDomain ?? candidate.websiteUrl,
              description: candidate.description,
              address: candidate.address,
              // 证据摘录比标题更能反映主营业务
              evidence: candidate.evidence.slice(-6).map(({ field, value }) => `${field}: ${value}`),
            },
          }) },
        ],
      }),
    })
    if (!response.ok) return null
    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    const content = data.choices?.[0]?.message?.content
    if (!content) return null
    const parsed = JSON.parse(content) as Record<string, unknown>
    const kind = parsed.kind
    if (kind !== 'target' && kind !== 'directory' && kind !== 'media_or_research' && kind !== 'unrelated_industry') return null
    const reason = typeof parsed.reason === 'string' ? parsed.reason.trim().slice(0, 60) : ''
    return { kind, reason }
  } catch {
    // 判定失败一律当作“无法判定”，保留候选——宁可放过，不可错杀。
    return null
  }
}
