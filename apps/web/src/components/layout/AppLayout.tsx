import { useEffect, useMemo, useState } from 'react'
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router'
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
import { PageHeadingProvider } from '@/components/shared/PageHeader'
import { usePageHeading } from '@/components/shared/page-heading'
import { UploadQueueProvider } from '@/components/pages/products/UploadQueueProvider'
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

/**
 * 按路由取的静态页名，作为顶栏标题的兜底。
 *
 * 正常情况下顶栏显示的是页面通过 PageHeader 上报的标题——那份带动态副标题
 * （「共 8 份资产」这类）。少数页面没有 PageHeader，或切换路由的空档，就回退到这里。
 *
 * 面包屑已整体移除：侧栏当前项已经回答「我在哪」，顶栏标题回答「这是什么」，
 * 再挂一条以同一个词结尾的路径没有新增信息，反而把同一个词在一屏里堆到四次。
 */
function pageTitleKey(pathname: string): TranslationKey {
  if (pathname === '/') return 'core.pageGrowthWorkspace'
  if (pathname.startsWith('/products/')) return 'core.pageProductDetail'
  if (pathname.startsWith('/products')) return 'core.pageProductLibrary'
  if (pathname.startsWith('/content')) return 'core.pageContentAssets'
  if (pathname.startsWith('/search')) return 'core.pageCustomerSearch'
  if (pathname.startsWith('/leads')) return 'core.pageLeadPool'
  if (pathname.startsWith('/campaigns/')) return 'core.pageCampaignDetail'
  if (pathname.startsWith('/campaigns')) return 'core.pageCampaigns'
  if (pathname.startsWith('/inbox')) return 'core.pageUnifiedInbox'
  if (pathname.startsWith('/analytics')) return 'core.pageAnalytics'
  if (pathname.startsWith('/agents')) return 'core.pageAgentCenter'
  if (pathname.startsWith('/pricing')) return 'core.pagePricing'
  if (pathname.startsWith('/settings')) return 'core.pageSettings'
  return 'core.pageGrowthWorkspace'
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
  const fallbackTitleKey = pageTitleKey(location.pathname)
  const heading = usePageHeading()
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
        左侧：页名 + 它的副标题。两者由当前页面的 PageHeader 上报，正文里不再重复渲染一遍，
        所以正文可以直接从内容开始。页面没上报时回退到按路由取的静态页名。
        标题在这里是 h1——每页只此一个；原先正文 PageHeader 里还有一个，那时每页有两个 h1。
      */}
      <div className="flex min-w-0 flex-col justify-center">
        <h1 className="truncate text-h3 leading-tight text-sand-900">{heading?.title ?? t(fallbackTitleKey)}</h1>
        {heading?.description && (
          <p className="truncate text-caption text-sand-500">{heading.description}</p>
        )}
      </div>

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

      {/*
        页面级操作（上传资料、添加客户这类）。放在全局图标之前、用竖线隔开：
        左边是「这一页能做什么」，右边是「整个工作台的状态」。
        留在正文里的话，它会独占一行、左边空一大片，内容照样被往下推。
      */}
      {heading?.actions && (
        <div className="ml-auto flex items-center gap-2 lg:ml-0">
          <div className="flex items-center gap-2">{heading.actions}</div>
          <span aria-hidden className="mx-1 hidden h-5 w-px bg-sand-200 md:block" />
        </div>
      )}

      {/* 右：AI 状态 / 审核 / 通知 / 帮助 / 头像 */}
      <div className={cn('flex items-center gap-1.5', heading?.actions ? '' : 'ml-auto lg:ml-0')}>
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
  // 无需重新登录）。
  //
  // 401 与「请求失败」必须分开处理，原来一律 `if (!response.ok) return` 放过：
  //   401 是服务端明确判定「这个会话已失效」（令牌过期、被登出、服务端重启后会话不再认）。
  //     此时留着本地会话，界面会照常渲染出完整框架，然后每个数据区各自撞 401，
  //     用户看到的是一堆「加载失败 HTTP 401」和点了也没用的「重试」——真正该做的是退回登录。
  //   其它失败（网络波动、5xx）才应沿用本地会话，交由各 API 的服务端校验兜底。
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
        if (response.status === 401) {
          if (!cancelled) {
            clearSession()
            navigate('/login', { replace: true })
          }
          return
        }
        if (!response.ok) return
        const me = await response.json() as MeSnapshot
        if (!cancelled) setSession(sessionFromMe(me))
      } catch {
        // 网络波动时沿用本地会话。
      }
    })()
    return () => { cancelled = true }
  }, [navigate])

  // 会话在使用中过期的兜底：任何接口返回 401 就统一退回登录。
  //
  // 上面那段只在挂载时校验一次；真实场景里会话常常是「进来时还有效、点到某个页面才失效」
  // （令牌到期、被踢、服务端重启）。各 client 都是自己 fetch、没有统一出口，逐个改既易漏
  // 又会散落重复逻辑，所以在这里包一层——只在登录后的布局内生效，登录页不受影响。
  //
  // 登录流程自身的接口必须豁免：密码错、验证码错也会回 401，
  // 那是「这次尝试失败」而不是「会话失效」，误判会让用户刚输错一次密码就被踢出页面。
  useEffect(() => {
    const AUTH_ENDPOINTS = ['/api/v1/auth/login', '/api/v1/auth/login-intent', '/api/v1/auth/human-verification', '/api/v1/auth/logout']
    const originalFetch = window.fetch
    let handled = false
    window.fetch = async (...args: Parameters<typeof window.fetch>) => {
      const response = await originalFetch(...args)
      try {
        const input = args[0]
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const isAuthFlow = AUTH_ENDPOINTS.some((path) => url.includes(path))
        // handled 保证并发的多个 401 只触发一次跳转，不会连环 navigate
        if (response.status === 401 && !isAuthFlow && !handled) {
          handled = true
          clearSession()
          navigate('/login', { replace: true })
        }
      } catch {
        // 解析 URL 失败不应影响请求本身的返回
      }
      return response
    }
    return () => { window.fetch = originalFetch }
  }, [navigate])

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
        {/*
          顶栏显示的是当前页 PageHeader 上报的标题与副标题，所以 Provider 要同时罩住 Topbar 和 Outlet。
          它只传 context、不渲染 DOM，这里的 flex 子元素仍然是 Topbar 与 main，布局不受影响。
        */}
        {/*
          上传/解析队列也挂在这一层。它必须活得比页面久：解析跑在后端，
          切板块不会中断它，但队列 state 原先在 UploadPanel 里，一卸载进度就没了。
          提上来之后轮询闭包还能继续写状态，回到产品资料库进度还在。
        */}
        <UploadQueueProvider>
          <PageHeadingProvider>
            <Topbar session={session} notifications={notifications} onLogout={() => void logout()} onOpenCommand={() => setCommandOpen(true)} onOpenMobileNav={() => setMobileNavOpen(true)} />
            <main className="flex-1 px-4 py-6 md:px-6 min-[1440px]:px-8">
              <div className="mx-auto w-full max-w-[1440px]">
                <Outlet />
              </div>
            </main>
          </PageHeadingProvider>
        </UploadQueueProvider>
      </div>

      <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    </div>
  )
}
