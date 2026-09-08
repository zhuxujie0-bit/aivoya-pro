import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, PlugZap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { INTEGRATIONS, type Integration } from './data'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'
import { EmailConnectionDialog } from './EmailConnectionDialog'
import { LinkedInConnectionDialog } from './LinkedInConnectionDialog'
import { listChannelAccounts, type PublicChannelAccount } from '@/lib/email/client'
import { getLinkedInStatus, type LinkedInStatusDto } from '@/lib/linkedin/client'
import { WhatsAppConnectionDialog } from './WhatsAppConnectionDialog'
import { listWhatsAppAccounts, type PublicWhatsAppAccount } from '@/lib/whatsapp/client'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

function mailboxStatusLabel(status: PublicChannelAccount['status']): string {
  if (status === 'connected') return '已连接'
  if (status === 'error') return '认证失败'
  return '未连接'
}

/**
 * WhatsApp 账号状态的中文文案。
 *
 * 这一行原来直接把 `account.status` 拼进卡片描述里，于是用户看到的是 `connected`
 * 这种枚举原值——而同一个文件里早就有 mailboxStatusLabel 在给邮箱做同样的事。
 * 服务端把该字段声明成裸 string，所以这里对未知值兜底成「未连接」而不是原样透出。
 */
function whatsAppAccountStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    connected: '已连接',
    connecting: '连接中',
    disconnected: '已断开',
    deleting: '删除中',
    failed: '连接失败',
  }
  return labels[status] ?? '未连接'
}

/** Section 2 — API 集成（8 个集成卡） */
export function IntegrationsSection() {
  const [emailDialogOpen, setEmailDialogOpen] = useState(false)
  const [smtpConnections, setSmtpConnections] = useState<PublicChannelAccount[] | null>(null)
  const [linkedInDialogOpen, setLinkedInDialogOpen] = useState(false)
  const [linkedInStatus, setLinkedInStatus] = useState<LinkedInStatusDto | null>(null)
  const [whatsAppDialogOpen, setWhatsAppDialogOpen] = useState(false)
  const [whatsAppAccounts, setWhatsAppAccounts] = useState<PublicWhatsAppAccount[] | null>(null)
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

  return (
    <SettingsSection
      id="api"
      title="API 集成"
      description="8 个外部服务 · Agent 数据与触达能力来源"
    >
      <div className="grid gap-3 md:grid-cols-2">
        {INTEGRATIONS.map((item, i) => {
          // 徽章只有一个位置，而账号可以有多个。有能用的就说「已连接」，
          // 坏掉的那个由下面的明细逐条列出——把它折进徽章会把可用状态盖掉。
          const smtpError = !smtpConnected && smtpConnections?.some((c) => c.status === 'error')
            ? '认证失败，请重新配置'
            : null
          const isConnected = item.id === 'smtp' ? Boolean(smtpConnected)
            : item.id === 'linkedin' ? linkedInStatus?.health === 'connected'
            : item.id === 'whatsapp' ? Boolean(whatsAppAccounts?.some((account) => account.status === 'connected'))
              : false
          const hasLiveStatus = item.id === 'smtp' || item.id === 'linkedin' || item.id === 'whatsapp'
          const details = item.id === 'smtp' && smtpConnections?.length
            ? [
                ...smtpConnections.map((c) => `${c.email} · ${mailboxStatusLabel(c.status)} · 今日 ${c.sentToday}/${c.dailyLimit}`),
                `SMTP ${smtpPrimary?.smtpHost}:${smtpPrimary?.smtpPort}`,
              ]
            : item.id === 'linkedin' && linkedInStatus?.configured
              ? [
                  `${linkedInStatus.email} · 今日 ${linkedInStatus.sentToday ?? 0}/${linkedInStatus.dailyLimit ?? 40}`,
                  linkedInStatus.health === 'challenge_required'
                    ? '需要安全验证：请在浏览器登录 LinkedIn 后重新连接'
                    : linkedInStatus.health === 'offline'
                      ? 'LinkedIn helper 未运行（请在电脑上启动 linkedin-sidecar）'
                      : '真实 LinkedIn 触达通道',
                ]
              : item.id === 'whatsapp' && whatsAppAccounts
              ? (whatsAppAccounts.length
                ? whatsAppAccounts.map((account) => `${account.displayName || account.phoneNumber || 'WhatsApp 账号'} · ${whatsAppAccountStatusLabel(account.status)} · 今日 ${account.sentToday}/${account.dailyLimit}`)
                : ['尚未连接 WhatsApp 商务账号', '连接后可在统一回复中处理会话'])
              : item.id === 'smtp' && smtpConnections
                ? ['当前租户暂无邮箱连接', '下一步：点击「立即连接」配置 SMTP / IMAP']
                : item.details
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
                  <p className="truncate text-body-sm font-semibold text-sand-900">{item.name}</p>
                  {item.id === 'smtp' && smtpError ? (
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-700">
                      {smtpError}
                    </span>
                  ) : item.id === 'linkedin' && linkedInStatus?.health === 'challenge_required' ? (
                    <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-caption font-medium text-amber-700">
                      需要验证
                    </span>
                  ) : (
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-caption font-medium',
                        isConnected ? 'bg-success-bg text-success' : 'bg-sand-100 text-sand-500',
                      )}
                    >
                      {isConnected ? '已连接' : '未连接'}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-caption text-sand-600">{item.id === 'smtp' && smtpConnected ? '真实邮件发送通道' : item.id === 'whatsapp' && whatsAppAccounts ? '真实 WhatsApp 商务账号' : item.purpose}</p>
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
                        测试连接
                      </button>
                      <button
                        type="button"
                        onClick={() => item.id === 'smtp'
                          ? setEmailDialogOpen(true)
                          : item.id === 'linkedin'
                            ? setLinkedInDialogOpen(true)
                          : item.id === 'whatsapp'
                            ? setWhatsAppDialogOpen(true)
                          : toast.success('配置面板已打开', { description: `${item.name} · 修改将即时同步至相关 Agent` })}
                        className="cursor-pointer rounded-md px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-900"
                      >
                        重新配置
                      </button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      className="h-7 bg-pine-800 px-3 text-caption text-white hover:bg-pine-700"
                      onClick={() => hasLiveStatus && startConnect(item)}
                      disabled={!hasLiveStatus}
                    >
                      {hasLiveStatus ? (item.id === 'smtp' && smtpError ? '重新配置' : '立即连接') : '暂未接入'}
                      {hasLiveStatus && <ArrowRight size={12} />}
                    </Button>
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
    </SettingsSection>
  )
}
