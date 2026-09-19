import { useEffect, useState } from 'react'
import { listTask3Leads } from '@/lib/search-leads/client'
import { listTask3LeadPage } from '@/components/pages/leads/lead-page-client'
import { buildLeadPageQuery, LEADS_PAGE_SIZE_OPTIONS } from '@/components/pages/leads/pagination'
import { originalText } from '@/i18n/types'

/**
 * 「多渠道触达」向导受众步骤用的线索池加载器。
 *
 * 直接从 GET /api/v1/leads 拉取真实线索，抽取向导所需的最小字段
 * （公司名 / 联系人 / 国家 / 优先级 / 验证态 / 站点等），供勾选与筛选。
 */

export interface AudienceLead {
  id: string
  company: string
  contactName: string
  contactTitle: string
  country: string
  website: string
  priority: number
  /** 是否已通过验证（用于列表小提示） */
  verified: boolean
  /** 收件邮箱：受众必须可寻址，无邮箱者不进可选列表（见 useAudienceLeads 过滤） */
  email: string
}

export interface AudienceLeadsState {
  loading: boolean
  error: boolean
  leads: AudienceLead[]
}

const MISSING_COMPANY_LEADS = new WeakSet<AudienceLead>()

export function hasMissingAudienceCompany(lead: AudienceLead): boolean {
  return MISSING_COMPANY_LEADS.has(lead)
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
}

/** 把后端返回的原始 lead 记录裁剪为受众勾选所需的最小形态。 */
export function toAudienceLead(value: unknown): AudienceLead {
  const row = recordValue(value)
  const company = recordValue(row.company)
  const contact = recordValue(row.contact)
  const scores = recordValue(row.scores)
  // 「邮箱已验证」问的是邮箱能不能投递。同一个客户有三处可能记着这件事，且两条取数
  // 路径给的形状不同（无分组走 /leads，选了分组走 /leads/page，后者的 verification
  // 由服务端用验证记录表覆盖），所以必须逐个回落，任一处判定为通过即算通过：
  //   1) verification.email —— 分页接口带的验证记录，最权威
  //   2) contact.verificationStatus —— 联系人自己的邮箱验证状态
  //   3) row.verificationStatus —— lead 顶层的三级验证整体结论（常年 unknown，仅兜底）
  // 只认其中一处，就会出现「客户库显示已验证 1/3、分组受众却显示待验证」这种自相矛盾。
  const verification = recordValue(row.verification)
  const verificationStatus = stringValue(verification.email)
    || stringValue(contact.verificationStatus)
    || stringValue(row.verificationStatus)
  const missingCompany = !stringValue(company.name)
  const lead: AudienceLead = {
    id: stringValue(row.id) || `lead-${stringValue(company.name)}`,
    company: stringValue(company.name) || originalText('未命名公司'),
    // 桌面端同步曾把「待补全联系人」当姓名写进库，这类占位语要视同没有姓名，
    // 否则受众行会把它当人名印出来，降级到邮箱的分支也永远走不到。
    contactName: stringValue(contact.fullName) === "待补全联系人" ? "" : stringValue(contact.fullName),
    contactTitle: stringValue(contact.title),
    country: stringValue(company.country),
    website: stringValue(company.website) || stringValue(company.domain),
    priority: numberValue(scores.priority),
    verified: verificationStatus === 'verified',
    email: stringValue(contact.email),
  }
  if (missingCompany) MISSING_COMPANY_LEADS.add(lead)
  return lead
}

/** 拉取真实线索池并映射为受众行；带加载态与错误降级。 */
export function useAudienceLeads(enabled: boolean, groupId?: string): AudienceLeadsState {
  const [state, setState] = useState<AudienceLeadsState>({
    loading: enabled,
    error: false,
    leads: [],
  })

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let cancelled = false
    setState((prev) => ({ ...prev, loading: true, error: false }))

    async function load() {
      // 无分组：拉全部真实线索。选了客户分组：复用线索池的分组筛选
      // （GET /leads/page?group=…），只取该分组成员作为受众。
      const result = groupId
        ? await listTask3LeadPage(buildLeadPageQuery({
            page: 1,
            pageSize: LEADS_PAGE_SIZE_OPTIONS[LEADS_PAGE_SIZE_OPTIONS.length - 1],
            search: '',
            tab: 'pool',
            view: 'square',
            group: groupId,
            countries: new Set<string>(),
            stages: new Set<string>(),
            sources: new Set<string>(),
            verifReq: new Set<number>(),
            scoreBand: 'all',
            sort: 'recent',
            dir: 'desc',
          }), { signal: controller.signal })
        : await listTask3Leads({ signal: controller.signal })
      if (cancelled || controller.signal.aborted) return
      if (!result.ok) {
        setState({ loading: false, error: true, leads: [] })
        return
      }
      // 受众列表与客户库保持一致：客户库里有的，这里都要有。
      // 采集来的客户可能尚未补全联系人/邮箱，这类客户仍然要出现在列表里（可见、可搜索），
      // 由「仅邮箱已验证」筛选器与发送前的资格校验决定谁能真正收信——不在这里预先剔除。
      const leads = (result.leads as unknown[]).map(toAudienceLead)
      setState({ loading: false, error: false, leads })
    }

    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [enabled, groupId])

  return state
}
