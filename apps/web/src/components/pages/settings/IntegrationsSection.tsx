import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowRight, Check, Loader2, PlugZap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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

/** Section 2 — API 集成（8 个集成卡） */
export function IntegrationsSection() {
  const [testing, setTesting] = useState<string | null>(null)
  const [connected, setConnected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(INTEGRATIONS.map((i) => [i.id, i.connected])),
  )
  const [connectTarget, setConnectTarget] = useState<Integration | null>(null)
  const [emailDialogOpen, setEmailDialogOpen] = useState(false)
  const [smtpConnection, setSmtpConnection] = useState<PublicChannelAccount | null>(null)
  const [linkedInDialogOpen, setLinkedInDialogOpen] = useState(false)
  const [linkedInStatus, setLinkedInStatus] = useState<LinkedInStatusDto | null>(null)
  const [whatsAppDialogOpen, setWhatsAppDialogOpen] = useState(false)
  const [whatsAppAccounts, setWhatsAppAccounts] = useState<PublicWhatsAppAccount[] | null>(null)
  const [oauthStep, setOauthStep] = useState<1 | 2>(1)
  const [oauthLoading, setOauthLoading] = useState(false)

  useEffect(() => {
    void listChannelAccounts().then((result) => {
      if (result.ok) setSmtpConnection(result.connections[0] ?? null)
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
    setTesting(item.id)
    window.setTimeout(() => {
      setTesting(null)
      toast.success('连接正常', {
        description: <span>{item.name} · 延迟 <span className="font-mono">182ms</span></span>,
      })
    }, 1000)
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
    setOauthStep(1)
    setConnectTarget(item)
  }

  const nextOauth = () => {
    if (oauthStep === 1) {
      setOauthLoading(true)
      window.setTimeout(() => {
        setOauthLoading(false)
        setOauthStep(2)
      }, 900)
    } else {
      setOauthLoading(true)
      window.setTimeout(() => {
        setOauthLoading(false)
        if (connectTarget) {
          setConnected((c) => ({ ...c, [connectTarget.id]: true }))
          toast.success(`${connectTarget.name} 已连接`, { description: '字段映射已完成 · 首次同步任务已排队' })
        }
        setConnectTarget(null)
      }, 900)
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
          const smtpError = smtpConnection?.status === 'error'
            ? '认证失败，请重新配置'
            : null
          const isConnected = item.id === 'smtp' ? smtpConnection?.status === 'connected'
            : item.id === 'linkedin' ? linkedInStatus?.health === 'connected'
            : item.id === 'whatsapp' ? Boolean(whatsAppAccounts?.some((account) => account.status === 'connected'))
              : connected[item.id]
          const details = item.id === 'smtp' && smtpConnection
            ? [`${smtpConnection.email} · 今日 ${smtpConnection.sentToday}/${smtpConnection.dailyLimit}`, `SMTP ${smtpConnection.smtpHost}:${smtpConnection.smtpPort}`]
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
                ? whatsAppAccounts.map((account) => `${account.displayName || account.phoneNumber || 'WhatsApp 账号'} · ${account.status} · 今日 ${account.sentToday}/${account.dailyLimit}`)
                : ['尚未连接 WhatsApp 商务账号', '连接后可在统一回复中处理会话'])
              : item.details
          return (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.4, delay: (i % 2) * 0.06 + Math.floor(i / 2) * 0.06, ease: EASE }}
              className="flex gap-3 rounded-lg border border-sand-200 bg-white p-5 shadow-card transition-all duration-fast hover:-translate-y-0.5 hover:shadow-raised"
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
                <p className="mt-0.5 text-caption text-sand-600">{item.id === 'smtp' && smtpConnection?.status === 'connected' ? '真实邮件发送通道' : item.id === 'whatsapp' && whatsAppAccounts ? '真实 WhatsApp 商务账号' : item.purpose}</p>
                <div className="mt-1.5 space-y-0.5">
                  {details.map((d) => (
                    <p key={d} className="font-mono text-[11px] leading-4 text-sand-500">{d}</p>
                  ))}
                </div>
                <div className="mt-2.5 flex items-center gap-1.5">
                  {isConnected ? (
                    <>
                      <button
                        type="button"
                        disabled={testing === item.id}
                        onClick={() => testConnection(item)}
                        className="flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-caption text-sand-600 transition-colors duration-fast hover:bg-sand-100 hover:text-sand-900 disabled:opacity-60"
                      >
                        {testing === item.id ? <Loader2 size={12} className="animate-spin" /> : <PlugZap size={12} />}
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
                      onClick={() => startConnect(item)}
                    >
                      {item.id === 'smtp' && smtpError ? '重新配置' : '立即连接'}
                      <ArrowRight size={12} />
                    </Button>
                  )}
                </div>
              </div>
            </motion.div>
          )
        })}
      </div>

      {/* OAuth 连接模拟 Modal（2 步） */}
      <Dialog open={connectTarget != null} onOpenChange={(o) => !o && setConnectTarget(null)}>
        <DialogContent className="rounded-xl sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>连接 {connectTarget?.name}</DialogTitle>
            <DialogDescription>OAuth 授权流程 · 步骤 {oauthStep} / 2</DialogDescription>
          </DialogHeader>
          {/* 步骤条 */}
          <div className="flex items-center gap-2">
            {[1, 2].map((s) => (
              <div key={s} className="flex flex-1 items-center gap-2">
                <span
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-caption font-semibold',
                    oauthStep >= s ? 'bg-pine-800 text-white' : 'bg-sand-100 text-sand-500',
                  )}
                >
                    {oauthStep > s ? <Check size={12} /> : s}
                </span>
                <span className="text-caption text-sand-600">{s === 1 ? '账号授权' : '字段映射'}</span>
                {s === 1 && <span className="h-px flex-1 bg-sand-200" />}
              </div>
            ))}
          </div>
          <div className="rounded-md border border-sand-200 bg-sand-50 p-4 text-body-sm text-sand-700">
            {oauthStep === 1 ? (
              <>
                将跳转至 {connectTarget?.name} 官方授权页，申请以下权限：
                <ul className="mt-2 list-inside list-disc space-y-1 text-caption text-sand-600">
                  <li>读取联系人与公司基础信息</li>
                  <li>同步活动与阶段变更（双向）</li>
                  <li>不获取任何消息内容</li>
                </ul>
              </>
            ) : (
              <>
                授权成功。已自动完成字段映射：
                <ul className="mt-2 list-inside list-disc space-y-1 text-caption text-sand-600">
                  <li>线索阶段 → Aivoya 漏斗阶段（7 级）</li>
                  <li>联系人 ↔ 三级验证档案</li>
                  <li>每 15 分钟增量同步</li>
                </ul>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConnectTarget(null)}>取消</Button>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={oauthLoading} onClick={nextOauth}>
              {oauthLoading && <Loader2 size={14} className="animate-spin" />}
              {oauthStep === 1 ? '前往授权' : '完成连接'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <EmailConnectionDialog
        open={emailDialogOpen}
        onOpenChange={setEmailDialogOpen}
        connection={smtpConnection}
        onSaved={setSmtpConnection}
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
