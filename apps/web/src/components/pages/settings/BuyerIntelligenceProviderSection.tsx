import { useMemo } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { CheckCircle2, Database, ExternalLink, ServerCog, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  buildBuyerProviderReadiness,
  buildBuyerUsageSnapshot,
  getBuyerCampaignHandoffs,
  getSavedBuyerLeads,
  type BuyerProviderKey,
} from '@/lib/buyer-intelligence'
import { publicProviderLabel } from '@/lib/user-facing-provider-labels'
import { cn } from '@/lib/utils'
import { SettingsSection } from './Section'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const PROVIDER_ICONS: Record<BuyerProviderKey, typeof Database> = {
  importyeti: Database,
  apollo: Database,
  google: Database,
  linkedin: Database,
}

export function BuyerIntelligenceProviderSection() {
  const navigate = useNavigate()
  const savedLeads = useMemo(() => getSavedBuyerLeads(), [])
  const handoffs = useMemo(() => getBuyerCampaignHandoffs(), [])
  const providerStatus = useMemo(() => buildBuyerProviderReadiness({
    runtime: 'browser',
    env: readBrowserProviderEnv(),
  }), [])
  const bridgeState = useMemo(() => classifyBuyerProviderBridge({
    hasBackendBaseUrl: Boolean(readBrowserProviderEnv().API_BASE_URL),
  }), [])
  const usage = useMemo(() => buildBuyerUsageSnapshot({
    savedBuyerCount: savedLeads.length,
    campaignDraftCount: handoffs.length,
    uniqueSearchCount: new Set([...savedLeads.map((lead) => lead.searchJobId), ...handoffs.map((handoff) => handoff.searchJobId)]).size,
    cacheHitCount: Math.max(0, savedLeads.length + handoffs.length - new Set(savedLeads.map((lead) => lead.buyer.id ?? lead.buyer.name)).size),
  }), [handoffs, savedLeads])

  return (
    <SettingsSection
      id="buyer-intelligence"
      title="买家情报连接"
      description="真实买家信号、企业核验、联系人补全和 LinkedIn 检索由后端统一托管；当前 demo 不消耗外部 credits。"
    >
      <div className="grid gap-3 md:grid-cols-2">
        {providerStatus.map((provider, index) => {
          const Icon = PROVIDER_ICONS[provider.key]
          return (
            <motion.article
              key={provider.key}
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.35, delay: (index % 2) * 0.06, ease: EASE }}
              className="rounded-lg border border-sand-200 bg-white p-4 shadow-card"
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                    provider.tone === 'success' ? 'bg-pine-50 text-pine-700' : 'bg-amber-50 text-amber-700',
                  )}
                >
                  <Icon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-body-sm font-semibold text-sand-900">{publicProviderLabel(provider.key)}</p>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-caption font-semibold',
                        provider.tone === 'success' ? 'bg-success-bg text-success' : 'bg-amber-100 text-amber-700',
                      )}
                    >
                      {provider.stateLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-caption text-sand-600">连接状态由后端统一托管，前端不展示具体供应商或密钥信息。</p>
                  <p className="mt-2 text-caption text-sand-500">
                    {provider.tone === 'success' ? '已可用于当前工作流。' : '如需启用，请在服务器环境中完成连接配置。'}
                  </p>
                </div>
              </div>
            </motion.article>
          )
        })}
      </div>

      <div className="mt-4 rounded-lg border border-pine-100 bg-pine-50/60 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-pine-800">
              <ShieldCheck size={15} />
              本地演示用量与缓存
            </p>
            <p className="mt-0.5 text-caption text-sand-600">用于你进页面检查 demo 是否跑通，不代表真实外部账单。</p>
          </div>
          <Button size="sm" className="cursor-pointer bg-pine-800 text-white hover:bg-pine-700" onClick={() => navigate('/search')}>
            <ExternalLink size={13} />
            去客户搜索
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          {usage.cards.map((card) => (
            <div key={card.label} className="rounded-md border border-pine-100 bg-white p-3">
              <p className="text-caption text-sand-500">{card.label}</p>
              <p className="mt-1 font-mono text-h2 text-pine-800">{card.value}</p>
              <p className="mt-0.5 text-caption text-sand-500">{card.note}</p>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-1">
          {usage.notes.map((note) => (
            <p key={note} className="inline-flex items-start gap-1.5 text-caption text-sand-600">
              <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-success" />
              {note}
            </p>
          ))}
        </div>
      </div>

      <div className="mt-4 rounded-lg border border-sand-200 bg-sand-50 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="inline-flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
              <ServerCog size={15} />
              后端 API 桥接
            </p>
            <p className="mt-1 text-caption text-sand-600">
              密钥只放在后端环境变量，不进入浏览器包。前端只调用统一数据连接路由，由后端完成鉴权、缓存、用量记录和错误映射。
            </p>
          </div>
          <span className={cn(
            'rounded-full px-2.5 py-1 text-caption font-semibold',
            bridgeState.canUseLive ? 'bg-success-bg text-success' : 'bg-amber-100 text-amber-700',
          )}
          >
            {bridgeState.label}
          </span>
        </div>
      </div>
    </SettingsSection>
  )
}

function readBrowserProviderEnv() {
  const env = import.meta.env as Record<string, string | undefined>
  return {
    TRADE_DATA_PROVIDER: env.VITE_TRADE_DATA_PROVIDER ?? 'mock',
    CONTACT_DATA_PROVIDER: env.VITE_CONTACT_DATA_PROVIDER ?? 'manual',
    WEB_RESEARCH_PROVIDER: env.VITE_WEB_RESEARCH_PROVIDER ?? 'manual',
    PROFESSIONAL_NETWORK_PROVIDER: env.VITE_PROFESSIONAL_NETWORK_PROVIDER ?? 'manual',
    API_BASE_URL: env.VITE_API_BASE_URL ?? '',
  }
}

function classifyBuyerProviderBridge(input: { hasBackendBaseUrl: boolean }) {
  return input.hasBackendBaseUrl
    ? { canUseLive: true, label: '后端已连接' }
    : { canUseLive: false, label: '等待后端' }
}
