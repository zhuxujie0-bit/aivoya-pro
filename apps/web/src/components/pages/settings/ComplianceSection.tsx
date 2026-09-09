import { localErrorMessage } from '@/i18n/local-error'
import { useEffect, useState, useLayoutEffect, useRef } from 'react'
import { Bot, Download, FileBadge, Loader2, Lock, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { COMPLIANCE_SWITCHES, DATA_COMPLIANCE } from './data'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'
import { getAutomationSettings, setInboxAutonomousReply } from '@/lib/settings/automation-client'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const COMPLIANCE_SWITCH_COPY: Record<string, { titleKey: TranslationKey; descriptionKey: TranslationKey }> = {
  'manual-auth': {
    titleKey: 'settings.compliance.switch.manualAuth.title',
    descriptionKey: 'settings.compliance.switch.manualAuth.description',
  },
  'new-market-review': {
    titleKey: 'settings.compliance.switch.newMarketReview.title',
    descriptionKey: 'settings.compliance.switch.newMarketReview.description',
  },
  'sensitive-confirm': {
    titleKey: 'settings.compliance.switch.sensitiveConfirm.title',
    descriptionKey: 'settings.compliance.switch.sensitiveConfirm.description',
  },
}

const DATA_COMPLIANCE_KEYS: readonly TranslationKey[] = [
  'settings.compliance.data.0',
  'settings.compliance.data.1',
  'settings.compliance.data.2',
]

/** Section 3 — 合规与安全（外发管控 / 数据合规 / 审计日志） */
export function ComplianceSection() {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [switches, setSwitches] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(COMPLIANCE_SWITCHES.map((s) => [s.id, s.defaultOn])),
  )

  // 主动回复·自动跟进 —— 真实后端开关（tenant_feature_flags / INBOX_AUTONOMOUS_REPLY）。
  const [autoReply, setAutoReply] = useState(false)
  const [autoReplyLoading, setAutoReplyLoading] = useState(true)
  const [autoReplySaving, setAutoReplySaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const res = await getAutomationSettings(controller.signal)
      if (controller.signal.aborted) return
      if (res.ok && res.settings) setAutoReply(res.settings.inboxAutonomousReply)
      setAutoReplyLoading(false)
    })()
    return () => controller.abort()
  }, [])

  const toggleAutoReply = async (v: boolean) => {
    setAutoReplySaving(true)
    const prev = autoReply
    setAutoReply(v) // optimistic
    const res = await setInboxAutonomousReply(v)
    setAutoReplySaving(false)
    if (res.ok && res.settings) {
      setAutoReply(res.settings.inboxAutonomousReply)
      toast.success(tRef.current('settings.compliance.saved'), {
        description: v
          ? tRef.current('settings.compliance.autoReplyEnabledToast')
          : tRef.current('settings.compliance.autoReplyDisabledToast'),
      })
    } else {
      setAutoReply(prev) // rollback
      toast.error(tRef.current('settings.compliance.notSaved'), { description: localErrorMessage(res.error, tRef.current) ?? tRef.current('settings.common.tryAgain') })
    }
  }

  const toggle = (id: string, title: string, v: boolean) => {
    setSwitches((s) => ({ ...s, [id]: v }))
    toast.success(t('settings.compliance.saved'), {
      description: t('settings.compliance.switchToast', {
        title,
        state: t(v ? 'settings.compliance.enabled' : 'settings.compliance.disabled'),
      }),
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 外发管控 */}
      <SettingsSection id="compliance" title={t('settings.compliance.title')} description={t('settings.compliance.description')}>
        <div className="flex flex-col gap-3">
          {/* 主动回复·自动跟进 —— 真实后端开关 */}
          <div className="flex items-center justify-between gap-4 rounded-md border border-pine-300 bg-pine-50/60 p-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                <Bot size={14} className="text-pine-700" />
                {t('settings.compliance.autoReplyTitle')}
              </p>
              <p className="mt-0.5 text-caption text-sand-600">
                {t('settings.compliance.autoReplyDescription')}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {autoReplyLoading || autoReplySaving ? (
                <Loader2 size={14} className="animate-spin text-sand-400" />
              ) : (
                <span className={cn('text-caption', autoReply ? 'text-pine-700' : 'text-sand-500')}>
                  {t(autoReply ? 'settings.compliance.isEnabled' : 'settings.compliance.isDisabled')}
                </span>
              )}
              <Switch
                checked={autoReply}
                disabled={autoReplyLoading || autoReplySaving}
                onCheckedChange={(v) => void toggleAutoReply(v)}
              />
            </div>
          </div>
          {COMPLIANCE_SWITCHES.map((item) => {
            const copy = Object.hasOwn(COMPLIANCE_SWITCH_COPY, item.id) ? COMPLIANCE_SWITCH_COPY[item.id] : null
            const title = copy ? t(copy.titleKey) : item.title
            const description = copy ? t(copy.descriptionKey) : item.description
            return (
            <div
              key={item.id}
              className={cn(
                'flex items-center justify-between gap-4 rounded-md border p-4',
                item.emphasize
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-sand-200 bg-white',
              )}
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                  {title}
                  {item.locked && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Lock size={12} className="text-sand-400" />
                        </TooltipTrigger>
                        <TooltipContent>{t('settings.compliance.lockedTooltip')}</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                </p>
                <p className="mt-0.5 text-caption text-sand-600">{description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={cn('text-caption', switches[item.id] ? 'text-pine-700' : 'text-sand-500')}>
                  {t(switches[item.id] ? 'settings.compliance.isEnabled' : 'settings.compliance.isDisabled')}
                </span>
                <Switch
                  checked={switches[item.id]}
                  disabled={item.locked}
                  onCheckedChange={(v) => toggle(item.id, title, v)}
                />
              </div>
            </div>
          )})}
        </div>
      </SettingsSection>

      {/* 数据合规 */}
      <SettingsSection
        id="compliance-data"
        title={t('settings.compliance.dataTitle')}
        description={t('settings.compliance.dataDescription')}
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success(t('settings.compliance.certGenerated'), { description: t('settings.compliance.certGeneratedDescription') })}
          >
            <FileBadge size={14} />
            {t('settings.compliance.viewCertificate')}
          </Button>
        }
      >
        <div className="flex flex-col gap-2.5">
          {DATA_COMPLIANCE.map((d, index) => (
            <div key={d.text} className="flex items-center gap-2.5 rounded-md bg-success-bg/60 px-3 py-2.5">
              <ShieldCheck size={15} className="shrink-0 text-success" />
              <p className="flex-1 text-body-sm text-sand-800">{DATA_COMPLIANCE_KEYS[index] ? t(DATA_COMPLIANCE_KEYS[index]) : d.text}</p>
              {d.date && <span className="font-mono text-caption text-sand-500">{d.date}</span>}
            </div>
          ))}
        </div>
      </SettingsSection>

      {/* 审计日志 */}
      <SettingsSection
        id="compliance-audit"
        title={t('settings.compliance.auditTitle')}
        description={t('settings.compliance.auditDescription')}
        actions={
          <Button
            variant="outline"
            size="sm"
            className="border-sand-300"
            onClick={() => toast.success(t('settings.compliance.exportCreated'), { description: t('settings.compliance.exportCreatedDescription') })}
          >
            <Download size={14} />
            {t('settings.compliance.export')}
          </Button>
        }
        noPadding
      >
        <div data-lenis-prevent className="overflow-x-auto px-5 pb-5">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr className="bg-sand-100 text-left">
                <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">{t('settings.compliance.time')}</th>
                <th className="px-3 py-2 text-caption font-medium text-sand-600">{t('settings.compliance.operator')}</th>
                <th className="px-3 py-2 text-caption font-medium text-sand-600">{t('settings.compliance.action')}</th>
                <th className="px-3 py-2 text-caption font-medium text-sand-600">{t('settings.compliance.object')}</th>
                <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">{t('settings.compliance.result')}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-caption text-sand-500">{t('settings.compliance.auditUnavailable')}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SettingsSection>
    </div>
  )
}
