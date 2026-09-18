import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router'
import {
  Bell, Boxes, ChevronsUpDown, FolderOpen, Inbox, LayoutDashboard,
  Menu, PanelLeftClose, PanelLeftOpen, Receipt, Search, Send, Settings, ShieldCheck,
  Target, UserPlus,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getGrowthRunAgentStats } from '@/lib/products/client'
import { clearSession, setSession, type WorkspaceSession } from '@/lib/team/session'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { pricingPlanName } from '@/lib/pricing/presentation'
import { canAccessPath, sessionFromMe, type MeSnapshot } from '@/lib/team/function-access'
import { useIsMobile } from '@/hooks/use-mobile'
import { useNotifications, type NotificationsState } from './useNotifications'
import { formatNotificationRelativeTime, notificationTitle, type NotificationKind } from '@/lib/notifications/build'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { CommandPalette } from './CommandPalette'
import { CreditBalanceBox } from './CreditBalanceBox'
import { HelpDialog } from '@/components/shared/HelpDialog'
import { useLanguage } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import type { TranslationKey } from '@/i18n/types'

/* ============================== 导航结构（design.md §5.1） ============================== */

interface NavItem {
  to: string
  labelKey: TranslationKey
  icon: LucideIcon
  badge?: number | string
}

interface NavGroup {
  labelKey: TranslationKey
  items: readonly NavItem[]
}

const NAV_GROUPS: readonly NavGroup[] = [
  { labelKey: 'core.navOverview', items: [{ to: '/', labelKey: 'core.pageGrowthWorkspace', icon: LayoutDashboard }] },
  {
    labelKey: 'core.navAssets', items: [
      { to: '/products', labelKey: 'core.pageProductLibrary', icon: Boxes },
      { to: '/content', labelKey: 'core.pageContentAssets', icon: FolderOpen },
    ],
  },
  {
    labelKey: 'core.navAcquire', items: [
      { to: '/leads', labelKey: 'core.pageLeadPool', icon: Target },
    ],
  },
  {
    labelKey: 'core.navEngage', items: [
      { to: '/campaigns', labelKey: 'core.pageCampaigns', icon: Send },
      { to: '/inbox', labelKey: 'core.pageUnifiedInbox', icon: Inbox },
    ],
  },
  { labelKey: 'core.navSystem', items: [
    { to: '/pricing', labelKey: 'core.pagePricing', icon: Receipt },
    { to: '/settings', labelKey: 'core.pageSettings', icon: Settings },
  ] },
] as const

/** 面包屑的一节；带 to 的可点击回上级。 */
interface CrumbNode {
  readonly labelKey: TranslationKey
  readonly to?: string
}

interface PageMeta {
  /** 只在移动端顶栏显示：侧栏这时是收起的，页名是唯一的位置线索。 */
  readonly titleKey: TranslationKey
  /** 仅详情页有。一级页为 undefined —— 见下方说明。 */
  readonly trail?: readonly CrumbNode[]
}

/**
 * 顶栏左侧显示什么。
 *
 * 一级页什么都不显示。此前这里是「页标题 + 面包屑」两行，于是同一个词在一屏里出现四次：
 * 侧栏高亮一次、顶栏标题一次、面包屑末节又一次、页面 H1 再一次——而顶栏那两行还是紧挨着的，
 * 等于自己把自己重复了一遍。侧栏当前项已经回答「我在哪」，页面 H1 已经回答「这是什么」，
 * 顶栏再说一遍没有新增任何信息。空出来之后，⌘K 搜索框的 mx-auto 也才真的居中。
 *
 * 详情页保留面包屑，因为它有真正的用途：点回上级列表。但不写末节（「产品详情」这类通用词），
 * 页面 H1 显示的是对象本名（ProductDetail 用 productName、CampaignDetail 用 campaign.name），
 * 两者各说各的，不重复。
 */
function pageMeta(pathname: string): PageMeta {
  if (pathname === '/') return { titleKey: 'core.pageGrowthWorkspace' }
  if (pathname.startsWith('/products/')) {
    return {
      titleKey: 'core.pageProductDetail',
      trail: [{ labelKey: 'core.navAssets' }, { labelKey: 'core.pageProductLibrary', to: '/products' }],
    }
  }
  if (pathname.startsWith('/products')) return { titleKey: 'core.pageProductLibrary' }
  if (pathname.startsWith('/content')) return { titleKey: 'core.pageContentAssets' }
  if (pathname.startsWith('/search')) return { titleKey: 'core.pageCustomerSearch' }
  if (pathname.startsWith('/leads')) return { titleKey: 'core.pageLeadPool' }
  if (pathname.startsWith('/campaigns/')) {
    return {
      titleKey: 'core.pageCampaignDetail',
      trail: [{ labelKey: 'core.navEngage' }, { labelKey: 'core.pageCampaigns', to: '/campaigns' }],
    }
  }
  if (pathname.startsWith('/campaigns')) return { titleKey: 'core.pageCampaigns' }
  if (pathname.startsWith('/inbox')) return { titleKey: 'core.pageUnifiedInbox' }
  if (pathname.startsWith('/analytics')) return { titleKey: 'core.pageAnalytics' }
  if (pathname.startsWith('/agents')) return { titleKey: 'core.pageAgentCenter' }
  if (pathname.startsWith('/pricing')) return { titleKey: 'core.pagePricing' }
  if (pathname.startsWith('/settings')) return { titleKey: 'core.pageSettings' }
  return { titleKey: 'core.pageGrowthWorkspace' }
}

