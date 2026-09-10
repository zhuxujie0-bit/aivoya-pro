import { emailProviderText } from '@/lib/email/provider-presentation'
import { localErrorMessage } from '@/i18n/local-error'
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { ExternalLink, Loader2, MailCheck } from 'lucide-react'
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
import { useLanguage } from '@/i18n/LanguageProvider'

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
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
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
      toast.success(tRef.current('settings.email.testPassed'), { description: `${emailProviderText(provider, 'label', tRef.current)} · ${draft.email}` })
    } else {
      toast.error(tRef.current('settings.email.testFailed'), { description: localErrorMessage(result.error, tRef.current) ?? tRef.current('settings.email.checkConnection') })
    }
  }

  const save = async () => {
    if (!provider || unsupported) return
    setSaving(true)
    /*
      收信同步此前只在「换服务商」那一刻按预设的 imap 字段算一次。自定义 SMTP 的预设里
      imap 是空的，所以哪怕用户自己把 IMAP 主机和端口填好了，这个开关仍然是关的——
      邮件发得出去、回信永远进不来，界面上没有任何地方说明为什么。
      改成按用户实际填的内容判定：填了 IMAP 就同步回信，留空就不同步，和那句
      「IMAP 可留空以关闭收信同步」的说明一致。
    */
    const result = await saveChannelAccount({
      ...draft,
      replySyncEnabled: Boolean(draft.imapHost?.trim() && draft.imapPort),
    })
    setSaving(false)
    if (result.ok && result.connection) {
      onSaved(result.connection)
      onOpenChange(false)
      toast.success(tRef.current('settings.email.connected'), {
        description: tRef.current('settings.email.connectedDescription', { email: result.connection.email }),
      })
    } else {
      toast.error(tRef.current('settings.email.saveFailed'), { description: localErrorMessage(result.error, tRef.current) ?? tRef.current('settings.email.testFirst') })
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <MailCheck size={18} className="text-pine-700" />
          {t('settings.email.dialogTitle')}
        </DialogTitle>
        <DialogDescription>
          {t('settings.email.dialogDescription')}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 py-1">
        <div className="grid gap-2">
          <Label htmlFor="email-provider">{t('settings.email.providerType')}</Label>
          <Select value={draft.providerId} onValueChange={updateProvider}>
            <SelectTrigger id="email-provider" className="h-10">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {providers.map((item) => (
                <SelectItem key={item.id} value={item.id}>{emailProviderText(item, 'label', t)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {provider && (
          <p className={unsupported ? 'text-sm text-amber-700' : 'text-sm text-sand-600'}>
            {emailProviderText(provider, 'instructions', t)}
            {/* 说明里那句「去设置 → 账户开启」在另一个网站的另一个页面，让人自己找是没必要的摩擦。 */}
            {provider.helpUrl && (
              <>
                {' '}
                <a
                  href={provider.helpUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-pine-700 underline underline-offset-2 hover:text-pine-800"
                >
                  {t('settings.email.openProviderHelp')}
                  <ExternalLink size={11} />
                </a>
              </>
            )}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="email-address">{t('settings.email.sender')}</Label>
            <Input id="email-address" value={draft.email} onChange={(event) => update('email', event.target.value)} placeholder="sales@example.com" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="email-secret">{t('settings.email.secret')}</Label>
            <Input id="email-secret" type="password" value={draft.authSecret} onChange={(event) => update('authSecret', event.target.value)} placeholder={connection ? t('settings.email.secretUpdatePlaceholder') : t('settings.email.secretPlaceholder')} />
          </div>
        </div>
        {custom && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="smtp-host">{t('settings.email.smtpServer')}</Label>
                <Input id="smtp-host" value={draft.smtpHost ?? ''} onChange={(event) => update('smtpHost', event.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="smtp-security">{t('settings.email.smtpSecurity')}</Label>
                <select
                  id="smtp-security"
                  aria-label={t('settings.email.smtpSecurity')}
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
                <Label htmlFor="imap-host">{t('settings.email.imapServerOptional')}</Label>
                <Input id="imap-host" value={draft.imapHost ?? ''} onChange={(event) => update('imapHost', event.target.value)} placeholder={t('settings.email.imapDisabledPlaceholder')} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="imap-port">{t('settings.email.imapPortOptional')}</Label>
                <Input id="imap-port" type="number" value={draft.imapPort ?? ''} onChange={(event) => update('imapPort', event.target.value ? Number(event.target.value) : undefined)} placeholder="993" />
              </div>
            </div>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="daily-limit">{t('settings.email.dailyLimit')}</Label>
            <Input id="daily-limit" type="number" min={1} max={300} value={draft.dailyLimit ?? 40} onChange={(event) => update('dailyLimit', Number(event.target.value))} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="delay-minutes">{t('settings.email.minDelay')}</Label>
            <Input id="delay-minutes" type="number" min={1} max={120} value={draft.minDelayMinutes ?? 6} onChange={(event) => update('minDelayMinutes', Number(event.target.value))} />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="ghost" className="text-sand-600" onClick={() => onOpenChange(false)}>{t('settings.email.cancel')}</Button>
        <Button variant="outline" disabled={!provider || unsupported || testing || saving} onClick={test}>
          {testing && <Loader2 size={14} className="animate-spin" />}
          {t('settings.email.testConnection')}
        </Button>
        <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={!provider || unsupported || testing || saving} onClick={save}>
          {saving && <Loader2 size={14} className="animate-spin" />}
          {t('settings.email.saveAndEnable')}
        </Button>
      </DialogFooter>
    </>
  )
}

export function EmailConnectionDialog({ open, onOpenChange, connection, onSaved }: EmailConnectionDialogProps) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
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
      else toast.error(tRef.current('settings.email.presetsLoadFailed'), {
        description: localErrorMessage(result.error, tRef.current) ?? tRef.current('settings.common.tryAgain'),
      })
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
