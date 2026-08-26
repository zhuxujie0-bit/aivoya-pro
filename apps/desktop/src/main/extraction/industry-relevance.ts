import type { LeadCandidatePayload } from '@aivoya/contracts'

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

export async function judgeIndustryRelevance(
  candidate: LeadCandidatePayload,
  target: { readonly product: string; readonly roles: readonly string[] },
  apiKey: string,
): Promise<RelevanceVerdict | null> {
  try {
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: 'deepseek-chat',
        response_format: { type: 'json_object' },
        temperature: 0,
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
            '判据以企业**主营业务**为准，不要因为页面上出现目标产品的字眼就判 target。',
            '把握不准但确实是同一产业领域的实体企业时，判 target——漏掉真实客户的代价',
            '高于多留一条待人工确认的线索。',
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
