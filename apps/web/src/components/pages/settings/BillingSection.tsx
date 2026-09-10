import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Bot, Plus } from 'lucide-react'
// Import the catalog from its subpath (not the '@aivoya/contracts' barrel): the barrel
// re-exports server-only modules that use node:crypto, which crash in the browser.
import { CREDITS, CREDIT_DISPLAY_ORDER, PACKS, creditLabel, type PackDef } from '@aivoya/contracts/pricing/catalog'
import { fmtNum } from '@/data/mock'
import { Button } from '@/components/ui/button'
import { SettingsSection } from './Section'
import { CreditPurchaseDialog } from './CreditPurchaseDialog'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { pricingCreditLabel, pricingCreditDescription, pricingPlanName } from '@/lib/pricing/presentation'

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
    planKey?: string
    planName: string
    endsAt: string | null
  } | null
  entitlements?: MeEntitlement[]
}

interface QuotaBar {
  key: string
  label: string
  desc: string
  used: string | null
  limit: string | null
  reserved: string | null
}

const ENTITLEMENT_LABEL_KEYS: Record<string, TranslationKey> = {
  'phase0.test.jobs': 'settings.billing.quota.agentTasks',
  'product.parse': 'settings.billing.quota.productParsing',
  'content.generate-text': 'settings.billing.quota.contentGeneration',
  'buyer.discovery.runs': 'settings.billing.quota.buyerSearch',
  'buyer.discovery.provider_requests': 'settings.billing.quota.buyerRequests',
}

// Order the meters the way the pricing catalog does, and label them from the same
// single source of truth so the billing screen stays in sync with plans/prices.
const CREDIT_ORDER = new Map(CREDIT_DISPLAY_ORDER.map((key, index) => [key as string, index]))

