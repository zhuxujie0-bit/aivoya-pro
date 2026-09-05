import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Bot, Database, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { fmtNum } from '@/data/mock'
import { Button } from '@/components/ui/button'
import {
  buildBuyerUsageSnapshot,
  getBuyerCampaignHandoffs,
  getSavedBuyerLeads,
} from '@/lib/buyer-intelligence'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface MeEntitlement {
  key: string
  kind: 'FEATURE' | 'QUOTA'
  enabled: boolean
  limit: string | null
  used: string | null
  reserved: string | null
}

interface MeResponse {
  tenant?: {
    accountManagerName: string | null
    accountManagerEmail: string | null
  }
  subscription?: {
    planName: string
    endsAt: string | null
  } | null
  entitlements?: MeEntitlement[]
}

interface QuotaBar {
  key: string
  label: string
  used: string | null
  limit: string | null
  reserved: string | null
  amber: boolean
}

const ENTITLEMENT_LABELS: Record<string, string> = {
  'phase0.test.jobs': 'Agent 任务额度',
  'product.parse': '产品资料解析额度',
  'content.generate-text': '内容生成额度',
  'buyer.discovery.runs': '客户搜索额度',
  'buyer.discovery.provider_requests': '客户搜索调用额度',
}

function toQuotaBars(entitlements: readonly MeEntitlement[]): QuotaBar[] {
  return entitlements
    .filter((entitlement) => entitlement.kind === 'QUOTA' && entitlement.enabled)
    .map((entitlement) => ({
      key: entitlement.key,
      label: ENTITLEMENT_LABELS[entitlement.key] ?? entitlement.key,
      used: entitlement.used,
      limit: entitlement.limit,
      reserved: entitlement.reserved,
      amber: entitlement.key === 'phase0.test.jobs',
    }))
}

