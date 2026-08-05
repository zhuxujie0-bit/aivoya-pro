import { useMemo, useState } from 'react'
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
  testChannelAccount,
  type EmailConnectionInput,
  type PublicChannelAccount,
} from '@/lib/email/client'

interface EmailConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  connection: PublicChannelAccount | null
  onSaved: (connection: PublicChannelAccount) => void
}

const PROVIDERS = [
  { id: 'alibaba-mail', label: '阿里企业邮箱', smtpHost: 'smtp.qiye.aliyun.com', smtpPort: 465, imapHost: 'imap.qiye.aliyun.com', imapPort: 993, security: 'ssl' },
  { id: 'tencent-exmail', label: '腾讯企业邮', smtpHost: 'smtp.exmail.qq.com', smtpPort: 465, imapHost: 'imap.exmail.qq.com', imapPort: 993, security: 'ssl' },
  { id: 'netease-mail', label: '网易企业邮箱', smtpHost: 'smtp.qiye.163.com', smtpPort: 465, imapHost: 'imap.qiye.163.com', imapPort: 993, security: 'ssl' },
  { id: 'gmail', label: 'Gmail SMTP', smtpHost: 'smtp.gmail.com', smtpPort: 465, imapHost: 'imap.gmail.com', imapPort: 993, security: 'ssl' },
  { id: 'outlook', label: 'Outlook / Microsoft 365', smtpHost: 'smtp.office365.com', smtpPort: 587, imapHost: 'outlook.office365.com', imapPort: 993, security: 'starttls' },
  { id: 'custom-smtp', label: '自定义 SMTP', smtpHost: '', smtpPort: 465, imapHost: '', imapPort: 993, security: 'ssl' },
] as const

const DEFAULT_DRAFT: EmailConnectionInput = {
  providerId: 'alibaba-mail',
  email: '',
  authSecret: '',
  smtpHost: 'smtp.qiye.aliyun.com',
  smtpPort: 465,
  imapHost: 'imap.qiye.aliyun.com',
  imapPort: 993,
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
    imapPort: connection.imapPort,
    security: connection.security === 'starttls' ? 'starttls' : 'ssl',
    dailyLimit: connection.dailyLimit,
    minDelayMinutes: connection.minDelayMinutes,
    replySyncEnabled: true,
  }
}

interface EmailConnectionFormProps {
  initialDraft: EmailConnectionInput
  connection: PublicChannelAccount | null
  onOpenChange: (open: boolean) => void
  onSaved: (connection: PublicChannelAccount) => void
}

function EmailConnectionForm({ initialDraft, connection, onOpenChange, onSaved }: EmailConnectionFormProps) {
  const [draft, setDraft] = useState<EmailConnectionInput>(initialDraft)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const provider = useMemo(() => PROVIDERS.find((item) => item.id === draft.providerId) ?? PROVIDERS[0], [draft.providerId])

  const update = <Key extends keyof EmailConnectionInput>(key: Key, value: EmailConnectionInput[Key]) => {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const updateProvider = (providerId: string) => {
    const next = PROVIDERS.find((item) => item.id === providerId) ?? PROVIDERS[0]
    setDraft((current) => ({
      ...current,
      providerId: next.id,
      smtpHost: next.smtpHost,
      smtpPort: next.smtpPort,
      imapHost: next.imapHost,
      imapPort: next.imapPort,
      security: next.security,
    }))
  }

  const test = async () => {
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
              {PROVIDERS.map((item) => (
                <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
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
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="smtp-host">SMTP 服务器</Label>
            <Input id="smtp-host" value={draft.smtpHost ?? ''} onChange={(event) => update('smtpHost', event.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="smtp-port">SMTP 端口</Label>
            <Input id="smtp-port" type="number" value={draft.smtpPort ?? 465} onChange={(event) => update('smtpPort', Number(event.target.value))} />
          </div>
        </div>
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
        <Button variant="outline" disabled={testing || saving} onClick={test}>
          {testing && <Loader2 size={14} className="animate-spin" />}
          测试连接
        </Button>
        <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={testing || saving} onClick={save}>
          {saving && <Loader2 size={14} className="animate-spin" />}
          保存并启用
        </Button>
      </DialogFooter>
    </>
  )
}

export function EmailConnectionDialog({ open, onOpenChange, connection, onSaved }: EmailConnectionDialogProps) {
  const initialDraft = useMemo(() => draftFromConnection(connection), [connection])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[560px]">
        {open && (
          <EmailConnectionForm
            key={`${connection?.id ?? 'new'}-${open ? 'open' : 'closed'}`}
            initialDraft={initialDraft}
            connection={connection}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
