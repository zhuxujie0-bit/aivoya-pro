import { useCallback, useEffect, useState } from 'react'
import { Coins, RefreshCw } from 'lucide-react'
import { fetchTask3ProviderCredits, type ProviderCreditEntry, type ProviderCreditsDto } from '@/lib/search-leads/client'
import { getSession, isAdminSession } from '@/lib/team/session'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

interface CreditBalanceBoxProps {
  collapsed?: boolean
}

const PROVIDERS: ReadonlyArray<{ key: keyof ProviderCreditsDto; labelKey: TranslationKey }> = [
  { key: 'importyeti', labelKey: 'layout.providerTradeData' },
  { key: 'outscraper', labelKey: 'layout.providerCompanyData' },
  { key: 'apollo', labelKey: 'layout.providerContactData' },
  // 前三个都做了文案映射，只有这一条漏了，直接把供应商名摆在了界面上。
  { key: 'openai', labelKey: 'layout.providerAiModel' },
]

/** Human-readable value + honest sub-label for the tenant-scoped usage ledger. */
function describeEntry(entry: ProviderCreditEntry | null | undefined): { value: string; noteKey: TranslationKey } {
  if (!entry) return { value: '—', noteKey: 'layout.noUsageData' }
  return { value: entry.used.toFixed(1), noteKey: 'layout.tenantQuotaUsed' }
}

/**
 * Admin-only provider spend panel. Values are tenant-scoped aggregates from
 * ProviderUsage; refreshing this panel is always a database-only read.
 */
export function CreditBalanceBox({ collapsed }: CreditBalanceBoxProps) {
  const { t } = useLanguage()
  // Admins see the panel. When no one has logged in yet, the app is the default
  // owner workspace (an admin), so show it then too; a logged-in member is hidden.
  const [isAdmin] = useState(() => {
    const session = getSession()
    return session ? isAdminSession(session) : true
  })
  const [credits, setCredits] = useState<ProviderCreditsDto | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async (refresh: boolean) => {
    const apiConfig = { apiBaseUrl: (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim().replace(/\/+$/, '') ?? '' }
    if (refresh) setRefreshing(true)
    try {
      const result = await fetchTask3ProviderCredits(apiConfig, { refresh })
      if (result.ok && result.credits) setCredits(result.credits)
    } catch {
      // Panel stays silent on transient errors.
    } finally {
      if (refresh) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    if (isAdmin) void load(false)
  }, [isAdmin, load])

  if (!isAdmin) return null

  if (collapsed) {
    const iy = credits?.importyeti
    const title = iy && iy.kind === 'usage' && iy.unit === 'credits'
      ? t('layout.tradeDataUsedRefresh', { value: iy.used.toFixed(1) })
      : t('layout.usageRefresh')
    return (
      <button
        type="button"
        onClick={() => void load(true)}
        title={title}
        className="mb-2 flex h-9 w-full cursor-pointer items-center justify-center rounded-md text-amber-400 hover:bg-white/[0.05]"
      >
        <Coins size={16} />
      </button>
    )
  }

  return (
    <div className="mb-2 rounded-lg border border-white/[0.06] bg-pine-900 p-2.5">
      <div className="mb-1.5 flex items-center gap-2">
        <Coins size={14} className="shrink-0 text-amber-400" />
        <span className="flex-1 text-caption font-medium text-[#9DB3A6]">{t('layout.usage')}</span>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          aria-label={t('layout.refreshUsage')}
          title={t('layout.refreshUsageDescription')}
          className="shrink-0 rounded p-0.5 text-[#5F7A6D] transition-colors duration-fast hover:bg-white/[0.05] hover:text-[#E9F0EA] disabled:opacity-50"
        >
          <RefreshCw size={12} className={cn(refreshing && 'animate-spin')} />
        </button>
      </div>
      <ul className="flex flex-col gap-1">
        {PROVIDERS.map(({ key, labelKey }) => {
          const { value, noteKey } = describeEntry(credits?.[key])
          return (
            <li key={key} className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[11px] text-[#9DB3A6]" title={t(noteKey)}>{t(labelKey)}</span>
              <span className="shrink-0 font-mono text-[11px] font-semibold text-[#E9F0EA]">{value}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
