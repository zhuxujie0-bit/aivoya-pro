import { useEffect, useMemo, useState } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import {
  Bell, Bot, Boxes, ChevronsUpDown, CircleHelp, FolderOpen, Inbox, LayoutDashboard,
  Menu, PanelLeftClose, PanelLeftOpen, Radar, Receipt, Search, Send, Settings, ShieldCheck,
  Target, TrendingUp, UserPlus,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getGrowthRunAgentStats } from '@/lib/products/client'
import { clearSession, setSession, type WorkspaceSession } from '@/lib/team/session'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { canAccessPath, sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { useIsMobile } from '@/hooks/use-mobile'
import { useNotifications, type NotificationsState } from './useNotifications'
import { formatRelativeTime, type NotificationKind } from '@/lib/notifications/build'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { CommandPalette } from './CommandPalette'
import { CreditBalanceBox } from './CreditBalanceBox'

/* ============================== 导航结构（design.md §5.1） ============================== */

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  badge?: number | string
}

interface NavGroup {
  label: string
  en: string
  items: readonly NavItem[]
}

const NAV_GROUPS: readonly NavGroup[] = [
  { label: '总览', en: 'OVERVIEW', items: [{ to: '/', label: '增长工作台', icon: LayoutDashboard }] },
  {
    label: '资产', en: 'ASSETS', items: [
      { to: '/products', label: '产品资料库', icon: Boxes },
      { to: '/content', label: '内容资产', icon: FolderOpen },
    ],
  },
  {
    label: '获客', en: 'ACQUIRE', items: [
      { to: '/search', label: '客户搜索', icon: Radar },
      { to: '/leads', label: '线索池', icon: Target },
    ],
  },
  {
    label: '执行', en: 'ENGAGE', items: [
      { to: '/campaigns', label: '多渠道触达', icon: Send },
      { to: '/inbox', label: '统一回复', icon: Inbox },
    ],
  },
  {
    label: '洞察', en: 'INSIGHT', items: [
      { to: '/analytics', label: '效果分析', icon: TrendingUp },
      { to: '/agents', label: 'AI Agent 中心', icon: Bot },
    ],
  },
  { label: '系统', en: 'SYSTEM', items: [
    { to: '/pricing', label: '价格与套餐', icon: Receipt },
    { to: '/settings', label: '系统设置', icon: Settings },
  ] },
] as const

/** 顶栏标题 + 面包屑映射 */
function pageMeta(pathname: string): { title: string; crumbs: string[] } {
  if (pathname === '/') return { title: '增长工作台', crumbs: ['总览', '增长工作台'] }
  if (pathname.startsWith('/products/')) return { title: '产品详情', crumbs: ['资产', '产品资料库', '产品详情'] }
  if (pathname.startsWith('/products')) return { title: '产品资料库', crumbs: ['资产', '产品资料库'] }
  if (pathname.startsWith('/content')) return { title: '内容资产', crumbs: ['资产', '内容资产'] }
  if (pathname.startsWith('/search')) return { title: '客户搜索', crumbs: ['获客', '客户搜索'] }
  if (pathname.startsWith('/leads')) return { title: '线索池', crumbs: ['获客', '线索池'] }
  if (pathname.startsWith('/campaigns/')) return { title: '活动详情', crumbs: ['执行', '多渠道触达', '活动详情'] }
  if (pathname.startsWith('/campaigns')) return { title: '多渠道触达', crumbs: ['执行', '多渠道触达'] }
  if (pathname.startsWith('/inbox')) return { title: '统一回复', crumbs: ['执行', '统一回复'] }
  if (pathname.startsWith('/analytics')) return { title: '效果分析', crumbs: ['洞察', '效果分析'] }
  if (pathname.startsWith('/agents')) return { title: 'AI Agent 中心', crumbs: ['洞察', 'AI Agent 中心'] }
  if (pathname.startsWith('/pricing')) return { title: '价格与套餐', crumbs: ['系统', '价格与套餐'] }
  if (pathname.startsWith('/settings')) return { title: '系统设置', crumbs: ['系统', '系统设置'] }
  return { title: '增长工作台', crumbs: ['总览'] }
}

