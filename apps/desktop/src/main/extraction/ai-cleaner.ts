import type { LeadCandidatePayload } from '@aivoya/contracts'

export interface AiCleanResult {
  readonly displayName?: string | undefined
  readonly description?: string | undefined
  readonly primaryEmail?: string | undefined
  readonly primaryPhone?: string | undefined
}

// 用 DeepSeek 对采集到的原始数据做语义清洗：
// 规范公司名（去掉导航残留如 "Startseite"）、生成一句业务简介、挑出最像官方联系方式的邮箱/电话。
// 任何失败都返回 null，调用方静默跳过——AI 清洗是增强项，不能影响主流程。
export async function aiCleanCandidate(
  candidate: LeadCandidatePayload,
  apiKey: string,
): Promise<AiCleanResult | null> {
  try {
    const input = {
      name: candidate.displayName,
      legalName: candidate.legalName,
      website: candidate.primaryDomain ?? candidate.websiteUrl,
      address: candidate.address,
      emails: candidate.contacts.filter(({ kind }) => kind === 'email').map(({ value }) => value).slice(0, 10),
      phones: candidate.contacts.filter(({ kind }) => kind === 'phone').map(({ value }) => value).slice(0, 10),
      evidence: candidate.evidence.slice(-8).map(({ field, value }) => `${field}: ${value}`),
    }
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: 'deepseek-chat',
        response_format: { type: 'json_object' },
        temperature: 0.1,
        messages: [
          { role: 'system', content: [
            '你是 B2B 获客数据清洗助手。根据输入的采集数据，输出 JSON：',
            '{"companyName": "规范的公司名（去掉导航词/标签栏残留，保留法律实体后缀如 GmbH）",',
            ' "summary": "一句话中文业务简介（20-40字，说明这家企业做什么）",',
            ' "primaryEmail": "最像官方商务联系方式的邮箱，没有则空字符串",',
            ' "primaryPhone": "最像官方联系方式的电话，没有则空字符串"}',
            '不确定的字段留空字符串，不要编造。',
          ].join('\n') },
          { role: 'user', content: JSON.stringify(input) },
        ],
      }),
    })
    if (!response.ok) return null
    const data = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    const content = data.choices?.[0]?.message?.content
    if (!content) return null
    const parsed = JSON.parse(content) as Record<string, unknown>
    const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined
    return {
      displayName: text(parsed.companyName),
      description: text(parsed.summary),
      primaryEmail: text(parsed.primaryEmail),
      primaryPhone: text(parsed.primaryPhone),
    }
  } catch {
    return null
  }
}

// 把 AI 清洗结果合并回候选：公司名只在原名明显是垃圾时替换，简介直接写入 description。
export function applyAiClean(candidate: LeadCandidatePayload, clean: AiCleanResult): LeadCandidatePayload {
  const next = { ...candidate }
  if (clean.description && !candidate.description) next.description = clean.description
  if (clean.displayName && looksLikeGarbageName(candidate.displayName)) next.displayName = clean.displayName
  return next
}

function looksLikeGarbageName(name: string): boolean {
  return /^(startseite|home|首页|主页|index)$/iu.test(name.trim()) || name.trim().length < 2
}
