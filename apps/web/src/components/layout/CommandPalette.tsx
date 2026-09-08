import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import {
  Boxes, FileText, LayoutDashboard, FolderOpen, Radar, Target, Send, Inbox,
  TrendingUp, Bot, Settings, Building2,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { listProducts, type ProductView } from '@/lib/products/client'
import { listCampaigns, type CampaignDto } from '@/lib/campaigns/client'
import { listTask3Leads } from '@/lib/search-leads/client'
import { hasMissingAudienceCompany, toAudienceLead, type AudienceLead } from '@/components/pages/campaigns/useAudienceLeads'
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator,
} from '@/components/ui/command'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

/** 页面快捷入口（与侧边栏导航一致） */
export const PAGE_COMMANDS: readonly { to: string; label: string; labelKey: TranslationKey; icon: LucideIcon }[] = [
  { to: '/', label: originalText('增长工作台'), labelKey: 'layout.pageGrowthWorkspace', icon: LayoutDashboard },
  { to: '/products', label: originalText('产品资料库'), labelKey: 'layout.pageProductLibrary', icon: Boxes },
  { to: '/content', label: originalText('内容资产'), labelKey: 'layout.pageContentAssets', icon: FolderOpen },
  { to: '/search', label: originalText('客户搜索'), labelKey: 'layout.pageCustomerSearch', icon: Radar },
  { to: '/leads', label: originalText('线索池'), labelKey: 'layout.pageLeadPool', icon: Target },
  { to: '/campaigns', label: originalText('多渠道触达'), labelKey: 'layout.pageMultichannelOutreach', icon: Send },
  { to: '/inbox', label: originalText('统一回复'), labelKey: 'layout.pageUnifiedInbox', icon: Inbox },
  { to: '/analytics', label: originalText('效果分析'), labelKey: 'layout.pageAnalytics', icon: TrendingUp },
  { to: '/agents', label: originalText('AI Agent 中心'), labelKey: 'layout.pageAgentCenter', icon: Bot },
  { to: '/settings', label: originalText('系统设置'), labelKey: 'layout.pageSettings', icon: Settings },
] as const

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** ⌘K 全局命令面板（design.md §5.2：分组结果 客户/产品/活动/页面，↑↓ 导航） */
export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const { t } = useLanguage()
  const navigate = useNavigate()
  const [products, setProducts] = useState<readonly ProductView[]>([])
  const [customers, setCustomers] = useState<readonly AudienceLead[]>([])
  const [campaigns, setCampaigns] = useState<readonly CampaignDto[]>([])
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const controller = new AbortController()
    void Promise.allSettled([
      listProducts(),
      listTask3Leads({ signal: controller.signal }),
      listCampaigns({ signal: controller.signal }),
    ]).then(([productRequest, leadRequest, campaignRequest]) => {
      if (cancelled) return
      const leadResult = leadRequest.status === 'fulfilled' ? leadRequest.value : null
      const campaignResult = campaignRequest.status === 'fulfilled' ? campaignRequest.value : null
      setProducts(productRequest.status === 'fulfilled' ? productRequest.value.items : [])
      setCustomers(leadResult?.ok ? leadResult.leads.map(toAudienceLead) : [])
      setCampaigns(campaignResult?.ok ? campaignResult.campaigns : [])
      setLoadError(
        productRequest.status === 'rejected'
        || !leadResult?.ok
        || !campaignResult?.ok,
      )
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [open])
  const go = (to: string) => {
    onOpenChange(false)
    navigate(to)
  }
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('layout.commandDialogTitle')}
      description={t('layout.commandDialogDescription')}
    >
      <CommandInput placeholder={t('layout.commandSearchPlaceholder')} />
      <CommandList>
        <CommandEmpty>{t('layout.noMatchingResults')}</CommandEmpty>
        {loadError && (
          <CommandGroup heading={t('layout.dataStatus')}>
            <CommandItem disabled>{t('layout.partialSearchLoadFailed')}</CommandItem>
          </CommandGroup>
        )}
        {customers.length > 0 && <CommandGroup heading={t('layout.groupCustomers')}>
          {customers.map((c) => (
            <CommandItem key={c.id} onSelect={() => go('/leads')}>
              <Building2 size={14} className="text-sand-400" />
              <span>{hasMissingAudienceCompany(c) ? t('layout.unnamedCompany') : c.company}</span>
              <span className="ml-auto text-caption text-sand-500">{c.country}</span>
            </CommandItem>
          ))}
        </CommandGroup>}
        {customers.length > 0 && <CommandSeparator />}
        {products.length > 0 && <CommandGroup heading={t('layout.groupProducts')}>
          {products.map((p) => (
            <CommandItem key={p.id} onSelect={() => go(`/products/${p.id}`)}>
              <Boxes size={14} className="text-sand-400" />
              <span>{p.name}</span>
              <span className="ml-auto text-caption text-sand-500">{t(p.knowledgePointCount === 1 ? 'layout.knowledgePointCountOne' : 'layout.knowledgePointCount', { count: p.knowledgePointCount })}</span>
            </CommandItem>
          ))}
        </CommandGroup>}
        {products.length > 0 && <CommandSeparator />}
        {campaigns.length > 0 && <CommandGroup heading={t('layout.groupCampaigns')}>
          {campaigns.map((c) => (
            <CommandItem key={c.id} onSelect={() => go(`/campaigns/${c.id}`)}>
              <Send size={14} className="text-sand-400" />
              <span>{c.name}</span>
              <span className="ml-auto text-caption text-sand-500">{c.statusLabel}</span>
            </CommandItem>
          ))}
        </CommandGroup>}
        {campaigns.length > 0 && <CommandSeparator />}
        <CommandGroup heading={t('layout.groupPages')}>
          {PAGE_COMMANDS.map((p) => (
            <CommandItem key={p.to} onSelect={() => go(p.to)}>
              <p.icon size={14} className="text-sand-400" />
              <span>{t(p.labelKey)}</span>
            </CommandItem>
          ))}
          <CommandItem onSelect={() => go('/content')}>
            <FileText size={14} className="text-sand-400" />
            <span>{t('layout.contentAssetLibrary')}</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
