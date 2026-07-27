import { useNavigate } from 'react-router'
import {
  Boxes, FileText, LayoutDashboard, FolderOpen, Radar, Target, Send, Inbox,
  TrendingUp, Bot, Settings, Building2,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { CAMPAIGNS, CUSTOMERS, PRODUCTS } from '@/data/mock'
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
  const go = (to: string) => {
    onOpenChange(false)
    navigate(to)
  }
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="搜索客户、产品、活动…" />
      <CommandList>
        <CommandEmpty>未找到匹配结果</CommandEmpty>
        <CommandGroup heading="客户">
          {CUSTOMERS.map((c) => (
            <CommandItem key={c.id} onSelect={() => go('/leads')}>
              <Building2 size={14} className="text-sand-400" />
              <span>{c.company}</span>
              <span className="ml-auto text-caption text-sand-500">{c.country}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="产品">
          {PRODUCTS.map((p) => (
            <CommandItem key={p.id} onSelect={() => go(`/products/${p.id}`)}>
              <Boxes size={14} className="text-sand-400" />
              <span>{p.name}</span>
              <span className="ml-auto text-caption text-sand-500">可信度 {p.confidence}%</span>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="活动">
          {CAMPAIGNS.map((c) => (
            <CommandItem key={c.id} onSelect={() => go(`/campaigns/${c.id}`)}>
              <Send size={14} className="text-sand-400" />
              <span>{c.name}</span>
              <span className="ml-auto text-caption text-sand-500">{c.status}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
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