function countValue(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

function displayCount(value: string | null): string {
  const parsed = countValue(value)
  return parsed === null ? '—' : fmtNum(parsed)
}

/** Section 5 — 用量与账单 */
export function BillingSection() {
  const [quotaBars, setQuotaBars] = useState<QuotaBar[] | null>(null)
  const [billingSummary, setBillingSummary] = useState<MeResponse | null>(null)
  const [billingLoading, setBillingLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error('ME_REQUEST_FAILED')
        return response.json() as Promise<MeResponse>
      })
      .then((me) => {
        if (cancelled) return
        setBillingSummary(me)
        setQuotaBars(toQuotaBars(me.entitlements ?? []))
      })
      .catch(() => {
        if (!cancelled) {
          setBillingSummary(null)
          setQuotaBars([])
        }
      })
      .finally(() => {
        if (!cancelled) setBillingLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const savedBuyerLeads = getSavedBuyerLeads()
  const buyerCampaignDrafts = getBuyerCampaignHandoffs()
  const buyerUsage = buildBuyerUsageSnapshot({
    savedBuyerCount: savedBuyerLeads.length,
    campaignDraftCount: buyerCampaignDrafts.length,
    uniqueSearchCount: new Set([...savedBuyerLeads.map((lead) => lead.searchJobId), ...buyerCampaignDrafts.map((handoff) => handoff.searchJobId)]).size,
    cacheHitCount: Math.max(0, savedBuyerLeads.length + buyerCampaignDrafts.length - new Set(savedBuyerLeads.map((lead) => lead.buyer.id ?? lead.buyer.name)).size),
  })
  const subscription = billingSummary?.subscription ?? null
  const accountManagerName = billingSummary?.tenant?.accountManagerName ?? null
  const accountManagerEmail = billingSummary?.tenant?.accountManagerEmail ?? null
  const endsAt = subscription?.endsAt
    ? new Intl.DateTimeFormat('zh-CN').format(new Date(subscription.endsAt))
    : subscription
      ? '长期有效'
      : '—'

  return (
    <div className="flex flex-col gap-4">
      {/* 当前计划卡（深底） */}
      <motion.div
        id="billing"
        className="scroll-mt-24 rounded-xl bg-pine-950 p-6 shadow-card"
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-micro-upper text-amber-400">Billing</p>
            <h2 className="mt-1 text-h2 text-[#E9F0EA]">账单与额度</h2>
            <p className="mt-1.5 text-caption text-pine-200">
              {billingLoading ? '正在读取当前租户的账单数据…' : quotaBars?.length ? '额度来自当前租户的实时授权数据' : '暂无账单数据'}
            </p>
          </div>
        </div>
        <div className="mt-6 grid gap-3 border-t border-pine-800 pt-5 sm:grid-cols-3">
          <div>
            <p className="text-caption text-pine-300">当前套餐</p>
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{subscription?.planName ?? '—'}</p>
          </div>
          <div>
            <p className="text-caption text-pine-300">合约到期日</p>
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{endsAt}</p>
          </div>
          <div>
            <p className="text-caption text-pine-300">客户经理</p>
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{accountManagerName ?? accountManagerEmail ?? '—'}</p>
            {accountManagerEmail && (
              <>
                <p className="mt-0.5 truncate text-caption text-pine-300">{accountManagerEmail}</p>
                <a
                  className="mt-2 inline-flex text-caption font-medium text-amber-400 underline-offset-2 hover:underline"
                  href={`mailto:${accountManagerEmail}`}
                >
                  联系客户经理
                </a>
              </>
            )}
          </div>
        </div>
      </motion.div>

      {/* 用量 */}
      <SettingsSection id="billing-usage" title="本月用量" description="来自当前租户 /api/v1/me 的额度数据">
        <div className="flex flex-col gap-4">
          {quotaBars?.map((bar, i) => {
            const used = countValue(bar.used)
            const limit = countValue(bar.limit)
            const pct = used !== null && limit !== null && limit > 0
              ? Math.min(100, (used / limit) * 100)
              : 0
            return (
              <div key={bar.key}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-body-sm font-medium text-sand-800">{bar.label}</span>
                  <span className="font-mono text-caption text-sand-600">
                    {displayCount(bar.used)} / {displayCount(bar.limit)}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-sand-200">
                  <motion.div
                    className={cn('h-full rounded-full', bar.amber ? 'bg-amber-500' : 'bg-pine-400')}
                    initial={{ width: 0 }}
                    whileInView={{ width: `${pct}%` }}
                    viewport={{ once: true, amount: 0.6 }}
                    transition={{ duration: 0.8, delay: i * 0.1, ease: EASE }}
                  />
                </div>
                {bar.reserved !== null && (
                  <p className="mt-1 text-right font-mono text-[11px] text-sand-500">已预留 {displayCount(bar.reserved)}</p>
                )}
              </div>
            )
          })}
          {!billingLoading && quotaBars?.length === 0 && (
            <p className="py-4 text-center text-body-sm text-sand-500">暂无账单数据</p>
          )}
          {billingLoading && <p className="py-4 text-center text-body-sm text-sand-500">正在读取账单数据…</p>}
        </div>

        <div className="mt-5 rounded-md border border-pine-100 bg-pine-50/60 p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white text-pine-700">
              <Database size={15} />
            </span>
            <div>
              <p className="text-body-sm font-semibold text-sand-900">买家情报 demo 用量</p>
              <p className="text-caption text-sand-600">Search → 线索池 → 活动草稿的本地缓存统计</p>
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-4">
            {buyerUsage.cards.map((card) => (
              <div key={card.label} className="rounded-md border border-pine-100 bg-white p-3">
                <p className="text-caption text-sand-500">{card.label}</p>
                <p className="mt-1 font-mono text-h3 text-pine-800">{card.value}</p>
                <p className="mt-0.5 text-caption text-sand-500">{card.note}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 附加服务 */}
        <div className="mt-5 flex items-center gap-3 rounded-md border border-sand-200 bg-sand-50 p-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-pine-100 text-pine-600">
            <Bot size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-sand-900">
              数字人训练额度 <span className="ml-1 font-mono text-caption text-sand-600">2 / 2</span>
            </p>
            <p className="text-caption text-sand-500">已用满 · 增购后可训练新的多语言数字人形象</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success('增购意向已记录', { description: '客户经理 Luna 将携报价与您联系' })}
          >
            <Plus size={14} />
            增购
          </Button>
        </div>
      </SettingsSection>
    </div>
  )
}
