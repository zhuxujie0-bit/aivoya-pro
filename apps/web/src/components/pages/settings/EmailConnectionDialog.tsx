import { useEffect, useMemo, useState } from 'react'
import { Loader2, MailCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  saveChannelAccount,
  listEmailProviderPresets,
  testChannelAccount,
  type EmailConnectionInput,
  type EmailProviderPreset,
  type PublicChannelAccount,
} from '@/lib/email/client'

interface EmailConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connection: PublicChannelAccount | null
  onSaved: (connection: PublicChannelAccount) => void
}

const DEFAULT_DRAFT: EmailConnectionInput = {
  providerId: 'alibaba-mail',
  email: '',
  authSecret: '',
  smtpHost: '',
  smtpPort: 465,
  imapHost: '',
  security: 'ssl',
  dailyLimit: 40,
  minDelayMinutes: 6,
  replySyncEnabled: true,
}

function draftFromConnection(connection: PublicChannelAccount | null): EmailConnectionInput {
  if (!connection) return DEFAULT_DRAFT
  return {
    providerId: connection.providerId,
    email: connection.email,
    authSecret: '',
    smtpHost: connection.smtpHost,
    smtpPort: connection.smtpPort,
    imapHost: connection.imapHost,
    imapPort: connection.imapPort ?? undefined,
    security: connection.security === 'starttls' ? 'starttls' : 'ssl',
    dailyLimit: connection.dailyLimit,
    minDelayMinutes: connection.minDelayMinutes,
    replySyncEnabled: connection.replySyncEnabled,
  }
}

interface EmailConnectionFormProps {
  initialDraft: EmailConnectionInput
  connection: PublicChannelAccount | null
  onOpenChange: (open: boolean) => void
  onSaved: (connection: PublicChannelAccount) => void
  providers: EmailProviderPreset[]
}