function isItemActive(pathname: string, to: string): boolean {
  if (to === '/') return pathname === '/'
  return pathname === to || pathname.startsWith(`${to}/`)
}

/* ============================== 侧边栏 ============================== */

interface SidebarProps {
  collapsed: boolean
  session: WorkspaceSession
  /** 真实 pending-approval Message 数；0 时隐藏卡片。 */
  pendingReviewCount: number
  inboxUnreadCount: number | null
  onLogout: () => void
  onToggleCollapse?: () => void
  onNavigate?: () => void
}

function sessionRoleLabel(session: WorkspaceSession, t: (key: TranslationKey) => string): string {
  return t(session.role === 'admin' ? 'core.roleAdmin' : 'core.roleMember')
}

function sessionAvatarChar(session: WorkspaceSession): string {
  return Array.from(session.displayName.trim())[0] ?? '?'
}

function Sidebar({ collapsed, session, pendingReviewCount, inboxUnreadCount, onLogout, onToggleCollapse, onNavigate }: SidebarProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useLanguage()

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
            <div key={group.labelKey} className="mb-4">
              {!collapsed && (
                <p className="mb-1.5 px-2 text-micro uppercase text-[#5F7A6D]">
                  {t(group.labelKey)}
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
                      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{t(item.labelKey)}</span>}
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
                            {t(item.labelKey)}
                            {item.badge !== undefined && ` · ${t('core.unreadCount', { count: item.badge })}`}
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
                  onClick={() => go('/agents')}
                  className="relative mb-2 flex h-9 w-full cursor-pointer items-center justify-center rounded-md text-amber-500 hover:bg-white/[0.05]"
                >
                  <ShieldCheck size={16} />
                  <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="bg-pine-950 text-caption text-white">
                {t('cx-campaigns.pendingContentReview', { count: pendingReviewCount })}
              </TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={() => go('/agents')}
              className="mb-2 flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-pine-900 p-3 text-left transition-colors duration-fast hover:bg-pine-800"
            >
              <ShieldCheck size={16} className="shrink-0 text-amber-500" />
              <span className="min-w-0 flex-1 text-caption leading-4 text-[#9DB3A6]">
                {t('cx-campaigns.pendingContentReview', { count: pendingReviewCount })}
              </span>
            </button>
          ))}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('core.accountMenu')}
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
                        {sessionRoleLabel(session, t)}{session.planName ? ` · ${pricingPlanName(session.planKey ?? '', t, session.planName)}` : ''}
                      </span>
                    </span>
                    <ChevronsUpDown size={14} className="shrink-0 text-[#5F7A6D]" />
                  </>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side={collapsed ? 'right' : 'top'} align="start" className="w-56 rounded-lg">
              <DropdownMenuLabel className="flex flex-col">
                <span className="text-body-sm font-semibold text-sand-900">{session.displayName} · {sessionRoleLabel(session, t)}{session.planName ? ` · ${pricingPlanName(session.planKey ?? '', t, session.planName)}` : ''}</span>
                <span className="font-mono text-[10px] font-normal text-sand-500">{session.email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer" onSelect={() => go('/settings')}>
                {t('core.accountTeamSettings')}
              </DropdownMenuItem>
              <DropdownMenuItem className="cursor-pointer" onSelect={() => go('/agents')}>
                {t('core.agentReviewQueue')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="cursor-pointer text-danger" onSelect={onLogout}>
                {t('core.logOut')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="mt-1 flex h-8 w-full cursor-pointer items-center justify-center rounded-md text-[#5F7A6D] transition-colors duration-fast hover:bg-white/[0.05] hover:text-[#E9F0EA]"
              aria-label={collapsed ? t('core.expandSidebar') : t('core.collapseSidebar')}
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
  const { t, locale } = useLanguage()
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
      style={{ backgroundColor: location.pathname === '/search' ? 'rgba(245,246,240,0.95)' : 'rgba(250,248,243,0.85)' }}
    >
      {isMobile && (
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sand-600 hover:bg-sand-100"
          aria-label={t('core.openNavigation')}
        >
          <Menu size={18} />
        </button>
      )}

      {/*
        左侧：移动端给页名（侧栏收起，这是唯一的位置线索）；桌面端只有详情页给一条可回溯的面包屑。
        这里原本是 <h1>，而每个页面的 PageHeader 里还有一个 <h1>，等于每页两个 h1。
        标题的主锚点是页面里的那个，这里改成普通文本节点。
      */}
      {isMobile ? (
        <span className="min-w-0 truncate text-body font-medium text-sand-900">{t(meta.titleKey)}</span>
      ) : meta.trail ? (
        <nav aria-label={t('core.breadcrumbLabel')} className="flex min-w-0 items-center text-caption text-sand-500">
          {meta.trail.map((node, index) => (
            <span key={node.labelKey} className="flex min-w-0 items-center">
              {index > 0 && <span className="px-1.5 text-sand-300">/</span>}
              {node.to ? (
                <Link to={node.to} className="truncate transition-colors duration-fast hover:text-sand-800">
                  {t(node.labelKey)}
                </Link>
              ) : (
                <span className="truncate">{t(node.labelKey)}</span>
              )}
            </span>
          ))}
        </nav>
      ) : null}

      {/* 中：全局搜索（⌘K） */}
      <div className="mx-auto hidden lg:block">
        <button
          type="button"
          onClick={onOpenCommand}
          className="flex h-9 w-[320px] cursor-pointer items-center gap-2 rounded-md border border-sand-200 bg-white px-3 text-body-sm text-sand-400 transition-colors duration-fast hover:border-sand-300"
        >
          <Search size={14} />
          <span className="flex-1 text-left">{t('core.searchPlaceholder')}</span>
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
          aria-label={runningAgentCount === null ? t('core.agentStatusUnavailable') : t('core.agentRunning', { count: runningAgentCount })}
        >
          {/* 静态点，不再 ping：同一条"有 Agent 在跑"的信息已经由 /agents 画布的
              节点辉光承担主音量，顶栏这里只需要一个安静的背景提示。 */}
          <span className={cn('inline-flex h-2 w-2 rounded-full', runningAgentCount === null ? 'bg-sand-400' : 'bg-pine-600')} />

          {runningAgentCount === null ? t('core.agentRunningUnknown') : t('core.agentRunning', { count: runningAgentCount })}
        </button>

        <button
          type="button"
          onClick={() => navigate('/agents')}
          className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-sand-600 transition-colors duration-fast hover:bg-sand-100"
          aria-label={notifications.pendingReviewCount > 0 ? t('cx-campaigns.pendingContentReview', { count: notifications.pendingReviewCount }) : t('core.agentReviewQueue')}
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
              aria-label={notifications.unreadCount > 0 ? t('core.unreadInquiries', { count: notifications.unreadCount }) : t('core.notifications')}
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
              {t('core.notifications')}
              {notifications.unreadCount > 0 && (
                <span className="ml-1.5 font-mono text-caption font-normal text-danger">
                  {t('core.unreadInquiriesShort', { count: notifications.unreadCount })}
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
                  const title = notificationTitle(n, t)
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
                        <span className="truncate text-caption text-sand-700" title={title}>{title}</span>
                        <span className="font-mono text-[10px] text-sand-400">{formatNotificationRelativeTime(n.at, t, locale)}</span>
                      </span>
                    </DropdownMenuItem>
                  )
                })}
              </div>
            ) : (
              <div className="px-4 py-8 text-center">
                <p className="text-caption text-sand-500">
                  {notifications.error ? t('core.notificationsUnavailable') : t('core.noNewNotifications')}
                </p>
                {!notifications.error && (
                  <p className="mt-1 text-[10px] text-sand-400">{t('core.notificationsEmptyHint')}</p>
                )}
              </div>
            )}

            <DropdownMenuSeparator className="m-0" />
            <DropdownMenuItem
              className="cursor-pointer justify-center py-2 text-caption font-medium text-pine-700"
              onSelect={() => navigate('/inbox')}
            >
              {t('core.goToInbox')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <LanguageToggle compact />
        <HelpDialog />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-amber-200 text-body-sm font-semibold text-amber-600 transition-transform duration-fast hover:scale-105"
              aria-label={t('core.userMenu')}
            >
              {sessionAvatarChar(session)}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 rounded-lg">
            <DropdownMenuLabel className="flex flex-col">
              <span className="text-body-sm font-semibold text-sand-900">{session.displayName} · {sessionRoleLabel(session, t)}{session.planName ? ` · ${pricingPlanName(session.planKey ?? '', t, session.planName)}` : ''}</span>
              <span className="font-mono text-[10px] font-normal text-sand-500">{session.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/settings')}>
              {t('core.accountTeamSettings')}
            </DropdownMenuItem>
            <DropdownMenuItem className="cursor-pointer" onSelect={() => navigate('/agents')}>
              {t('core.agentReviewQueue')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="cursor-pointer text-danger" onSelect={onLogout}>
              {t('core.logOut')}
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
  const { t } = useLanguage()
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
    <div className={cn('min-h-[100dvh]', location.pathname === '/search' ? 'bg-[#ECEFE9]' : 'bg-sand-50')}>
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
          <SheetTitle className="sr-only">{t('core.navigationMenu')}</SheetTitle>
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
