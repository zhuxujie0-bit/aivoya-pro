import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Bot, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { fmtNum } from '@/data/mock'
import { Button } from '@/components/ui/button'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface MeEntitlement {
  key: string
  kind: 'FEATURE' | 'QUOTA'
  enabled: boolean
  limit: string | null
  used: string | null
  reserved: string | null
}

interface MeResponse {
  tenant?: {
    accountManagerName: string | null
    accountManagerEmail: string | null
  }
  subscription?: {
    planName: string
    endsAt: string | null
  } | null
  entitlements?: MeEntitlement[]
}

interface QuotaBar {
  key: string
  used: string | null
  limit: string | null
  reserved: string | null
  amber: boolean
}

const ENTITLEMENT_LABEL_KEYS: Record<string, TranslationKey> = {
  'phase0.test.jobs': 'settings.billing.quota.agentTasks',
  'product.parse': 'settings.billing.quota.productParsing',
  'content.generate-text': 'settings.billing.quota.contentGeneration',
  'buyer.discovery.runs': 'settings.billing.quota.buyerSearch',
  'buyer.discovery.provider_requests': 'settings.billing.quota.buyerRequests',
}

function toQuotaBars(entitlements: readonly MeEntitlement[]): QuotaBar[] {
  return entitlements
    .filter((entitlement) => entitlement.kind === 'QUOTA' && entitlement.enabled)
    .map((entitlement) => ({
      key: entitlement.key,
      used: entitlement.used,
      limit: entitlement.limit,
      reserved: entitlement.reserved,
      amber: entitlement.key === 'phase0.test.jobs',
    }))
}

function countValue(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

function displayCount(value: string | null): string {
  const parsed = countValue(value)
  return parsed === null ? '—' : fmtNum(parsed)
}

/** Section 5 — 用量与账单 */
export function BillingSection() {
  const { t, date } = useLanguage()
  const [quotaBars, setQuotaBars] = useState<QuotaBar[] | null>(null)
  const [billingSummary, setBillingSummary] = useState<MeResponse | null>(null)
  const [billingLoading, setBillingLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) throw new Error('ME_REQUEST_FAILED')
        return response.json() as Promise<MeResponse>
      })
      .then((me) => {
        if (cancelled) return
        setBillingSummary(me)
        setQuotaBars(toQuotaBars(me.entitlements ?? []))
      })
      .catch(() => {
        if (!cancelled) {
          setBillingSummary(null)
          setQuotaBars([])
        }
      })
      .finally(() => {
        if (!cancelled) setBillingLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const subscription = billingSummary?.subscription ?? null
  const accountManagerName = billingSummary?.tenant?.accountManagerName ?? null
  const accountManagerEmail = billingSummary?.tenant?.accountManagerEmail ?? null
  const endsAt = subscription?.endsAt
    ? date(new Date(subscription.endsAt))
    : subscription
      ? t('settings.billing.longTerm')
      : '—'

  return (
    <div className="flex flex-col gap-4">
      {/* 当前计划卡（深底） */}
      <motion.div
        id="billing"
        className="scroll-mt-24 rounded-xl bg-pine-950 p-6 shadow-card"
        initial={{ opacity: 0, y: 16 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.2 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-micro-upper text-amber-400">Billing</p>
            <h2 className="mt-1 text-h2 text-[#E9F0EA]">{t('settings.billing.title')}</h2>
            <p className="mt-1.5 text-caption text-pine-200">
              {billingLoading ? t('settings.billing.loadingTenant') : quotaBars?.length ? t('settings.billing.liveTenantData') : t('settings.billing.noData')}
            </p>
          </div>
        </div>
        <div className="mt-6 grid gap-3 border-t border-pine-800 pt-5 sm:grid-cols-3">
          <div>
            <p className="text-caption text-pine-300">{t('settings.billing.currentPlan')}</p>
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{subscription?.planName ?? '—'}</p>
          </div>
          <div>
            <p className="text-caption text-pine-300">{t('settings.billing.contractEnd')}</p>
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{endsAt}</p>
          </div>
          <div>
            <p className="text-caption text-pine-300">{t('settings.billing.accountManager')}</p>
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{accountManagerName ?? accountManagerEmail ?? '—'}</p>
            {accountManagerEmail && (
              <>
                <p className="mt-0.5 truncate text-caption text-pine-300">{accountManagerEmail}</p>
                <a
                  className="mt-2 inline-flex text-caption font-medium text-amber-400 underline-offset-2 hover:underline"
                  href={`mailto:${accountManagerEmail}`}
                >
                  {t('settings.billing.contactManager')}
                </a>
              </>
            )}
          </div>
        </div>
      </motion.div>

      {/* 用量 */}
      <SettingsSection id="billing-usage" title={t('settings.billing.usageTitle')} description={t('settings.billing.usageDescription')}>
        <div className="flex flex-col gap-4">
          {quotaBars?.map((bar, i) => {
            const used = countValue(bar.used)
            const limit = countValue(bar.limit)
            const pct = used !== null && limit !== null && limit > 0
              ? Math.min(100, (used / limit) * 100)
              : 0
            return (
              <div key={bar.key}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-body-sm font-medium text-sand-800">
                    {Object.hasOwn(ENTITLEMENT_LABEL_KEYS, bar.key) ? t(ENTITLEMENT_LABEL_KEYS[bar.key]) : bar.key}
                  </span>
                  <span className="font-mono text-caption text-sand-600">
                    {displayCount(bar.used)} / {displayCount(bar.limit)}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-sand-200">
                  <motion.div
                    className={cn('h-full rounded-full', bar.amber ? 'bg-amber-500' : 'bg-pine-400')}
                    initial={{ width: 0 }}
                    whileInView={{ width: `${pct}%` }}
                    viewport={{ once: true, amount: 0.6 }}
                    transition={{ duration: 0.8, delay: i * 0.1, ease: EASE }}
                  />
                </div>
                {bar.reserved !== null && (
                  <p className="mt-1 text-right font-mono text-[11px] text-sand-500">{t('settings.billing.reserved', { count: displayCount(bar.reserved) })}</p>
                )}
              </div>
            )
          })}
          {!billingLoading && quotaBars?.length === 0 && (
            <p className="py-4 text-center text-body-sm text-sand-500">{t('settings.billing.noData')}</p>
          )}
          {billingLoading && <p className="py-4 text-center text-body-sm text-sand-500">{t('settings.billing.loading')}</p>}
        </div>

        {/* 附加服务 */}
        <div className="mt-5 flex items-center gap-3 rounded-md border border-sand-200 bg-sand-50 p-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-pine-100 text-pine-600">
            <Bot size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-sand-900">
              {t('settings.billing.avatarQuota')} <span className="ml-1 font-mono text-caption text-sand-600">2 / 2</span>
            </p>
            <p className="text-caption text-sand-500">{t('settings.billing.avatarQuotaFull')}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success(t('settings.billing.purchaseRecorded'), { description: t('settings.billing.purchaseRecordedDescription') })}
          >
            <Plus size={14} />
            {t('settings.billing.purchase')}
          </Button>
        </div>
      </SettingsSection>
    </div>
  )
}