function toQuotaBars(entitlements: readonly MeEntitlement[]): QuotaBar[] {
  return entitlements
    .filter((entitlement) => entitlement.kind === 'QUOTA' && entitlement.enabled)
    .map((entitlement) => ({
      key: entitlement.key,
      label: creditLabel(entitlement.key),
      desc: Object.hasOwn(CREDITS, entitlement.key) ? CREDITS[entitlement.key as keyof typeof CREDITS].desc : '',
      used: entitlement.used,
      limit: entitlement.limit,
      reserved: entitlement.reserved,
    }))
    .sort((left, right) => (CREDIT_ORDER.get(left.key) ?? 99) - (CREDIT_ORDER.get(right.key) ?? 99))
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

/**
 * Section 5 — 用量与账单
 *
 * readOnly: 面向普通成员的只读额度视图——展示「还剩 N」与本月用量，但隐藏一切
 * 花钱入口（额度不足购买 CTA、数字人增购）。购买/升级属于管理员（老板）的决策。
 */
export function BillingSection({ readOnly = false }: { readOnly?: boolean } = {}) {
  const { t, date } = useLanguage()
  const [quotaBars, setQuotaBars] = useState<QuotaBar[] | null>(null)
  const [billingSummary, setBillingSummary] = useState<MeResponse | null>(null)
  const [billingLoading, setBillingLoading] = useState(true)
  const [buyPack, setBuyPack] = useState<PackDef | null>(null)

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
    <div className="flex min-w-0 flex-col gap-4">
      {/* 当前计划卡（深底） */}
      <motion.div
        id="billing"
        className="scroll-mt-24 min-w-0 rounded-xl bg-pine-950 p-6 shadow-card"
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
            <p className="mt-1 text-body-sm font-medium text-[#E9F0EA]">{pricingPlanName(subscription?.planKey ?? '', t, subscription?.planName ?? '—')}</p>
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
            const remaining = used !== null && limit !== null ? Math.max(0, limit - used) : null
            // Bar = proportion REMAINING (a fuel gauge): full green when credits are plentiful,
            // shrinking + turning amber → red as they run low. Falls back to a full bar when the
            // limit is unknown/zero so a healthy account never looks empty.
            const remainingPct = remaining !== null && limit !== null && limit > 0
              ? Math.max(0, Math.min(100, (remaining / limit) * 100))
              : 100
            // Color thresholds by proportion REMAINING: amber at ≤1/3 left, red at ≤1/10 left.
            const low = remainingPct <= 100 / 3
            const critical = remainingPct <= 10
            const barColor = critical ? 'bg-red-500' : low ? 'bg-amber-500' : 'bg-pine-500'
            return (
              <div key={bar.key}>
                <div className="mb-1.5 flex items-baseline justify-between">
                  <span className="text-body-sm font-medium text-sand-800" title={pricingCreditDescription(bar.key, t, bar.desc)}>
                    {pricingCreditLabel(bar.key, t, Object.hasOwn(ENTITLEMENT_LABEL_KEYS, bar.key) ? t(ENTITLEMENT_LABEL_KEYS[bar.key]) : bar.label)}
                  </span>
                  <span className="text-caption text-sand-600">
                    {t('settings.billing.remainingPrefix')}<span className={cn('font-mono font-medium', critical ? 'text-red-600' : low ? 'text-amber-600' : 'text-sand-800')}>{remaining === null ? '—' : fmtNum(remaining)}</span>
                    <span className="ml-1 font-mono text-[11px] text-sand-500">{t('settings.billing.usageFraction', { used: displayCount(bar.used), limit: displayCount(bar.limit) })}</span>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-sand-200">
                  <motion.div
                    className={cn('h-full rounded-full', barColor)}
                    initial={{ width: 0 }}
                    whileInView={{ width: `${remainingPct}%` }}
                    viewport={{ once: true, amount: 0.6 }}
                    transition={{ duration: 0.8, delay: i * 0.1, ease: EASE }}
                  />
                </div>
                <div className="mt-1 flex items-center justify-between">
                  {(() => {
                    const pack = !readOnly && low ? PACKS.find((p) => p.creditKey === bar.key) : undefined
                    return pack ? (
                      <button
                        type="button"
                        onClick={() => setBuyPack(pack)}
                        className={cn('text-[11px] font-medium hover:underline', critical ? 'text-red-600' : 'text-amber-600')}
                      >
                        {t('settings.billing.buyLowCredits')}
                      </button>
                    ) : <span />
                  })()}
                  {bar.reserved !== null && countValue(bar.reserved) ? (
                    <p className="font-mono text-[11px] text-sand-500">{t('settings.billing.reserved', { count: displayCount(bar.reserved) })}</p>
                  ) : null}
                </div>
              </div>
            )
          })}
          {!billingLoading && quotaBars?.length === 0 && (
            <p className="py-4 text-center text-body-sm text-sand-500">{t('settings.billing.noData')}</p>
          )}
          {billingLoading && <p className="py-4 text-center text-body-sm text-sand-500">{t('settings.billing.loading')}</p>}
        </div>

        {/* 附加服务：数字人形象加购入口（仅管理员可见）。用量数字来自实时额度桶，非写死。 */}
        {!readOnly && (() => {
          const avatarBar = quotaBars?.find((bar) => bar.key === 'digital_human.avatars')
          if (!avatarBar) return null
          const used = countValue(avatarBar.used)
          const limit = countValue(avatarBar.limit)
          const remaining = used !== null && limit !== null ? Math.max(0, limit - used) : null
          const status = remaining === null
            ? t('settings.billing.avatarQuotaMore')
            : remaining === 0
              ? t('settings.billing.avatarQuotaFull')
              : t('settings.billing.avatarQuotaRemaining', { count: fmtNum(remaining) })
          const avatarPack = PACKS.find((pack) => pack.creditKey === 'digital_human.avatars')
          return (
            <div className="mt-5 flex min-w-0 flex-wrap items-center gap-3 rounded-md border border-sand-200 bg-sand-50 p-4">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-pine-100 text-pine-600">
                <Bot size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-body-sm font-medium text-sand-900">
                  {pricingCreditLabel(avatarBar.key, t, avatarBar.label)} <span className="ml-1 font-mono text-caption text-sand-600">{displayCount(avatarBar.used)} / {displayCount(avatarBar.limit)}</span>
                </p>
                <p className="text-caption text-sand-500">{status}</p>
              </div>
              {avatarPack && (
                <Button className="ml-auto" variant="ghost" size="sm" onClick={() => setBuyPack(avatarPack)}>
                  <Plus size={14} />
                  {t('settings.billing.purchase')}
                </Button>
              )}
            </div>
          )
        })()}
      </SettingsSection>

      {buyPack && <CreditPurchaseDialog pack={buyPack} onClose={() => setBuyPack(null)} />}
    </div>
  )
}
