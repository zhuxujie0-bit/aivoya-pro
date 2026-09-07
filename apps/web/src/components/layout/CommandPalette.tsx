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
import { toAudienceLead, type AudienceLead } from '@/components/pages/campaigns/useAudienceLeads'
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator,
} from '@/components/ui/command'

/** 页面快捷入口（与侧边栏导航一致） */
export const PAGE_COMMANDS: readonly { to: string; label: string; icon: LucideIcon }[] = [
  { to: '/', label: '增长工作台', icon: LayoutDashboard },
  { to: '/products', label: '产品资料库', icon: Boxes },
  { to: '/content', label: '内容资产', icon: FolderOpen },
  { to: '/search', label: '客户搜索', icon: Radar },
  { to: '/leads', label: '线索池', icon: Target },
  { to: '/campaigns', label: '多渠道触达', icon: Send },
  { to: '/inbox', label: '统一回复', icon: Inbox },
  { to: '/analytics', label: '效果分析', icon: TrendingUp },
  { to: '/agents', label: 'AI Agent 中心', icon: Bot },
  { to: '/settings', label: '系统设置', icon: Settings },
] as const

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** ⌘K 全局命令面板（design.md §5.2：分组结果 客户/产品/活动/页面，↑↓ 导航） */
export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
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
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="搜索客户、产品、活动…" />
      <CommandList>
        <CommandEmpty>未找到匹配结果</CommandEmpty>
        {loadError && (
          <CommandGroup heading="数据状态">
            <CommandItem disabled>部分搜索数据加载失败，请关闭后重试</CommandItem>
          </CommandGroup>
        )}
        {customers.length > 0 && <CommandGroup heading="客户">
          {customers.map((c) => (
            <CommandItem key={c.id} onSelect={() => go('/leads')}>
              <Building2 size={14} className="text-sand-400" />
              <span>{c.company}</span>
              <span className="ml-auto text-caption text-sand-500">{c.country}</span>
            </CommandItem>
          ))}
        </CommandGroup>}
        {customers.length > 0 && <CommandSeparator />}
        {products.length > 0 && <CommandGroup heading="产品">
          {products.map((p) => (
            <CommandItem key={p.id} onSelect={() => go(`/products/${p.id}`)}>
              <Boxes size={14} className="text-sand-400" />
              <span>{p.name}</span>
              <span className="ml-auto text-caption text-sand-500">{p.knowledgePointCount} 条知识点</span>
            </CommandItem>
          ))}
        </CommandGroup>}
        {products.length > 0 && <CommandSeparator />}
        {campaigns.length > 0 && <CommandGroup heading="活动">
          {campaigns.map((c) => (
            <CommandItem key={c.id} onSelect={() => go(`/campaigns/${c.id}`)}>
              <Send size={14} className="text-sand-400" />
              <span>{c.name}</span>
              <span className="ml-auto text-caption text-sand-500">{c.statusLabel}</span>
            </CommandItem>
          ))}
        </CommandGroup>}
        {campaigns.length > 0 && <CommandSeparator />}
        <CommandGroup heading="页面">
          {PAGE_COMMANDS.map((p) => (
            <CommandItem key={p.to} onSelect={() => go(p.to)}>
              <p.icon size={14} className="text-sand-400" />
              <span>{p.label}</span>
            </CommandItem>
          ))}
          <CommandItem onSelect={() => go('/content')}>
            <FileText size={14} className="text-sand-400" />
            <span>内容资产库</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