function isItemActive(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

/* ============================== 侧边栏 ============================== */

interface SidebarProps {
  collapsed: boolean
  session: WorkspaceSession
  /** 草稿状态的活动数（已按 actor 隔离）；0 时隐藏卡片。
   * 它数的是活动，不是待审内容项——Agent 中心那个「待人工审核」数的是内容项，
   * 两者不同源，所以这里不能沿用同一个词，否则会出现侧栏 11 点进去是 0。 */
  pendingReviewCount: number
  inboxUnreadCount: number | null
  onLogout: () => void
  onToggleCollapse?: () => void
  onNavigate?: () => void
}

function sessionRoleLabel(session: WorkspaceSession): string {
  return session.role === 'admin' ? '管理员' : '成员'
}

function sessionAvatarChar(session: WorkspaceSession): string {
  return Array.from(session.displayName.trim())[0] ?? '?'
}

function Sidebar({ collapsed, session, pendingReviewCount, inboxUnreadCount, onLogout, onToggleCollapse, onNavigate }: SidebarProps) {
  const location = useLocation()
  const navigate = useNavigate()

  // 功能门禁：只渲染该账号被授权的功能入口；整组皆不可见时隐藏组标题。
  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS
        .map((group) => ({
          ...group,
          items: group.items
            .filter((item) => canAccessPath(session, item.to))
            .map((item) => item.to === '/inbox' ? { ...item, badge: inboxUnreadCount === null ? '—' : inboxUnreadCount } : item),
        }))
        .filter((group) => group.items.length > 0),
    [inboxUnreadCount, session],
  )

  const go = (to: string) => {
    navigate(to)
    onNavigate?.()
  }

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex h-full flex-col bg-pine-950" style={{ borderRight: '1px solid rgba(255,255,255,0.06)' }}>
        {/* 顶部品牌区（h-16，与顶栏对齐） */}
        <button
          type="button"
          onClick={() => go('/')}
          className={cn(
            'flex h-16 shrink-0 cursor-pointer items-center gap-2.5 border-b border-white/[0.06] px-4',
            collapsed && 'justify-center px-0',
          )}
        >
          <img src="./logo-light.svg" alt="Aivoya" className="h-7 w-7 shrink-0" />
          {!collapsed && (
            <span className="flex min-w-0 flex-col items-start">
              <span className="font-display text-[17px] font-bold leading-5 text-[#E9F0EA]">Aivoya</span>
              <span className="text-micro uppercase leading-4 text-pine-300">Growth OS</span>
            </span>
          )}
        </button>

        {/* 导航分组 */}
        <nav data-lenis-prevent className="flex-1 overflow-y-auto px-3 py-4">
          {visibleGroups.map((group) => (
            <div key={group.en} className="mb-4">
              {!collapsed && (
                <p className="mb-1.5 px-2 text-micro uppercase text-[#5F7A6D]">
                  {group.label} {group.en}
                </p>
              )}
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => {
                  const active = isItemActive(location.pathname, item.to)
                  const Icon = item.icon
                  const link = (
                    <button
                      type="button"
                      onClick={() => go(item.to)}
                      className={cn(
                        'group relative flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-body-sm transition-colors duration-fast',
                        collapsed && 'justify-center px-0',
                        active
                          ? 'bg-[rgba(217,142,43,0.12)] text-[#F4D5A0]'
                          : 'text-[#9DB3A6] hover:bg-white/[0.05] hover:text-[#E9F0EA]',
                      )}
                    >
                      {active && <span className="absolute left-0 top-1.5 h-6 w-0.5 rounded-full bg-amber-500" />}
                      <Icon size={16} className="shrink-0" />
                      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>}
                      {!collapsed && item.badge !== undefined && (
                        <span className="rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-pine-950">
                          {item.badge}
                        </span>
                      )}
                      {collapsed && item.badge !== undefined && (
                        <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                      )}
                    </button>
                  )
                  return (
                    <li key={item.to}>
                      {collapsed ? (
                        <Tooltip>
                          <TooltipTrigger asChild>{link}</TooltipTrigger>
                          <TooltipContent side="right" className="bg-pine-950 text-caption text-white">
                            {item.label}
                            {item.badge !== undefined && ` · ${item.badge} 未读`}
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        link
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* 底部：额度用量（管理员）+ 待审核快捷卡 + 用户卡 + 折叠按钮 */}
        <div className="shrink-0 border-t border-white/[0.06] p-3">
          <CreditBalanceBox collapsed={collapsed} />
          {pendingReviewCount > 0 && (collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => go('/campaigns')}
                  className="relative mb-2 flex h-9 w-full cursor-pointer items-center justify-center rounded-md text-amber-500 hover:bg-white/[0.05]"
                >
                  <ShieldCheck size={16} />
                  <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="bg-pine-950 text-caption text-white">
                {pendingReviewCount} 个活动待审核
              </TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={() => go('/campaigns')}
              className="mb-2 flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-pine-900 p-3 text-left transition-colors duration-fast hover:bg-pine-800"
            >
              <ShieldCheck size={16} className="shrink-0 text-amber-500" />
              <span className="min-w-0 flex-1 text-caption leading-4 text-[#9DB3A6]">
                <span className="font-semibold text-amber-400">{pendingReviewCount}</span> 个活动待审核
              </span>
            </button>
          ))}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="账号菜单"
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left transition-colors duration-fast hover:bg-white/[0.05]',
                  collapsed && 'justify-center px-0',
                )}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-200 text-body-sm font-semibold text-amber-600">
                  {sessionAvatarChar(session)}
                </span>
                {!collapsed && (
                  <>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-body-sm font-medium text-[#E9F0EA]">{session.displayName}</span>
                      <span className="truncate text-caption text-pine-300">
                        {sessionRoleLabel(session)}{session.planName ? ` · ${session.planName}` : ''}
                      </span>
                    </span>
                    <ChevronsUpDown size={14} className="shrink-0 text-[#5F7A6D]" />
                  </>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side={collapsed ? 'right' : 'top'} align="start" className="w-56 rounded-lg">
              <DropdownMenuLabel className="flex flex-col">
                <span className="text-body-sm font-semibold text-sand-900">{session.displayName} · {sessionRoleLabel(session)}{session.planName ? ` · ${session.planName}` : ''}</span>
                <span className="font-mono text-[10px] font-normal text-sand-500">{session.email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer" onSelect={() => go('/settings')}>
                账号与团队设置
              </DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer" onSelect={() => go('/agents')}>
                AI Agent 审核队列
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer text-danger" onSelect={onLogout}>
                退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="mt-1 flex h-8 w-full cursor-pointer items-center justify-center rounded-md text-[#5F7A6D] transition-colors duration-fast hover:bg-white/[0.05] hover:text-[#E9F0EA]"
              aria-label={collapsed ? '展开侧边栏' : '折叠侧边栏'}
            >
              {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          )}
        </div>
      </div>
    </TooltipProvider>
  )
}

/* ============================== 顶栏 ============================== */

/** 通知类型 → 图标（真实经营事件流）。 */
const NOTIFICATION_ICON: Record<NotificationKind, LucideIcon> = {
  inquiry: Inbox,
  lead: UserPlus,
  campaign: Send,
}

const AGENT_STATS_POLL_INTERVAL_MS = 30_000

interface TopbarProps {
  session: WorkspaceSession
  notifications: NotificationsState
  onLogout: () => void
  onOpenCommand: () => void
  onOpenMobileNav: () => void
}

function Topbar({ session, notifications, onLogout, onOpenCommand, onOpenMobileNav }: TopbarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const meta = pageMeta(location.pathname)
  const [runningAgentCount, setRunningAgentCount] = useState<number | null>(null)

  // 顶栏与 Agent 中心统一读取 growth-run 的实时统计；请求失败时明确显示 —，不伪装成 0。
  useEffect(() => {
    let cancelled = false
    let timer: number | undefined

    const loadStats = async () => {
      try {
        const result = await getGrowthRunAgentStats()
        if (cancelled) return
        setRunningAgentCount(result.running)
      } catch {
        if (cancelled) return
        setRunningAgentCount(null)
      } finally {
        if (!cancelled) {
          timer = window.setTimeout(() => {
            timer = undefined
            void loadStats()
          }, AGENT_STATS_POLL_INTERVAL_MS)
        }
      }
    }

    void loadStats()
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [])

  return (
    <header
      className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-sand-200 px-4 backdrop-blur md:gap-4 md:px-6"
      style={{ backgroundColor: 'rgba(250,248,243,0.85)' }}
    >
      {isMobile && (
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sand-600 hover:bg-sand-100"
          aria-label="打开导航"
        >
          <Menu size={18} />
        </button>
      )}

      {/* 左：页标题 + 面包屑 */}
      <div className="flex min-w-0 flex-col">
        <h1 className="truncate text-h3 text-sand-900">{meta.title}</h1>
        <p className="truncate text-caption text-sand-500">{meta.crumbs.join(' / ')}</p>
      </div>

      {/* 中：全局搜索（⌘K） */}
      <div className="mx-auto hidden lg:block">
        <button
          type="button"
          onClick={onOpenCommand}
          className="flex h-9 w-[320px] cursor-pointer items-center gap-2 rounded-md border border-sand-200 bg-white px-3 text-body-sm text-sand-400 transition-colors duration-fast hover:border-sand-300"
        >
          <Search size={14} />
          <span className="flex-1 text-left">搜索客户、产品、活动…</span>
          <kbd className="flex items-center gap-0.5 rounded border border-sand-200 bg-sand-100 px-1.5 py-0.5 font-mono text-[10px] text-sand-500">
            ⌘K
          </kbd>
        </button>
      </div>

      {/* 右：AI 状态 / 审核 / 通知 / 帮助 / 头像 */}
      <div className="ml-auto flex items-center gap-1.5 lg:ml-0">
        <button
          type="button"
          onClick={() => navigate('/agents')}
          className="hidden h-9 cursor-pointer items-center gap-2 rounded-full bg-pine-100 px-3 text-body-sm font-medium text-pine-700 transition-colors duration-fast hover:bg-pine-200 md:flex"
          aria-label={runningAgentCount === null ? 'Agent 运行状态不可用' : `${runningAgentCount} Agent 运行中`}
        >
          {/* 静态点，不再 ping：同一条"有 Agent 在跑"的信息已经由 /agents 画布的
              节点辉光承担主音量，顶栏这里只需要一个安静的背景提示。 */}
          <span className={cn('inline-flex h-2 w-2 rounded-full', runningAgentCount === null ? 'bg-sand-400' : 'bg-pine-600')} />

          {runningAgentCount === null ? '— Agent 运行中' : `${runningAgentCount} Agent 运行中`}
        </button>

        <button
          type="button"
          onClick={() => navigate('/agents')}
          className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sand-600 transition-colors duration-fast hover:bg-sand-100"
          aria-label={notifications.pendingReviewCount > 0 ? `${notifications.pendingReviewCount} 个活动待审核` : 'AI Agent 审核队列'}
        >
          <ShieldCheck size={17} />
          {notifications.pendingReviewCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-semibold text-pine-950">
              {notifications.pendingReviewCount}
            </span>
          )}
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sand-600 transition-colors duration-fast hover:bg-sand-100"
              aria-label={notifications.unreadCount > 0 ? `${notifications.unreadCount} 条未读询盘` : '通知'}
            >
              <Bell size={17} />
              {notifications.unreadCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 font-mono text-[9px] font-semibold text-white">
                  {notifications.unreadCount > 99 ? '99+' : notifications.unreadCount}
                </span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[340px] rounded-lg p-0">
            <DropdownMenuLabel className="border-b border-sand-200 px-4 py-2.5 text-body-sm font-semibold text-sand-900">
              通知
              {notifications.unreadCount > 0 && (
                <span className="ml-1.5 font-mono text-caption font-normal text-danger">
                  {notifications.unreadCount} 未读询盘
                </span>
              )}
            </DropdownMenuLabel>

            {notifications.loading ? (
              <div className="flex flex-col gap-2 px-4 py-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center gap-2.5">
                    <div className="h-6 w-6 shrink-0 animate-pulse rounded-full bg-sand-200" />
                    <div className="flex-1 space-y-1">
                      <div className="h-3 w-4/5 animate-pulse rounded bg-sand-200" />
                      <div className="h-2.5 w-1/3 animate-pulse rounded bg-sand-100" />
                    </div>
                  </div>
                ))}
              </div>
            ) : notifications.items.length > 0 ? (
              <div className="max-h-[360px] overflow-y-auto py-1">
                {notifications.items.map((n) => {
                  const Icon = NOTIFICATION_ICON[n.kind]
                  return (
                    <DropdownMenuItem
                      key={n.id}
                      className="flex cursor-pointer items-center gap-2.5 px-4 py-2"
                      onSelect={() => navigate(n.route)}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sand-100 text-sand-600">
                        <Icon size={13} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-caption text-sand-700" title={n.title}>{n.title}</span>
                        <span className="font-mono text-[10px] text-sand-400">{formatRelativeTime(n.at)}</span>
                      </span>
                    </DropdownMenuItem>
                  )
                })}
              </div>
            ) : (
              <div className="px-4 py-8 text-center">
                <p className="text-caption text-sand-500">
                  {notifications.error ? '通知服务暂不可用' : '暂无新通知'}
                </p>
                {!notifications.error && (
                  <p className="mt-1 text-[10px] text-sand-400">收到新询盘、新增线索或活动发送后会出现在这里</p>
                )}
              </div>
            )}

            <DropdownMenuSeparator className="m-0" />
            <DropdownMenuItem
              className="cursor-pointer justify-center py-2 text-caption font-medium text-pine-700"
              onSelect={() => navigate('/inbox')}
            >
              进入统一回复
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <button
          type="button"
          className="hidden h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sand-600 transition-colors duration-fast hover:bg-sand-100 md:flex"
          aria-label="帮助"
        >
          <CircleHelp size={17} />
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-amber-200 text-body-sm font-semibold text-amber-600 transition-transform duration-fast hover:scale-105"
              aria-label="用户菜单"
            >
              {sessionAvatarChar(session)}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 rounded-lg">
            <DropdownMenuLabel className="flex flex-col">
              <span className="text-body-sm font-semibold text-sand-900">{session.displayName} · {sessionRoleLabel(session)}{session.planName ? ` · ${session.planName}` : ''}</span>
              <span className="font-mono text-[10px] font-normal text-sand-500">{session.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/settings')}>
              账号与团队设置
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/agents')}>
              AI Agent 审核队列
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer text-danger" onSelect={onLogout}>
              退出登录
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

/* ============================== App Shell ============================== */

export default function AppLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  // 响应式会话：setSession/clearSession（含 /me 刷新与登出）后所有订阅组件自动重渲染。
  const session = useWorkspaceSession()
  const notifications = useNotifications()
  const [collapsed, setCollapsed] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  // 打开应用时用 /me 的真实权限刷新会话（管理员改了成员权限后，成员刷新页面即生效，
  // 无需重新登录）。请求失败时保留本地会话，交由各 API 的服务端校验兜底。
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
        if (!response.ok) return
        const me = await response.json() as MeSnapshot
        if (!cancelled) setSession(sessionFromMe(me))
      } catch {
        // 网络波动时沿用本地会话。
      }
    })()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const logout = async () => {
    try {
      await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'include' })
    } catch {
      // Local cleanup remains mandatory when the API is temporarily unavailable.
    } finally {
      clearSession()
      navigate('/login')
    }
  }

  if (!session) return <Navigate to="/login" replace />
  // 功能门禁：成员访问未授权功能页时回到增长工作台（管理员不受限）。
  if (!canAccessPath(session, location.pathname)) return <Navigate to="/" replace />

  return (
    <div className="min-h-[100dvh] bg-sand-50">
      {/* 桌面侧边栏（232px / 折叠 68px） */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-base ease-out-expo md:block',
          collapsed ? 'md:w-[68px]' : 'md:w-[232px]',
        )}
      >
        <Sidebar session={session} collapsed={collapsed} pendingReviewCount={notifications.pendingReviewCount} inboxUnreadCount={notifications.inboxUnreadCount} onLogout={() => void logout()} onToggleCollapse={() => setCollapsed((v) => !v)} />
      </aside>

      {/* 移动端抽屉导航 */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="w-[260px] gap-0 border-0 bg-pine-950 p-0 text-[#E9F0EA]">
          <SheetTitle className="sr-only">导航菜单</SheetTitle>
          <Sidebar session={session} collapsed={false} pendingReviewCount={notifications.pendingReviewCount} inboxUnreadCount={notifications.inboxUnreadCount} onLogout={() => void logout()} onNavigate={() => setMobileNavOpen(false)} />
        </SheetContent>
      </Sheet>

      <div
        className={cn(
          'flex min-h-[100dvh] flex-col transition-[padding] duration-base ease-out-expo',
          collapsed ? 'md:pl-[68px]' : 'md:pl-[232px]',
        )}
      >
        <Topbar session={session} notifications={notifications} onLogout={() => void logout()} onOpenCommand={() => setCommandOpen(true)} onOpenMobileNav={() => setMobileNavOpen(true)} />
        <main className="flex-1 px-4 py-6 md:px-6 min-[1440px]:px-8">
          <div className="mx-auto w-full max-w-[1440px]">
            <Outlet />
          </div>
        </main>
      </div>

      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    </div>
  )
}
