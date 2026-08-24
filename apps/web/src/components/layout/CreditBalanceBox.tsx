import { useCallback, useEffect, useState } from 'react'
import { Coins, RefreshCw } from 'lucide-react'
import { fetchTask3ProviderCredits, type ProviderCreditEntry, type ProviderCreditsDto } from '@/lib/search-leads/client'
import { getSession, isAdminSession } from '@/lib/team/session'
import { cn } from '@/lib/utils'

interface CreditBalanceBoxProps {
  collapsed?: boolean
}

const PROVIDERS: ReadonlyArray<{ key: keyof ProviderCreditsDto; label: string }> = [
  { key: 'importyeti', label: 'ImportYeti' },
  { key: 'outscraper', label: 'Outscraper' },
  { key: 'apollo', label: 'Apollo' },
  { key: 'openai', label: 'OpenAI' },
]

/** Human-readable value + honest sub-label (real balance vs. usage counter). */
function describeEntry(entry: ProviderCreditEntry | null | undefined): { value: string; note: string } {
  if (!entry) return { value: '—', note: '暂无数据' }
  if (entry.kind === 'balance') {
    return entry.unit === 'usd'
      ? { value: `$${entry.value.toFixed(2)}`, note: entry.status && entry.status !== 'valid' ? `余额 · ${entry.status}` : '账户余额' }
      : { value: entry.value.toFixed(1), note: '积分余额' }
  }
  return entry.unit === 'requests'
    ? { value: `${entry.used.toLocaleString()}${entry.limit ? ` / ${entry.limit.toLocaleString()}` : ''}`, note: '今日API请求' }
    : { value: `${entry.used}`, note: '本次会话调用' }
}

/**
 * Admin-only provider spend panel. Balances are captured for free from prior
 * calls; the refresh button forces a small live poll (ImportYeti ~0.1 credit,
 * Outscraper profile lookup is free).
 */
export function CreditBalanceBox({ collapsed }: CreditBalanceBoxProps) {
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
    const title = iy && iy.kind === 'balance' ? `ImportYeti 余额 ${iy.value.toFixed(1)}（点击刷新全部）` : '额度余额（点击刷新）'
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
        <span className="flex-1 text-caption font-medium text-[#9DB3A6]">额度余额</span>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          aria-label="刷新余额"
          title="刷新余额（ImportYeti 约 0.1 积分，其余免费）"
          className="shrink-0 rounded p-0.5 text-[#5F7A6D] transition-colors duration-fast hover:bg-white/[0.05] hover:text-[#E9F0EA] disabled:opacity-50"
        >
          <RefreshCw size={12} className={cn(refreshing && 'animate-spin')} />
        </button>
      </div>
      <ul className="flex flex-col gap-1">
        {PROVIDERS.map(({ key, label }) => {
          const { value, note } = describeEntry(credits?.[key])
          return (
            <li key={key} className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[11px] text-[#9DB3A6]" title={note}>{label}</span>
              <span className="shrink-0 font-mono text-[11px] font-semibold text-[#E9F0EA]">{value}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
