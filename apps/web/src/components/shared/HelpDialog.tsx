import { useState } from 'react'
import { CircleHelp, Copy } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/i18n/LanguageProvider'

// Same published contact as website/src/components/Footer.tsx.
const SUPPORT_EMAIL = 'hello@engintel.ai'

export function HelpDialog({ recovery = false }: { recovery?: boolean }) {
  const { t } = useLanguage()
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  async function copyContact() {
    try {
      await navigator.clipboard.writeText(SUPPORT_EMAIL)
      setCopied(true)
      setCopyFailed(false)
    } catch {
      setCopyFailed(true)
    }
  }
  return (
    <Dialog onOpenChange={() => { setCopied(false); setCopyFailed(false) }}>
      <DialogTrigger asChild>
        {recovery
          ? <button type="button" className="text-body-sm text-pine-700 hover:underline">{t('auth.login.forgotPassword')}</button>
          : <button type="button" aria-label={t('core.help')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sand-600 hover:bg-sand-100"><CircleHelp size={17} /></button>}
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(recovery ? 'cx-auth.support.recoveryTitle' : 'cx-auth.support.title')}</DialogTitle>
          <DialogDescription>{t(recovery ? 'cx-auth.support.recoveryDescription' : 'cx-auth.support.description')}</DialogDescription>
        </DialogHeader>
        {!recovery && <ol className="list-decimal space-y-3 pl-5 text-sm text-sand-700">
          <li>{t('cx-auth.support.products')}</li>
          <li>{t('cx-auth.support.content')}</li>
          <li>{t('cx-auth.support.customers')}</li>
          <li>{t('cx-auth.support.results')}</li>
        </ol>}
        <div className="space-y-3 rounded-lg border border-sand-200 p-4 text-sm">
          <p>{t('cx-auth.support.contactInstructions')}</p>
          <a className="break-all text-pine-700 underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          <div><Button variant="outline" onClick={() => { void copyContact() }}><Copy size={14} />{t(copied ? 'cx-auth.support.copied' : 'cx-auth.support.copy')}</Button></div>
          {copyFailed && <p role="alert">{t('cx-auth.support.copyFailed')}</p>}
          {copied && <p role="status">{t('cx-auth.support.notSent')}</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
