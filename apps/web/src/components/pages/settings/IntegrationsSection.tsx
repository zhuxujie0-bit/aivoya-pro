import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, PlugZap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { INTEGRATIONS, type Integration } from './data'
import { isOutboundChannelEnabled } from '@/config/channel-flags'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'
import { EmailConnectionDialog } from './EmailConnectionDialog'
import { LinkedInConnectionDialog } from './LinkedInConnectionDialog'
import { listChannelAccounts, type PublicChannelAccount } from '@/lib/email/client'
import { getLinkedInStatus, type LinkedInStatusDto } from '@/lib/linkedin/client'
import { WhatsAppConnectionDialog } from './WhatsAppConnectionDialog'
import { listWhatsAppAccounts, reconnectWhatsAppAccount, type PublicWhatsAppAccount } from '@/lib/whatsapp/client'
import { ChannelManagementDrawer, type ChannelConnectionRow } from './ChannelManagementDrawer'
import { listMembers } from '@/lib/team/members-client'
import type { MemberView } from '@aivoya/contracts/auth/members'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

/** WhatsApp statuses that mean the account can't send until the member reconnects. */
const WHATSAPP_NEEDS_RECONNECT = new Set(['action-required', 'error', 'disconnected', 'stopped'])

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const INTEGRATION_COPY: Record<string, { nameKey: TranslationKey; purposeKey?: TranslationKey; detailKeys: TranslationKey[] }> = {
  apollo: { nameKey: 'settings.integration.apollo.name', purposeKey: 'settings.integration.apollo.purpose', detailKeys: ['settings.integration.apollo.detail.0'] },
  google: { nameKey: 'settings.integration.google.name', purposeKey: 'settings.integration.google.purpose', detailKeys: ['settings.integration.google.detail.0'] },
  linkedin: { nameKey: 'settings.integration.linkedin.name', purposeKey: 'settings.integration.linkedin.purpose', detailKeys: ['settings.integration.linkedin.detail.0'] },
  whatsapp: { nameKey: 'settings.integration.whatsapp.name', purposeKey: 'settings.integration.whatsapp.purpose', detailKeys: ['settings.integration.whatsapp.detail.0', 'settings.integration.whatsapp.detail.1'] },
  customs: { nameKey: 'settings.integration.customs.name', purposeKey: 'settings.integration.customs.purpose', detailKeys: ['settings.integration.customs.detail.0'] },
  smtp: { nameKey: 'settings.integration.smtp.name', detailKeys: ['settings-data-truth.smtpEmptyDetail.0', 'settings-data-truth.smtpEmptyDetail.1'] },
  hubspot: { nameKey: 'settings.integration.hubspot.name', purposeKey: 'settings.integration.hubspot.purpose', detailKeys: ['settings.integration.hubspot.detail.0'] },
  wecom: { nameKey: 'settings.integration.wecom.name', purposeKey: 'settings.integration.wecom.purpose', detailKeys: ['settings.integration.wecom.detail.0'] },
}

const WHATSAPP_STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
  connected: 'settings.integrations.connected',
  connecting: 'settings.integrations.connecting',
  disconnected: 'settings.integrations.disconnected',
  deleting: 'settings.integrations.deleting',
  failed: 'settings.integrations.connectionFailed',
}

function mailboxStatusLabel(status: PublicChannelAccount['status'], t: (key: TranslationKey) => string): string {
  if (status === 'connected') return t('settings.integrations.connected')
  if (status === 'error') return t('settings.integrations.authFailed')
  return t('settings.integrations.notConnected')
}

/**
 * WhatsApp 账号状态的中文文案。
 *
 * 这一行原来直接把 `account.status` 拼进卡片描述里，于是用户看到的是 `connected`
 * 这种枚举原值——而同一个文件里早就有 mailboxStatusLabel 在给邮箱做同样的事。
 * 服务端把该字段声明成裸 string，所以这里对未知值兜底成「未连接」而不是原样透出。
 */
function whatsAppAccountStatusLabel(status: string, t: (key: TranslationKey) => string): string {
  return Object.hasOwn(WHATSAPP_STATUS_LABEL_KEYS, status)
    ? t(WHATSAPP_STATUS_LABEL_KEYS[status])
    : t('settings.integrations.notConnected')
}

