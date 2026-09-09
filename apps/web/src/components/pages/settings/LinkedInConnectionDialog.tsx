import { localErrorMessage } from '@/i18n/local-error'
import { useMemo, useState, useLayoutEffect, useRef } from 'react'
import { Linkedin, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  saveLinkedInAccount,
  testLinkedInAccount,
  type LinkedInStatusDto,
} from '@/lib/linkedin/client'
import { useLanguage } from '@/i18n/LanguageProvider'

interface LinkedInConnectionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  status: LinkedInStatusDto | null
  onSaved: () => void
}

interface LinkedInDraft {
  email: string
  password: string
  dailyLimit: number
}

function draftFromStatus(status: LinkedInStatusDto | null): LinkedInDraft {
  return {
    email: status?.configured ? status.email ?? '' : '',
    password: '',
    dailyLimit: status?.configured ? status.dailyLimit ?? 40 : 40,
  }
}

interface LinkedInConnectionFormProps {
  initialDraft: LinkedInDraft
  status: LinkedInStatusDto | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

function LinkedInConnectionForm({ initialDraft, status, onOpenChange, onSaved }: LinkedInConnectionFormProps) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [draft, setDraft] = useState<LinkedInDraft>(initialDraft)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)

  const update = <Key extends keyof LinkedInDraft>(key: Key, value: LinkedInDraft[Key]) => {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const test = async () => {
    setTesting(true)
    const result = await testLinkedInAccount({ email: draft.email, password: draft.password })
    setTesting(false)
    if (result.ok) {
      toast.success(tRef.current('settings.linkedin.testPassed'), { description: draft.email })
    } else if (result.error.category === 'challenge_required') {
      toast.error(tRef.current('settings.linkedin.verificationRequired'), { description: localErrorMessage(result.error, tRef.current) })
    } else {
      toast.error(tRef.current('settings.linkedin.testFailed'), { description: localErrorMessage(result.error, tRef.current) })
    }
  }

  const save = async () => {
    setSaving(true)
    const result = await saveLinkedInAccount({
      email: draft.email,
      password: draft.password,
      dailyLimit: draft.dailyLimit,
    })
    setSaving(false)
    if (result.ok) {
      toast.success(tRef.current('settings.linkedin.connected'), {
        description: tRef.current('settings.linkedin.connectedDescription', { email: result.account.email }),
      })
      onSaved()
    } else if (result.error.category === 'challenge_required') {
      toast.error(tRef.current('settings.linkedin.verificationRequired'), { description: localErrorMessage(result.error, tRef.current) })
    } else {
      toast.error(tRef.current('settings.linkedin.saveFailed'), { description: localErrorMessage(result.error, tRef.current) })
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Linkedin size={18} className="text-pine-700" />
          {t('settings.linkedin.dialogTitle')}
        </DialogTitle>
        <DialogDescription>
          {t('settings.linkedin.dialogDescription')}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 py-1">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="linkedin-email">{t('settings.linkedin.loginEmail')}</Label>
            <Input
              id="linkedin-email"
              value={draft.email}
              onChange={(event) => update('email', event.target.value)}
              placeholder="you@example.com"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="linkedin-password">{t('settings.linkedin.password')}</Label>
            <Input
              id="linkedin-password"
              type="password"
              value={draft.password}
              onChange={(event) => update('password', event.target.value)}
              placeholder={status?.configured ? t('settings.linkedin.passwordUpdatePlaceholder') : t('settings.linkedin.passwordPlaceholder')}
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="linkedin-daily-limit">{t('settings.linkedin.dailyLimit')}</Label>
            <Input
              id="linkedin-daily-limit"
              type="number"
              min={1}
              max={300}
              value={draft.dailyLimit}
              onChange={(event) => update('dailyLimit', Number(event.target.value))}
            />
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="ghost" className="text-sand-600" onClick={() => onOpenChange(false)}>{t('settings.linkedin.cancel')}</Button>
        <Button variant="outline" disabled={testing || saving} onClick={test}>
          {testing && <Loader2 size={14} className="animate-spin" />}
          {t('settings.linkedin.testConnection')}
        </Button>
        <Button className="bg-pine-800 text-white hover:bg-pine-700" disabled={testing || saving} onClick={save}>
          {saving && <Loader2 size={14} className="animate-spin" />}
          {t('settings.linkedin.save')}
        </Button>
      </DialogFooter>
    </>
  )
}

export function LinkedInConnectionDialog({ open, onOpenChange, status, onSaved }: LinkedInConnectionDialogProps) {
  const initialDraft = useMemo(() => draftFromStatus(status), [status])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[560px]">
        {open && (
          <LinkedInConnectionForm
            key={`${status?.configured ? status.email ?? 'configured' : 'new'}-${open ? 'open' : 'closed'}`}
            initialDraft={initialDraft}
            status={status}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