function EmailConnectionForm({ initialDraft, connection, onOpenChange, onSaved, providers }: EmailConnectionFormProps) {
  const [draft, setDraft] = useState<EmailConnectionInput>(initialDraft)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const provider = useMemo(() => providers.find((item) => item.id === draft.providerId), [draft.providerId, providers])
  const custom = provider?.id === 'custom-smtp'
  const unsupported = provider?.status === 'unsupported'

  const update = <Key extends keyof EmailConnectionInput>(key: Key, value: EmailConnectionInput[Key]) => {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const updateProvider = (providerId: string) => {
    const next = providers.find((item) => item.id === providerId)
    if (next) setDraft((current) => applyProvider(current, next))
  }

  const test = async () => {
    if (!provider || unsupported) return
    setTesting(true)
    const result = await testChannelAccount(draft)
    setTesting(false)
    if (result.ok) {
      toast.success('邮箱连接测试通过', { description: `${provider.label} · ${draft.email}` })
    } else {
      toast.error('邮箱连接测试失败', { description: result.error?.message ?? '请检查服务器、端口和授权码。' })
    }
  }

  const save = async () => {
    if (!provider || unsupported) return
    setSaving(true)
    const result = await saveChannelAccount(draft)
    setSaving(false)
    if (result.ok && result.connection) {
      onSaved(result.connection)
      onOpenChange(false)
      toast.success('发信邮箱已连接', { description: `${result.connection.email} 可用于真实邮件发送。` })
    } else {
      toast.error('保存失败', { description: result.error?.message ?? '请先完成邮箱连接测试。' })
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <MailCheck size={18} className="text-pine-700" />
          连接企业邮箱
        </DialogTitle>
        <DialogDescription>
          使用邮箱授权码或客户端安全密码连接发信通道。密钥只保存在后端加密数据库中。
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 py-1">
        <div className="grid gap-2">
          <Label htmlFor="email-provider">邮箱类型</Label>
          <Select value={draft.providerId} onValueChange={updateProvider}>
            <SelectTrigger id="email-provider" className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {providers.map((item) => (
                <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {provider && (
          <p className={unsupported ? 'text-sm text-amber-700' : 'text-sm text-sand-600'}>
            {provider.instructions}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="email-address">发信邮箱</Label>
            <Input id="email-address" value={draft.email} onChange={(event) => update('email', event.target.value)} placeholder="sales@example.com" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="email-secret">授权码 / 安全密码</Label>
            <Input id="email-secret" type="password" value={draft.authSecret} onChange={(event) => update('authSecret', event.target.value)} placeholder={connection ? '重新输入后更新' : '邮箱客户端授权码'} />
          </div>
        </div>
        {custom && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="smtp-host">SMTP 服务器</Label>
                <Input id="smtp-host" value={draft.smtpHost ?? ''} onChange={(event) => update('smtpHost', event.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="smtp-security">SMTP 安全模式</Label>
                <select
                  id="smtp-security"
                  aria-label="SMTP 安全模式"
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm"
                  value={draft.security ?? 'ssl'}
                  onChange={(event) => {
                    const security = event.target.value === 'starttls' ? 'starttls' : 'ssl'
                    setDraft((current) => ({ ...current, security, smtpPort: security === 'starttls' ? 587 : 465 }))
                  }}
                >
                  <option value="ssl">SSL / TLS（465）</option>
                  <option value="starttls">STARTTLS（587）</option>
                </select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="imap-host">IMAP 服务器（可选）</Label>
                <Input id="imap-host" value={draft.imapHost ?? ''} onChange={(event) => update('imapHost', event.target.value)} placeholder="留空则关闭收信同步" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="imap-port">IMAP 端口（可选）</Label>
                <Input id="imap-port" type="number" value={draft.imapPort ?? ''} onChange={(event) => update('imapPort', event.target.value ? Number(event.target.value) : undefined)} placeholder="993" />
              </div>
            </div>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="daily-limit">每日发信上限</Label>
            <Input id="daily-limit" type="number" min={1} max={300} value={draft.dailyLimit ?? 40} onChange={(event) => update('dailyLimit', Number(event.target.value))} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="delay-minutes">最小发送间隔（分钟）</Label>
            <Input id="delay-minutes" type="number" min={1} max={120} value={draft.minDelayMinutes ?? 6} onChange={(event) => update('minDelayMinutes', Number(event.target.value))} />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="ghost" className="text-sand-600" onClick={() => onOpenChange(false)}>取消</Button>
        <Button variant="outline" disabled={!provider || unsupported || testing || saving} onClick={test}>
          {testing && <Loader2 size={14} className="animate-spin" />}
          测试连接
        </Button>
        <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={!provider || unsupported || testing || saving} onClick={save}>
          {saving && <Loader2 size={14} className="animate-spin" />}
          保存并启用
        </Button>
      </DialogFooter>
    </>
  )
}

export function EmailConnectionDialog({ open, onOpenChange, connection, onSaved }: EmailConnectionDialogProps) {
  const [providers, setProviders] = useState<EmailProviderPreset[]>([])
  const initialDraft = useMemo(() => {
    const current = draftFromConnection(connection)
    if (connection) return current
    const provider = providers.find((item) => item.id === current.providerId) ?? providers[0]
    return provider ? applyProvider(current, provider) : current
  }, [connection, providers])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void listEmailProviderPresets().then((result) => {
      if (cancelled) return
      if (result.ok && result.providers) setProviders(result.providers)
      else toast.error('邮箱能力列表加载失败', { description: result.error?.message ?? '请稍后重试。' })
    })
    return () => { cancelled = true }
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[560px]">
        {open && providers.length > 0 && (
          <EmailConnectionForm
            key={`${connection?.id ?? 'new'}-${open ? 'open' : 'closed'}`}
            initialDraft={initialDraft}
            connection={connection}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
            providers={providers}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function applyProvider(current: EmailConnectionInput, provider: EmailProviderPreset): EmailConnectionInput {
  return {
    ...current,
    providerId: provider.id,
    smtpHost: provider.smtp.host,
    smtpPort: provider.smtp.port,
    imapHost: provider.imap.host,
    imapPort: provider.imap.port ?? undefined,
    security: provider.smtp.security,
    replySyncEnabled: Boolean(provider.imap.host && provider.imap.port),
  }
}