/** Section 2 — API 集成（8 个集成卡） */
export function IntegrationsSection() {
  const { t } = useLanguage()
  const session = useWorkspaceSession()
  const isAdmin = session?.role === 'admin'
  const currentUserId = session?.userId ?? null
  const [emailDialogOpen, setEmailDialogOpen] = useState(false)
  const [smtpConnections, setSmtpConnections] = useState<PublicChannelAccount[] | null>(null)
  const [linkedInDialogOpen, setLinkedInDialogOpen] = useState(false)
  const [linkedInStatus, setLinkedInStatus] = useState<LinkedInStatusDto | null>(null)
  const [whatsAppDialogOpen, setWhatsAppDialogOpen] = useState(false)
  const [whatsAppAccounts, setWhatsAppAccounts] = useState<PublicWhatsAppAccount[] | null>(null)
  // Roster drawer: which channel is being managed, the member roster for owner-name lookup, and
  // the account currently being reconnected.
  const [manageChannel, setManageChannel] = useState<'whatsapp' | 'smtp' | null>(null)
  const [members, setMembers] = useState<MemberView[] | null>(null)
  const [reconnectingId, setReconnectingId] = useState<string | null>(null)

  const refreshWhatsApp = () => { void listWhatsAppAccounts().then((r) => { if (r.ok) setWhatsAppAccounts(r.accounts) }) }

  // Admins need the member roster to show owner names; fetch lazily when the drawer first opens.
  const openManage = (channel: 'whatsapp' | 'smtp') => {
    setManageChannel(channel)
    if (isAdmin && members === null) {
      void listMembers().then((r) => { if (r.ok) setMembers(r.data) })
    }
  }

  const reconnectWhatsApp = (id: string) => {
    setReconnectingId(id)
    void reconnectWhatsAppAccount(id)
      .then((r) => { if (r.ok) refreshWhatsApp(); else toast.error(r.error?.message ?? t('settings.integrations.notAvailable')) })
      .finally(() => setReconnectingId(null))
  }

  useEffect(() => {
    void listChannelAccounts().then((result) => {
      // 全部留下。只取 connections[0] 会让排在后面的账号在界面上消失，
      // 而生产上恰好是能用的排前、认证失败的排后。
      if (result.ok) setSmtpConnections(result.connections)
    })
    void getLinkedInStatus().then((result) => {
      if (result.ok) setLinkedInStatus(result.status)
    })
  }, [])

  useEffect(() => {
    void listWhatsAppAccounts().then((result) => {
      if (result.ok) setWhatsAppAccounts(result.accounts)
    })
  }, [])

  const smtpConnected = smtpConnections?.find((c) => c.status === 'connected') ?? null
  const smtpPrimary = smtpConnected ?? smtpConnections?.[0] ?? null

  // WhatsApp accounts → the drawer's normalized rows. The list endpoint is already owner-scoped
  // server-side (admin → all, member → own), so we render whatever it returned.
  const whatsAppRows: ChannelConnectionRow[] = (whatsAppAccounts ?? []).map((account) => ({
    id: account.id,
    ownerUserId: account.ownerUserId,
    label: account.displayName || account.phoneNumber || t('settings.integrations.whatsAppAccountFallback'),
    statusLabel: whatsAppAccountStatusLabel(account.status, t),
    usage: t('settings.integrations.todayUsage', { sent: account.sentToday, limit: account.dailyLimit }),
    needsReconnect: WHATSAPP_NEEDS_RECONNECT.has(account.status),
    isSelf: account.ownerUserId === currentUserId,
    onReconnect: () => reconnectWhatsApp(account.id),
    reconnecting: reconnectingId === account.id,
  }))

  // Email accounts → roster rows. The list endpoint is owner-scoped server-side; reconnect for a
  // failed mailbox reuses the email connection dialog (re-enter the app password).
  const emailRows: ChannelConnectionRow[] = (smtpConnections ?? []).map((account) => ({
    id: account.id,
    ownerUserId: account.ownerUserId,
    label: account.email,
    statusLabel: mailboxStatusLabel(account.status, t),
    usage: t('settings.integrations.todayUsage', { sent: account.sentToday, limit: account.dailyLimit }),
    needsReconnect: account.status === 'error',
    isSelf: account.ownerUserId === currentUserId,
    onReconnect: () => { setManageChannel(null); setEmailDialogOpen(true) },
  }))

  // Drawer config for whichever channel is being managed.
  const rosterConfig = manageChannel === 'whatsapp'
    ? { title: t('settings.integration.whatsapp.name'), rows: whatsAppRows, loading: whatsAppAccounts === null, connectLabel: t('settings.channelRoster.connectWhatsapp'), onConnect: () => { setManageChannel(null); setWhatsAppDialogOpen(true) } }
    : manageChannel === 'smtp'
      ? { title: t('settings.integration.smtp.name'), rows: emailRows, loading: smtpConnections === null, connectLabel: t('settings.channelRoster.connectEmail'), onConnect: () => { setManageChannel(null); setEmailDialogOpen(true) } }
      : null

  const testConnection = (item: Integration) => {
    if (item.id === 'smtp') {
      setEmailDialogOpen(true)
      return
    }
    if (item.id === 'linkedin') {
      setLinkedInDialogOpen(true)
      return
    }
    if (item.id === 'whatsapp') {
      setWhatsAppDialogOpen(true)
      return
    }
  }

  const startConnect = (item: Integration) => {
    if (item.id === 'smtp') {
      setEmailDialogOpen(true)
      return
    }
    if (item.id === 'linkedin') {
      setLinkedInDialogOpen(true)
      return
    }
    if (item.id === 'whatsapp') {
      setWhatsAppDialogOpen(true)
      return
    }
  }

  // 只展示**当前真能用**的集成。两条规则：
  //   1. comingSoon 的整张卡不渲染——一屏里五张点不动的「即将推出」不是功能丰富，
  //      是让人以为产品没做完，还把唯一能用的那张埋了起来；
  //   2. LinkedIn / WhatsApp 由出站渠道开关决定。
  // 标题里的计数与列表共用这一个数组，避免两处过滤条件各写一遍再写歪。
  const visibleIntegrations = INTEGRATIONS.filter((item) => {
    if (item.comingSoon) return false
    if (item.id === 'linkedin' || item.id === 'whatsapp') return isOutboundChannelEnabled(item.id)
    return true
  })

  return (
    <SettingsSection
      id="api"
      title={t('settings.integrations.title')}
      description={t('settings.integrations.description', { count: visibleIntegrations.length })}
    >
      <div className="grid gap-3 md:grid-cols-2">
        {visibleIntegrations.map((item, i) => {
          const copy = Object.hasOwn(INTEGRATION_COPY, item.id) ? INTEGRATION_COPY[item.id] : null
          const name = copy ? t(copy.nameKey) : item.name
          const purpose = copy?.purposeKey ? t(copy.purposeKey) : item.purpose
          const configuredDetails = copy ? copy.detailKeys.map((key) => t(key)) : item.details
          // 徽章只有一个位置，而账号可以有多个。有能用的就说「已连接」，
          // 坏掉的那个由下面的明细逐条列出——把它折进徽章会把可用状态盖掉。
          const smtpError = !smtpConnected && smtpConnections?.some((c) => c.status === 'error')
            ? t('settings.integrations.authFailedReconfigure')
            : null
          const isConnected = item.id === 'smtp' ? Boolean(smtpConnected)
            : item.id === 'linkedin' ? linkedInStatus?.health === 'connected'
            : item.id === 'whatsapp' ? Boolean(whatsAppAccounts?.some((account) => account.status === 'connected'))
              : false
          const hasLiveStatus = item.id === 'smtp' || item.id === 'linkedin' || item.id === 'whatsapp'
          const details = item.id === 'smtp' && smtpConnections?.length
            ? [
                ...smtpConnections.map((c) => `${c.email} · ${mailboxStatusLabel(c.status, t)} · ${t('settings.integrations.todayUsage', { sent: c.sentToday, limit: c.dailyLimit })}`),
                `SMTP ${smtpPrimary?.smtpHost}:${smtpPrimary?.smtpPort}`,
              ]
            : item.id === 'linkedin' && linkedInStatus?.configured
              ? [
                  `${linkedInStatus.email} · ${t('settings.integrations.todayUsage', { sent: linkedInStatus.sentToday ?? 0, limit: linkedInStatus.dailyLimit ?? 40 })}`,
                  linkedInStatus.health === 'challenge_required'
                    ? t('settings.integrations.linkedinChallenge')
                    : linkedInStatus.health === 'offline'
                      ? t('settings.integrations.linkedinOffline')
                      : t('settings.integrations.linkedinRealChannel'),
                ]
              : item.id === 'whatsapp' && whatsAppAccounts
              ? (whatsAppAccounts.length
                ? whatsAppAccounts.map((account) => `${account.displayName || account.phoneNumber || t('settings.integrations.whatsAppAccountFallback')} · ${whatsAppAccountStatusLabel(account.status, t)} · ${t('settings.integrations.todayUsage', { sent: account.sentToday, limit: account.dailyLimit })}`)
                : [t('settings.integrations.noWhatsAppAccount'), t('settings.integrations.whatsAppUnifiedInbox')])
              : configuredDetails
          return (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.4, delay: (i % 2) * 0.06 + Math.floor(i / 2) * 0.06, ease: EASE }}
              className="flex min-w-0 flex-wrap gap-3 rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised"
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md"
                style={{ backgroundColor: item.iconBg, color: item.iconFg }}
              >
                <item.icon size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-body-sm font-semibold text-sand-900">{name}</p>
                  {item.id === 'smtp' && smtpError ? (
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-700">
                      {smtpError}
                    </span>
                  ) : item.id === 'linkedin' && linkedInStatus?.health === 'challenge_required' ? (
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-700">
                      {t('settings.integrations.needsVerification')}
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-caption font-medium',
                        isConnected ? 'bg-success-bg text-success' : 'bg-sand-100 text-sand-500',
                      )}
                    >
                      {t(isConnected ? 'settings.integrations.connected' : 'settings.integrations.notConnected')}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-caption text-sand-600">{item.id === 'smtp' && smtpConnected ? t('settings.integrations.realEmailChannel') : item.id === 'whatsapp' && whatsAppAccounts ? t('settings.integrations.realWhatsAppAccount') : purpose}</p>
                <div className="mt-1.5 space-y-0.5">
                  {details.map((d) => (
                    <p key={d} className="font-mono text-[11px] leading-4 text-sand-500">{d}</p>
                  ))}
                </div>
                <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-1.5">
                  {isConnected ? (
                    <>
                      <button
                        type="button"
                        onClick={() => testConnection(item)}
                        className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-900"
                      >
                        <PlugZap size={12} />
                        {t('settings.integrations.testConnection')}
                      </button>
                      <button
                        type="button"
                        onClick={() => item.id === 'smtp'
                          ? setEmailDialogOpen(true)
                          : item.id === 'linkedin'
                            ? setLinkedInDialogOpen(true)
                          : item.id === 'whatsapp'
                            ? setWhatsAppDialogOpen(true)
                          : toast.success(t('settings.integrations.panelOpened'), {
                              description: t('settings.integrations.panelOpenedDescription', { name }),
                            })}
                        className="cursor-pointer rounded-md px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-900"
                      >
                        {t('settings.integrations.reconfigure')}
                      </button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      className="h-7 bg-pine-800 px-3 text-caption text-white hover:bg-pine-700"
                      onClick={() => hasLiveStatus && startConnect(item)}
                      disabled={!hasLiveStatus}
                    >
                      {hasLiveStatus
                        ? (item.id === 'smtp' && smtpError ? t('settings.integrations.reconfigure') : t('settings.integrations.connectNow'))
                        : t('settings.integrations.notAvailable')}
                      {hasLiveStatus && <ArrowRight size={12} />}
                    </Button>
                  )}
                  {(item.id === 'whatsapp' || item.id === 'smtp') && (
                    <button
                      type="button"
                      onClick={() => openManage(item.id as 'whatsapp' | 'smtp')}
                      className="cursor-pointer rounded-md px-2 py-1 text-caption font-medium text-pine-700 transition-colors duration-fast hover:bg-pine-50"
                    >
                      {t('settings.channelRoster.manage')}
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )
        })}
      </div>

      <EmailConnectionDialog
        open={emailDialogOpen}
        onOpenChange={setEmailDialogOpen}
        connection={smtpPrimary}
        onSaved={(saved) => setSmtpConnections((prev) => {
          const list = prev ?? []
          return list.some((c) => c.id === saved.id)
            ? list.map((c) => (c.id === saved.id ? saved : c))
            : [...list, saved]
        })}
      />
      <LinkedInConnectionDialog
        open={linkedInDialogOpen}
        onOpenChange={setLinkedInDialogOpen}
        status={linkedInStatus}
        onSaved={() => {
          setLinkedInDialogOpen(false)
          void getLinkedInStatus().then((r) => r.ok && setLinkedInStatus(r.status))
        }}
      />
      <WhatsAppConnectionDialog
        open={whatsAppDialogOpen}
        onOpenChange={setWhatsAppDialogOpen}
        onAccountsChange={setWhatsAppAccounts}
      />

      <ChannelManagementDrawer
        open={manageChannel !== null}
        onOpenChange={(open) => { if (!open) setManageChannel(null) }}
        title={rosterConfig?.title ?? ''}
        isAdmin={Boolean(isAdmin)}
        rows={rosterConfig?.rows ?? []}
        members={members}
        loading={rosterConfig?.loading}
        connectLabel={rosterConfig?.connectLabel ?? ''}
        onConnect={() => rosterConfig?.onConnect()}
      />
    </SettingsSection>
  )
}
