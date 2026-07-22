import { useMemo } from 'react'
import { useNavigate } from 'react-router'
import { motion } from 'framer-motion'
import { CheckCircle2, Copy, Database, ExternalLink, KeyRound, Linkedin, Search, ServerCog, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  BUYER_INTELLIGENCE_API_ENDPOINTS,
  buildBuyerProviderDiagnosticRequest,
  buildBuyerProviderReadiness,
  buildBuyerUsageSnapshot,
  classifyBuyerProviderBridge,
  getBuyerCampaignHandoffs,
  getSavedBuyerLeads,
  type BuyerProviderKey,
} from '@/lib/buyer-intelligence'
import { cn } from '@/lib/utils'
import { SettingsSection } from './Section'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const PROVIDER_ICONS: Record<BuyerProviderKey, typeof Database> = {
  importyeti: Database,
  apollo: KeyRound,
  google: Search,
  linkedin: Linkedin,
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
    runtime: 'browser',
    hasBackendBaseUrl: Boolean(readBrowserProviderEnv().API_BASE_URL),
    tradeDataProvider: readBrowserProviderEnv().TRADE_DATA_PROVIDER,
    hasImportYetiKey: Boolean(readBrowserProviderEnv().IMPORTYETI_API_KEY),
  }), [])
  const usage = useMemo(() => buildBuyerUsageSnapshot({
    savedBuyerCount: savedLeads.length,
    campaignDraftCount: handoffs.length,
    uniqueSearchCount: new Set([...savedLeads.map((lead) => lead.searchJobId), ...handoffs.map((handoff) => handoff.searchJobId)]).size,
    cacheHitCount: Math.max(0, savedLeads.length + handoffs.length - new Set(savedLeads.map((lead) => lead.buyer.id ?? lead.buyer.name)).size),
  }), [handoffs, savedLeads])

  const copyEnvTemplate = () => {
    const value = [
      'TRADE_DATA_PROVIDER=mock',
      'IMPORTYETI_API_KEY=',
      'IMPORTYETI_BASE_URL=',
      'CONTACT_DATA_PROVIDER=manual',
      'APOLLO_API_KEY=',
      'WEB_RESEARCH_PROVIDER=manual',
      'PROFESSIONAL_NETWORK_PROVIDER=manual',
    ].join('\n')
    navigator.clipboard?.writeText(value)
      .then(() => toast.success('环境变量模板已复制'))
      .catch(() => toast.info('可手动复制环境变量模板', { description: value }))
  }
  const copyBackendEndpoints = () => {
    const value = [
      `GET  ${BUYER_INTELLIGENCE_API_ENDPOINTS.providerStatus}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.importYetiTest}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.apolloTest}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.searches}`,
      `GET  ${BUYER_INTELLIGENCE_API_ENDPOINTS.searchResults(':searchId')}`,
      `GET  ${BUYER_INTELLIGENCE_API_ENDPOINTS.buyerDossier(':buyerId')}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.tradeProfile(':buyerId')}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.enrichmentPack(':buyerId')}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.outreach(':buyerId')}`,
      `POST ${BUYER_INTELLIGENCE_API_ENDPOINTS.campaignHandoff(':buyerId')}`,
      `GET  ${BUYER_INTELLIGENCE_API_ENDPOINTS.usage}`,
    ].join('\n')
    navigator.clipboard?.writeText(value)
      .then(() => toast.success('后端接口清单已复制'))
      .catch(() => toast.info('可手动复制接口清单', { description: value }))
  }
  const copyImportYetiDiagnostic = () => {
    const request = buildBuyerProviderDiagnosticRequest({
      provider: 'importyeti',
      idempotencyKey: 'diagnostic-importyeti-current-tenant',
      envPreview: readBrowserProviderEnv(),
    })
    const value = JSON.stringify(request, null, 2)
    navigator.clipboard?.writeText(value)
      .then(() => toast.success('ImportYeti 诊断请求已复制'))
      .catch(() => toast.info('可手动复制诊断请求', { description: value.slice(0, 160) }))
  }

  return (
    <SettingsSection
      id="buyer-intelligence"
      title="买家情报数据源"
      description="ImportYeti 负责真实买家信号，Apollo / Google / LinkedIn 负责补全和验证；当前 demo 不消耗外部 credits。"
      actions={
        <Button variant="outline" size="sm" className="cursor-pointer border-sand-300 text-sand-700" onClick={copyEnvTemplate}>
          <Copy size={13} />
          复制环境变量
        </Button>
      }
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
                    <p className="truncate text-body-sm font-semibold text-sand-900">{provider.name}</p>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-caption font-semibold',
                        provider.tone === 'success' ? 'bg-success-bg text-success' : 'bg-amber-100 text-amber-700',
                      )}
                    >
                      {provider.stateLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-caption text-sand-600">{provider.role}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {provider.requiredEnv.map((envName) => (
                      <span key={envName} className="rounded-full bg-sand-100 px-2 py-0.5 font-mono text-[11px] text-sand-600">
                        {envName}
                      </span>
                    ))}
                  </div>
                  <p className="mt-2 text-caption text-sand-500">{provider.nextAction}</p>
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
            <p className="mt-0.5 text-caption text-sand-600">用于你进页面检查 demo 是否跑通，不代表真实 provider 账单。</p>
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
              {bridgeState.reason} API Key 只放在后端环境变量，不进入浏览器包。前端只调用你的 provider route，由后端完成鉴权、缓存、用量记录和错误映射。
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
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="cursor-pointer border-sand-300 text-sand-700" onClick={copyBackendEndpoints}>
            <Copy size={13} />
            复制后端接口
          </Button>
          <Button variant="outline" size="sm" className="cursor-pointer border-sand-300 text-sand-700" onClick={copyImportYetiDiagnostic}>
            <Copy size={13} />
            复制诊断请求
          </Button>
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
    IMPORTYETI_API_KEY: env.VITE_IMPORTYETI_CONFIGURED === 'true' ? '[configured server-side]' : '',
    APOLLO_API_KEY: env.VITE_APOLLO_CONFIGURED === 'true' ? '[configured server-side]' : '',
    IMPORTYETI_BASE_URL: env.VITE_IMPORTYETI_BASE_URL ?? '',
    API_BASE_URL: env.VITE_API_BASE_URL ?? '',
  }
}
