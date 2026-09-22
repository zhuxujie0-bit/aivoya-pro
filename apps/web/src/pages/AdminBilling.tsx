import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { toast } from 'sonner'
import {
  CREDIT_DISPLAY_ORDER,
  CREDITS,
  PACKS,
  PLAN_KEYS,
  PLANS,
  UNLIMITED,
  type CreditKey,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import type { BillingIntentView } from '@aivoya/contracts/billing/intents'
import type { PaymentView } from '@aivoya/contracts/billing/checkout'
// Subpath imports (never the barrel — it pulls node:crypto into the browser bundle).
import { WORKSPACE_FUNCTION_IDS, type MemberView, type WorkspaceFunctionId } from '@aivoya/contracts/auth/members'
import type { InvitePending } from '@aivoya/contracts/auth/invites'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { pricingCreditLabel, pricingPackLabel, pricingPlanName } from '@/lib/pricing/presentation'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import '@/i18n/catalogs/internal/register'

interface Bucket {
  entitlementKey: string
  periodKey: string
  limit: string
  used: string
  reserved: string
}
interface TenantRow {
  tenantId: string
  slug: string
  name: string
  status: string
  planKey: string | null
  planName: string | null
  subscriptionEndsAt: string | null
  memberCount: number
  seatLimitOverride: number | null
  buckets: Bucket[]
}

const CURRENT_PERIOD = new Date().toISOString().slice(0, 7)
const TENANT_STATUS_KEYS: Readonly<Record<string, string>> = {
  ACTIVE: 'admin.statusActive',
  SUSPENDED: 'admin.statusSuspended',
  CLOSED: 'admin.statusClosed',
}

/** 中文功能标签（与 WORKSPACE_FUNCTION_IDS 对应，运营后台内部展示用）。 */
const FUNCTION_LABELS: Record<WorkspaceFunctionId, string> = {
  leads: originalText('线索池'),
  discovery: originalText('客户发现'),
  campaigns: originalText('触达活动'),
  inbox: originalText('统一收件箱'),
  products: originalText('产品资料库'),
  content: originalText('内容创作'),
  analytics: originalText('数据分析'),
  integrations: originalText('集成'),
  billing: originalText('账单'),
  compliance: originalText('合规'),
  team: originalText('团队'),
}

/** 有效席位上限：优先用手动覆盖，否则用套餐默认；返回 null 表示无套餐/未知，-1 表示不限。 */
function effectiveSeatLimit(tenant: Pick<TenantRow, 'planKey' | 'seatLimitOverride'>): number | null {
  if (tenant.seatLimitOverride != null) return tenant.seatLimitOverride
  if (tenant.planKey && tenant.planKey in PLANS) return PLANS[tenant.planKey as PlanKey].seats
  return null
}

/** 席位上限展示：不限 / 数字 / —。 */
function seatLimitLabel(limit: number | null): string {
  if (limit === null) return '—'
  if (limit === UNLIMITED) return originalText('不限')
  return String(limit)
}

// ---- 租户筛选（运营后台，纯前端；数据均已随 /admin/tenants 返回）----

type PlanFilter = 'all' | PlanKey | 'none'
type StatusFilter = 'all' | 'ACTIVE' | 'SUSPENDED' | 'CLOSED'
/** 「需关注」动作队列的标记。 */
type AttentionFlag = 'lowCredits' | 'expiringSoon' | 'seatsFull' | 'idle'
const ATTENTION_FLAGS: readonly AttentionFlag[] = ['lowCredits', 'expiringSoon', 'seatsFull', 'idle']
const ATTENTION_LABELS: Readonly<Record<AttentionFlag, string>> = {
  lowCredits: originalText('额度不足'),
  expiringSoon: originalText('即将到期'),
  seatsFull: originalText('席位已满'),
  idle: originalText('未激活'),
}

/** 付费套餐：有套餐且非免费。 */
function isPaidPlan(t: Pick<TenantRow, 'planKey'>): boolean {
  return t.planKey != null && t.planKey !== 'free'
}

/** 席位已满：有有效上限（非「不限」）且成员数已达上限。 */
function seatsFull(t: TenantRow): boolean {
  const limit = effectiveSeatLimit(t)
  return limit != null && limit !== UNLIMITED && t.memberCount >= limit
}

/** 即将到期：订阅在未来 days 天内到期。 */
function isExpiringSoon(t: TenantRow, days = 30): boolean {
  if (!t.subscriptionEndsAt) return false
  const ends = new Date(t.subscriptionEndsAt).getTime()
  if (Number.isNaN(ends)) return false
  const now = Date.now()
  return ends >= now && ends <= now + days * 24 * 60 * 60 * 1000
}

/** 额度不足：任一当前周期额度剩余占比低于 pct。 */
function lowCredits(t: TenantRow, pct = 0.15): boolean {
  return t.buckets.some((b) => {
    if (b.periodKey !== CURRENT_PERIOD) return false
    const limit = Number(b.limit)
    if (!(limit > 0)) return false
    return (limit - Number(b.used)) / limit < pct
  })
}

/** 未激活：付费套餐但当前周期额度完全未使用。 */
function isIdle(t: TenantRow): boolean {
  if (!isPaidPlan(t)) return false
  const totalUsed = t.buckets
    .filter((b) => b.periodKey === CURRENT_PERIOD)
    .reduce((sum, b) => sum + Number(b.used), 0)
  return totalUsed === 0
}

function matchesFlag(t: TenantRow, flag: AttentionFlag): boolean {
  switch (flag) {
    case 'lowCredits': return lowCredits(t)
    case 'expiringSoon': return isExpiringSoon(t)
    case 'seatsFull': return seatsFull(t)
    case 'idle': return isIdle(t)
  }
}

/** 可点选的筛选胶囊（沿用套餐按钮的选中态配色）。count=0 的「需关注」项传 disabled 置灰。 */
function Chip({ active, onClick, disabled, children }: { active: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-full border px-3 py-1 text-caption transition-colors ${
        active
          ? 'border-primary bg-primary font-medium text-primary-foreground'
          : disabled
            ? 'cursor-not-allowed border-sand-100 bg-white text-sand-300'
            : 'border-sand-200 bg-white text-sand-600 hover:bg-sand-50'
      }`}
    >
      {children}
    </button>
  )
}

/** Resolve local catalog labels for stable intent IDs while preserving source notes and names. */
function intentLabel(intent: BillingIntentView, t: ReturnType<typeof useLanguage>['t']): string {
  if (intent.kind === 'topup') {
    const pack = PACKS.find((p) => p.id === intent.packId)
    const name = pack ? pricingPackLabel(pack.id, t, pack.label) : t('admin.intentUnknownPack')
    return `${name} × ${intent.quantity}`
  }
  const planName = intent.targetPlanKey && Object.hasOwn(PLANS, intent.targetPlanKey)
    ? pricingPlanName(intent.targetPlanKey, t, PLANS[intent.targetPlanKey as PlanKey].name)
    : t('admin.intentUnknownPlan')
  return t('admin.intentUpgrade', { plan: planName })
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) throw new Error(`${res.status}`)
  return res.json() as Promise<T>
}

/** 运营控制台 — 跨租户管理套餐与额度（system.admin 专属）。 */
export default function AdminBilling() {
  const { t, date } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [tenants, setTenants] = useState<TenantRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adjustFor, setAdjustFor] = useState<TenantRow | null>(null)
  const [planFor, setPlanFor] = useState<TenantRow | null>(null)
  const [membersFor, setMembersFor] = useState<TenantRow | null>(null)
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [planFilter, setPlanFilter] = useState<PlanFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [flags, setFlags] = useState<Set<AttentionFlag>>(new Set())
  const [intents, setIntents] = useState<BillingIntentView[] | null>(null)
  const [busyIntent, setBusyIntent] = useState<string | null>(null)
  const [payments, setPayments] = useState<PaymentView[] | null>(null)
  const [busyPayment, setBusyPayment] = useState<string | null>(null)

  const reload = useCallback(() => {
    setError(null)
    api<{ tenants: TenantRow[] }>('/admin/tenants')
      .then((data) => setTenants(data.tenants))
      .catch(() => setError('admin.loadError'))
  }, [])

  const reloadIntents = useCallback(() => {
    api<{ intents: BillingIntentView[] }>('/admin/billing-intents')
      .then((data) => setIntents(data.intents))
      .catch(() => setIntents([]))
  }, [])

  const reloadPayments = useCallback(() => {
    api<{ payments: PaymentView[] }>('/admin/payments')
      .then((data) => setPayments(data.payments))
      .catch(() => setPayments([]))
  }, [])

  useEffect(reload, [reload])
  useEffect(reloadIntents, [reloadIntents])
  useEffect(reloadPayments, [reloadPayments])

  const markPaymentPaid = async (id: string) => {
    setBusyPayment(id)
    try {
      await api(`/admin/payments/${id}/mark-paid`, { method: 'POST' })
      toast.success(originalText('已标记为已支付并开通'))
      reloadPayments()
      reload()
    } catch {
      toast.error(originalText('操作失败'))
    } finally {
      setBusyPayment(null)
    }
  }

  const approveIntent = async (id: string) => {
    setBusyIntent(id)
    try {
      await api(`/admin/billing-intents/${id}/approve`, { method: 'POST' })
      toast.success(tRef.current('admin.intentApproved'))
      reloadIntents()
      reload()
    } catch {
      toast.error(tRef.current('admin.intentApprovalFailed'))
    } finally {
      setBusyIntent(null)
    }
  }

  const rejectIntent = async (id: string) => {
    setBusyIntent(id)
    try {
      await api(`/admin/billing-intents/${id}/reject`, { method: 'POST' })
      toast(tRef.current('admin.intentRejected'))
      reloadIntents()
    } catch {
      toast.error(tRef.current('admin.intentRejectionFailed'))
    } finally {
      setBusyIntent(null)
    }
  }

  const q = search.trim().toLowerCase()
  const activeFlags = [...flags]
  const filtered = tenants?.filter((tenant) => {
    if (q && !tenant.name.toLowerCase().includes(q) && !tenant.slug.toLowerCase().includes(q)) return false
    if (planFilter === 'none' ? tenant.planKey != null : planFilter !== 'all' && tenant.planKey !== planFilter) return false
    if (statusFilter !== 'all' && tenant.status !== statusFilter) return false
    // 「需关注」多选按 OR 合并：命中任一标记即显示（动作队列）。
    if (activeFlags.length > 0 && !activeFlags.some((f) => matchesFlag(tenant, f))) return false
    return true
  }) ?? null

  // 概览与每个「需关注」标记的计数（对全部租户统计，不受筛选影响）。
  const all = tenants ?? []
  const summary = {
    total: all.length,
    paying: all.filter(isPaidPlan).length,
    trial: all.filter((tt) => !isPaidPlan(tt)).length,
    expiring: all.filter((tt) => isExpiringSoon(tt)).length,
    low: all.filter((tt) => lowCredits(tt)).length,
  }
  const flagCounts = {
    lowCredits: all.filter((tt) => lowCredits(tt)).length,
    expiringSoon: all.filter((tt) => isExpiringSoon(tt)).length,
    seatsFull: all.filter(seatsFull).length,
    idle: all.filter(isIdle).length,
  } satisfies Record<AttentionFlag, number>

  const anyFilterActive = planFilter !== 'all' || statusFilter !== 'all' || flags.size > 0 || q.length > 0
  const toggleFlag = (f: AttentionFlag) => setFlags((cur) => {
    const next = new Set(cur)
    if (next.has(f)) next.delete(f)
    else next.add(f)
    return next
  })
  const clearFilters = () => { setPlanFilter('all'); setStatusFilter('all'); setFlags(new Set()); setSearch('') }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('admin.consoleTitle')}
        description={t('admin.consoleDescription')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" asChild>
              <Link to="/admin/revenue">{originalText('营收看板')}</Link>
            </Button>
            <Button size="sm" onClick={() => setCreating(true)}>{t('admin.createCompany')}</Button>
          </div>
        }
      />

      {error && <p className="rounded-md border border-danger/30 bg-danger/5 p-4 text-body-sm text-danger">{t(error)}</p>}

      <details className="group rounded-xl border border-sand-200 bg-white p-5 shadow-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
          <h2 className="text-body font-semibold text-sand-900">
            {t('admin.intentInbox')} <span className="text-caption font-normal text-sand-500">{t('admin.intentsPending', { count: intents?.length ?? 0 })}</span>
          </h2>
          <svg className="h-4 w-4 shrink-0 text-sand-400 transition-transform group-open:rotate-180" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
            <path d="M6 8l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        {intents === null ? (
          <p className="mt-3 text-body-sm text-sand-500">{t('admin.loadingIntents')}</p>
        ) : intents.length === 0 ? (
          <p className="mt-3 text-body-sm text-sand-500">{t('admin.noPendingIntents')}</p>
        ) : (
          <ul className="mt-3 flex flex-col divide-y divide-sand-100">
            {intents.map((intent) => (
              <li key={intent.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body-sm font-semibold text-sand-900">{intent.tenantName}</span>
                    <Badge variant="secondary">{intent.tenantSlug}</Badge>
                    <Badge>{intentLabel(intent, t)}</Badge>
                  </div>
                  {intent.note && <p className="mt-0.5 text-caption text-sand-600">{t('admin.intentNote', { note: intent.note })}</p>}
                  <p className="mt-0.5 text-caption text-sand-400">
                    {date(new Date(intent.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" onClick={() => { void approveIntent(intent.id) }} disabled={busyIntent === intent.id}>{t('admin.approveIntent')}</Button>
                  <Button size="sm" variant="outline" onClick={() => { void rejectIntent(intent.id) }} disabled={busyIntent === intent.id}>{t('admin.rejectIntent')}</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </details>

      {/* 支付记录 / Payments */}
      <div className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
        <h2 className="text-body font-semibold text-sand-900">{originalText('支付记录')}</h2>
        {payments === null ? (
          <p className="mt-3 text-body-sm text-sand-500">{originalText('正在读取…')}</p>
        ) : payments.length === 0 ? (
          <p className="mt-3 text-body-sm text-sand-500">{originalText('暂无支付记录')}</p>
        ) : (
          <ul className="mt-3 flex flex-col divide-y divide-sand-100">
            {payments.slice(0, 20).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body-sm font-medium text-sand-900">{p.tenantName}</span>
                    <Badge variant="secondary">
                      {p.kind === 'plan' ? originalText(`套餐 ${p.planKey ?? ''} · ${p.cycle ?? ''}`) : originalText(`加购 ${p.packId ?? ''} ×${p.quantity}`)}
                    </Badge>
                    <Badge variant={p.status === 'paid' ? 'default' : p.status === 'pending' ? 'secondary' : 'destructive'}>
                      {p.status === 'paid' ? originalText('已支付') : p.status === 'pending' ? originalText('待支付') : p.status}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-caption text-sand-500">
                    ¥{p.amountRmb} · {p.method === 'alipay' ? originalText('支付宝') : originalText('微信')}
                  </p>
                </div>
                {p.status === 'pending' && (
                  <Button size="sm" variant="outline" disabled={busyPayment === p.id} onClick={() => { void markPaymentPaid(p.id) }}>
                    {originalText('标记已支付')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {!tenants && !error && <p className="text-body-sm text-sand-500">{t('admin.loadingTenants')}</p>}

      {tenants && tenants.length > 0 && (
        <div className="sticky top-4 z-10 flex flex-col gap-3 rounded-xl border border-sand-200 bg-white/95 p-4 shadow-card backdrop-blur">
          {/* 主行：搜索 + 结果/概览 + 清除（主操作放最上） */}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={originalText('搜索公司名称或标识…')}
              className="w-full min-w-[200px] max-w-xs flex-1"
            />
            {anyFilterActive ? (
              <>
                <span className="text-caption font-medium text-sand-700">{originalText(`匹配 ${filtered?.length ?? 0} 家`)}</span>
                <Button size="sm" variant="ghost" onClick={clearFilters}>{originalText('清除筛选')}</Button>
              </>
            ) : (
              <span className="text-caption text-sand-500">
                {originalText(`共 ${summary.total} 家`)}
                <span className="mx-1.5 text-sand-300">·</span>{originalText(`付费 ${summary.paying}`)}
                <span className="mx-1.5 text-sand-300">·</span>{originalText(`试用/免费 ${summary.trial}`)}
              </span>
            )}
          </div>

          {/* 需关注：动作队列（最常用，单独一行；count=0 置灰不可点） */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 w-12 shrink-0 text-caption text-sand-400">{originalText('需关注')}</span>
            {ATTENTION_FLAGS.map((f) => (
              <Chip key={f} active={flags.has(f)} disabled={flagCounts[f] === 0 && !flags.has(f)} onClick={() => toggleFlag(f)}>
                {ATTENTION_LABELS[f]} {flagCounts[f]}
              </Chip>
            ))}
          </div>

          {/* 套餐 + 状态：并排一行，中间分隔 */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 w-12 shrink-0 text-caption text-sand-400">{originalText('套餐')}</span>
              <Chip active={planFilter === 'all'} onClick={() => setPlanFilter('all')}>{originalText('全部')}</Chip>
              {PLAN_KEYS.map((k) => (
                <Chip key={k} active={planFilter === k} onClick={() => setPlanFilter(k)}>
                  {pricingPlanName(k, t, PLANS[k].name)}
                </Chip>
              ))}
              <Chip active={planFilter === 'none'} onClick={() => setPlanFilter('none')}>{originalText('无套餐')}</Chip>
            </div>
            <div className="hidden h-4 w-px bg-sand-200 sm:block" />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-caption text-sand-400">{originalText('状态')}</span>
              <Chip active={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>{originalText('全部')}</Chip>
              <Chip active={statusFilter === 'ACTIVE'} onClick={() => setStatusFilter('ACTIVE')}>{t('admin.statusActive')}</Chip>
              <Chip active={statusFilter === 'SUSPENDED'} onClick={() => setStatusFilter('SUSPENDED')}>{t('admin.statusSuspended')}</Chip>
              <Chip active={statusFilter === 'CLOSED'} onClick={() => setStatusFilter('CLOSED')}>{t('admin.statusClosed')}</Chip>
            </div>
          </div>
        </div>
      )}
      {filtered && filtered.length === 0 && (
        <p className="text-body-sm text-sand-500">{originalText('没有匹配的租户。')}</p>
      )}

      {filtered?.map((tenant) => {
        const seatLimit = effectiveSeatLimit(tenant)
        return (
        <div key={tenant.tenantId} className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-body font-semibold text-sand-900">{tenant.name}</span>
                <Badge variant="secondary">{tenant.slug}</Badge>
                <Badge>{pricingPlanName(tenant.planKey ?? '', t, tenant.planName ?? t('admin.noPlan'))}</Badge>
                {tenant.status !== 'ACTIVE' && <Badge variant="destructive">{t(Object.hasOwn(TENANT_STATUS_KEYS, tenant.status) ? TENANT_STATUS_KEYS[tenant.status] : 'admin.statusUnknown')}</Badge>}
              </div>
              <p className="mt-0.5 text-caption text-sand-500">
                {t('admin.expires', { date: tenant.subscriptionEndsAt ? date(new Date(tenant.subscriptionEndsAt)) : t('admin.noExpiry') })}
                <span className="mx-1.5 text-sand-300">·</span>
                {originalText('成员')} {tenant.memberCount} / {originalText('席位')} {seatLimitLabel(seatLimit)}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setMembersFor(tenant)}>{originalText('用户/成员')}</Button>
              <Button variant="outline" size="sm" onClick={() => setPlanFor(tenant)}>{t('admin.changePlan')}</Button>
              <Button size="sm" onClick={() => setAdjustFor(tenant)}>{t('admin.adjustCredits')}</Button>
            </div>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {CREDIT_DISPLAY_ORDER.map((key) => {
              const bucket = tenant.buckets.find((b) => b.entitlementKey === key && b.periodKey === CURRENT_PERIOD)
              const used = bucket ? Number(bucket.used) : null
              const limit = bucket ? Number(bucket.limit) : null
              const remaining = used !== null && limit !== null ? Math.max(0, limit - used) : null
              return (
                <div key={key} className="flex items-center justify-between rounded-md bg-sand-50 px-3 py-2">
                  <span className="text-caption text-sand-700">{pricingCreditLabel(key, t, CREDITS[key].label)}</span>
                  <span className="font-mono text-caption text-sand-800">
                    {remaining === null ? '—' : t('admin.remaining', { count: remaining })}
                    {limit !== null && <span className="ml-1 text-sand-400">/ {limit}</span>}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
        )
      })}

      {adjustFor && (
        <AdjustDialog tenant={adjustFor} onClose={() => setAdjustFor(null)} onDone={() => { setAdjustFor(null); reload() }} />
      )}
      {planFor && (
        <ChangePlanDialog tenant={planFor} onClose={() => setPlanFor(null)} onDone={() => { setPlanFor(null); reload() }} />
      )}
      {membersFor && (
        <MembersDialog tenant={membersFor} onClose={() => setMembersFor(null)} onChanged={reload} />
      )}
      {creating && (
        <CreateTenantDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); reload() }} />
      )}
    </div>
  )
}

interface CreatedTenant {
  tenant: { tenantId: string; slug: string; name: string }
  plan: { planKey: string }
  adminInvite: { acceptUrl: string; expiresAt: string }
}

/** 新建客户公司：创建租户 + 套餐 + 管理员邀请，成功后展示可复制的管理员邀请链接。 */
function CreateTenantDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [tenantName, setTenantName] = useState('')
  const [tenantSlug, setTenantSlug] = useState('')
  const [planKey, setPlanKey] = useState<PlanKey>('pro')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminDisplayName, setAdminDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CreatedTenant | null>(null)

  const submit = async () => {
    if (!tenantName.trim()) { toast.error(t('admin.companyRequired')); return }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantSlug.trim())) { toast.error(t('admin.slugInvalid')); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) { toast.error(t('admin.emailInvalid')); return }
    if (!adminDisplayName.trim()) { toast.error(t('admin.adminNameRequired')); return }
    setBusy(true)
    try {
      const created = await api<CreatedTenant>('/admin/tenants', {
        method: 'POST',
        body: JSON.stringify({
          tenantName: tenantName.trim(),
          tenantSlug: tenantSlug.trim(),
          planKey,
          adminEmail: adminEmail.trim().toLowerCase(),
          adminDisplayName: adminDisplayName.trim(),
        }),
      })
      toast.success(tRef.current('admin.companyCreatedToast', { company: created.tenant.name }))
      setResult(created)
    } catch (err) {
      // api() throws Error(`${status}`)。409 → 标识已被占用。
      toast.error(tRef.current(err instanceof Error && err.message === '409' ? 'admin.slugTaken' : 'admin.creationFailed'))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.adminInvite.acceptUrl)
      toast.success(tRef.current('admin.inviteCopied'))
    } catch {
      toast.error(tRef.current('admin.copyFailed'))
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && (result ? onDone() : onClose())}>
      <DialogContent className="sm:max-w-[460px]">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('admin.companyCreatedTitle', { company: result.tenant.name })}</DialogTitle>
              <DialogDescription>{t('admin.inviteDescription')}</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input readOnly value={result.adminInvite.acceptUrl} onFocus={(e) => e.currentTarget.select()} className="font-mono text-caption" />
              <Button onClick={copy}>{t('admin.copyLink')}</Button>
            </div>
            <DialogFooter>
              <Button onClick={onDone}>{t('admin.done')}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('admin.createCompany')}</DialogTitle>
              <DialogDescription>{t('admin.createDescription')}</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3">
              <label className="text-caption text-sand-600">{t('admin.companyName')}</label>
              <Input value={tenantName} onChange={(e) => setTenantName(e.target.value)} placeholder={t('admin.companyPlaceholder')} />
              <label className="text-caption text-sand-600">{t('admin.slug')}</label>
              <Input value={tenantSlug} onChange={(e) => setTenantSlug(e.target.value.toLowerCase())} placeholder="ningbo-example" />
              <p className="-mt-1 text-caption text-sand-400">{t('admin.slugHint')}</p>
              <label className="text-caption text-sand-600">{t('admin.plan')}</label>
              <select
                className="h-9 rounded-md border border-sand-200 bg-white px-3 text-body-sm"
                value={planKey}
                onChange={(e) => setPlanKey(e.target.value as PlanKey)}
              >
                {PLAN_KEYS.map((k) => <option key={k} value={k}>{pricingPlanName(k, t, PLANS[k].name)}</option>)}
              </select>
              <label className="text-caption text-sand-600">{t('admin.adminEmail')}</label>
              <Input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@example.com" />
              <label className="text-caption text-sand-600">{t('admin.adminName')}</label>
              <Input value={adminDisplayName} onChange={(e) => setAdminDisplayName(e.target.value)} placeholder={t('admin.namePlaceholder')} />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>{t('admin.cancel')}</Button>
              <Button onClick={submit} disabled={busy}>{t('admin.create')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AdjustDialog({ tenant, onClose, onDone }: { tenant: TenantRow; onClose: () => void; onDone: () => void }) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [creditKey, setCreditKey] = useState<CreditKey>('lead.enrich')
  const [delta, setDelta] = useState('100')
  const [reason, setReason] = useState<string>(originalText('运营调整'))
  const [usesDefaultReason, setUsesDefaultReason] = useState(true)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const deltaNum = Number(delta)
    if (!Number.isInteger(deltaNum) || deltaNum === 0) { toast.error(t('admin.deltaInvalid')); return }
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/credits/adjust`, {
        method: 'POST',
        body: JSON.stringify({ entitlementKey: creditKey, periodKey: CURRENT_PERIOD, delta: deltaNum, reason }),
      })
      toast.success(tRef.current('admin.creditsAdjusted', { company: tenant.name, credit: pricingCreditLabel(creditKey, tRef.current, CREDITS[creditKey].label), delta: `${deltaNum > 0 ? '+' : ''}${deltaNum}` }))
      onDone()
    } catch {
      toast.error(tRef.current('admin.adjustmentFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t('admin.adjustTitle', { company: tenant.name })}</DialogTitle>
          <DialogDescription>{t('admin.adjustDescription', { period: CURRENT_PERIOD })}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="text-caption text-sand-600">{t('admin.creditType')}</label>
          <select
            className="h-9 rounded-md border border-sand-200 bg-white px-3 text-body-sm"
            value={creditKey}
            onChange={(e) => setCreditKey(e.target.value as CreditKey)}
          >
            {CREDIT_DISPLAY_ORDER.map((k) => <option key={k} value={k}>{pricingCreditLabel(k, t, CREDITS[k].label)}</option>)}
          </select>
          <label className="text-caption text-sand-600">{t('admin.delta')}</label>
          <Input type="number" value={delta} onChange={(e) => setDelta(e.target.value)} />
          <label className="text-caption text-sand-600">{t('admin.reason')}</label>
          <Input value={usesDefaultReason ? t('admin.defaultAdjustmentReason') : reason} onChange={(e) => { setReason(e.target.value); setUsesDefaultReason(false) }} maxLength={240} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{t('admin.cancel')}</Button>
          <Button onClick={submit} disabled={busy}>{t('admin.confirmAdjustment')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ChangePlanDialog({ tenant, onClose, onDone }: { tenant: TenantRow; onClose: () => void; onDone: () => void }) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [planKey, setPlanKey] = useState<PlanKey>((tenant.planKey as PlanKey) ?? 'pro')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/plan`, { method: 'POST', body: JSON.stringify({ planKey }) })
      toast.success(tRef.current('admin.planChanged', { company: tenant.name, plan: pricingPlanName(planKey, tRef.current, PLANS[planKey].name) }))
      onDone()
    } catch {
      toast.error(tRef.current('admin.planChangeFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t('admin.changePlanTitle', { company: tenant.name })}</DialogTitle>
          <DialogDescription>{t('admin.changePlanDescription')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {PLAN_KEYS.map((k) => (
            <button
              key={k}
              onClick={() => setPlanKey(k)}
              className={`flex items-center justify-between rounded-md border px-3 py-2 text-left text-body-sm ${
                planKey === k ? 'border-pine-500 bg-pine-50' : 'border-sand-200 bg-white'
              }`}
            >
              <span className="font-medium text-sand-900">{pricingPlanName(k, t, PLANS[k].name)}</span>
              <span className="text-caption text-sand-500">
                {PLANS[k].annualRmb === null ? t('pricing.custom') : PLANS[k].annualRmb === 0 ? t('admin.free') : t('pricing.annualPrice', { price: PLANS[k].annualRmb })}
              </span>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>{t('admin.cancel')}</Button>
          <Button onClick={submit} disabled={busy}>{t('admin.confirmPlanChange')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

interface SeatInfo {
  used: number
  limit: number | null
  planKey: string | null
  planDefault: number | null
  override: number | null
}
interface MembersData {
  members: MemberView[]
  seats: SeatInfo
  invites: InvitePending[]
}

/** 用户与席位：跨租户管理某组织的成员、权限、席位、邀请与加额度（内部运营，中文界面）。 */
function MembersDialog({ tenant, onClose, onChanged }: { tenant: TenantRow; onClose: () => void; onChanged: () => void }) {
  const [data, setData] = useState<MembersData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [link, setLink] = useState<{ label: string; url: string } | null>(null)
  const [seatInput, setSeatInput] = useState(tenant.seatLimitOverride == null ? '' : String(tenant.seatLimitOverride))

  const load = useCallback(() => {
    setError(null)
    api<MembersData>(`/admin/tenants/${tenant.tenantId}/members`)
      .then(setData)
      .catch(() => setError(originalText('无法读取成员列表')))
  }, [tenant.tenantId])
  useEffect(load, [load])

  const refresh = () => { load(); onChanged() }
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); toast.success(originalText('链接已复制')) }
    catch { toast.error(originalText('复制失败，请手动复制')) }
  }

  const saveSeats = async () => {
    const raw = seatInput.trim()
    const seatLimit = raw === '' ? null : Number(raw)
    if (seatLimit !== null && (!Number.isInteger(seatLimit) || seatLimit < 1)) {
      toast.error(originalText('席位需为 ≥1 的整数，或留空恢复套餐默认')); return
    }
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/seat-limit`, { method: 'POST', body: JSON.stringify({ seatLimit }) })
      toast.success(seatLimit === null ? originalText('已恢复套餐默认席位') : originalText(`席位上限已设为 ${seatLimit}`))
      refresh()
    } catch { toast.error(originalText('设置席位失败')) } finally { setBusy(false) }
  }

  const remove = async (m: MemberView) => {
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/members/${m.membershipId}`, { method: 'DELETE' })
      toast.success(originalText(`已移除 ${m.displayName}`)); refresh()
    } catch { toast.error(originalText('移除失败')) } finally { setBusy(false) }
  }

  const toggleSuspend = async (m: MemberView) => {
    const next = m.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED'
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/members/${m.membershipId}`, { method: 'PATCH', body: JSON.stringify({ status: next }) })
      toast.success(next === 'SUSPENDED' ? originalText(`已停用 ${m.displayName}`) : originalText(`已启用 ${m.displayName}`)); refresh()
    } catch { toast.error(originalText('操作失败')) } finally { setBusy(false) }
  }

  const resetPassword = async (m: MemberView) => {
    setBusy(true)
    try {
      const inv = await api<{ acceptUrl: string }>(`/admin/tenants/${tenant.tenantId}/members/${m.membershipId}/reset-password`, { method: 'POST' })
      setLink({ label: originalText(`${m.displayName} 的重置密码链接`), url: inv.acceptUrl })
      toast.success(originalText('已生成重置链接（该用户旧会话已失效）')); refresh()
    } catch { toast.error(originalText('生成重置链接失败')) } finally { setBusy(false) }
  }

  const revokeInvite = async (inv: InvitePending) => {
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/invites/${inv.id}`, { method: 'DELETE' })
      toast.success(originalText(`已撤销 ${inv.email} 的邀请`)); refresh()
    } catch { toast.error(originalText('撤销失败')) } finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>{originalText(`用户与席位 · ${tenant.name}`)}</DialogTitle>
          <DialogDescription>{originalText('管理该组织的成员、权限、席位、邀请与额度。')}</DialogDescription>
        </DialogHeader>

        {/* Scroll lives on this inner div (not DialogContent, the scroll-lock boundary) so the
            mouse wheel works; header + footer stay fixed. */}
        <div className="-mr-3 flex max-h-[65vh] flex-col gap-4 overflow-y-auto pr-3">
        {error && <p className="text-body-sm text-danger">{error}</p>}

        <div className="flex flex-wrap items-center gap-2 rounded-md bg-sand-50 px-3 py-2">
          <span className="text-caption text-sand-600">{originalText('席位使用：')}</span>
          <span className="font-mono text-body-sm text-sand-900">
            {data ? `${data.seats.used} / ${seatLimitLabel(data.seats.limit)}` : '…'}
          </span>
          <span className="ml-auto flex items-center gap-2">
            <Input value={seatInput} onChange={(e) => setSeatInput(e.target.value)} placeholder={originalText('上限')} className="h-8 w-20" />
            <Button size="sm" variant="outline" onClick={() => { void saveSeats() }} disabled={busy}>{originalText('设置席位')}</Button>
          </span>
        </div>

        {link && (
          <div className="rounded-md border border-pine-200 bg-pine-50 p-3">
            <p className="mb-1 text-caption text-sand-700">{link.label}{originalText('（仅显示一次）')}</p>
            <div className="flex items-center gap-2">
              <Input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} className="font-mono text-caption" />
              <Button size="sm" onClick={() => { void copy(link.url) }}>{originalText('复制')}</Button>
            </div>
          </div>
        )}

        {!data ? (
          <p className="text-body-sm text-sand-500">{originalText('正在读取成员…')}</p>
        ) : (
          <div className="flex flex-col divide-y divide-sand-100">
            {data.members.length === 0 && <p className="py-2 text-body-sm text-sand-500">{originalText('暂无成员。')}</p>}
            {data.members.map((m) => (
              <div key={m.membershipId} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-body-sm font-medium text-sand-900">{m.displayName}</span>
                      {m.isAdmin ? <Badge>{originalText('管理员')}</Badge> : <Badge variant="secondary">{originalText('成员')}</Badge>}
                      {m.status === 'SUSPENDED' && <Badge variant="destructive">{originalText('已停用')}</Badge>}
                    </div>
                    <p className="text-caption text-sand-500">{m.email}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setEditing(editing === m.membershipId ? null : m.membershipId)}>{originalText('编辑')}</Button>
                    <Button size="sm" variant="outline" onClick={() => { void resetPassword(m) }} disabled={busy}>{originalText('重置密码')}</Button>
                    <Button size="sm" variant="outline" onClick={() => { void toggleSuspend(m) }} disabled={busy}>{m.status === 'SUSPENDED' ? originalText('启用') : originalText('停用')}</Button>
                    <Button size="sm" variant="outline" onClick={() => { void remove(m) }} disabled={busy}>{originalText('移除')}</Button>
                  </div>
                </div>
                {editing === m.membershipId && (
                  <EditMemberForm
                    tenantId={tenant.tenantId}
                    member={m}
                    onSaved={() => { setEditing(null); refresh() }}
                    onCancel={() => setEditing(null)}
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {data && data.invites.length > 0 && (
          <div>
            <h3 className="mb-1 text-caption font-semibold text-sand-700">{originalText('待接受邀请')}（{data.invites.length}）</h3>
            <div className="flex flex-col divide-y divide-sand-100">
              {data.invites.map((inv) => (
                <div key={inv.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <span className="text-body-sm text-sand-900">{inv.displayName}</span>
                    <span className="ml-2 text-caption text-sand-500">{inv.email}</span>
                    {inv.isAdmin && <Badge className="ml-2">{originalText('管理员')}</Badge>}
                  </div>
                  <Button size="sm" variant="outline" onClick={() => { void revokeInvite(inv) }} disabled={busy}>{originalText('撤销')}</Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {showAdd ? (
          <AddMemberForm
            tenantId={tenant.tenantId}
            onCancel={() => setShowAdd(false)}
            onCreated={() => { setShowAdd(false); refresh() }}
            onInvite={(url) => { setShowAdd(false); setLink({ label: originalText('新成员邀请链接'), url }); refresh() }}
          />
        ) : (
          <Button variant="outline" size="sm" onClick={() => setShowAdd(true)}>{originalText('添加成员')}</Button>
        )}

        <QuickCredits tenantId={tenant.tenantId} tenantName={tenant.name} onDone={onChanged} />
        </div>

        <DialogFooter>
          <Button onClick={onClose}>{originalText('关闭')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FunctionCheckboxes({ functions, onToggle }: { functions: WorkspaceFunctionId[]; onToggle: (id: WorkspaceFunctionId) => void }) {
  return (
    <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {WORKSPACE_FUNCTION_IDS.map((id) => (
        <label key={id} className="flex items-center gap-1.5 text-caption text-sand-700">
          <input type="checkbox" checked={functions.includes(id)} onChange={() => onToggle(id)} />
          {FUNCTION_LABELS[id]}
        </label>
      ))}
    </div>
  )
}

function EditMemberForm({ tenantId, member, onSaved, onCancel }: { tenantId: string; member: MemberView; onSaved: () => void; onCancel: () => void }) {
  const [isAdmin, setIsAdmin] = useState(member.isAdmin)
  const [functions, setFunctions] = useState<WorkspaceFunctionId[]>(member.functions)
  const [busy, setBusy] = useState(false)
  const toggle = (id: WorkspaceFunctionId) =>
    setFunctions((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))

  const save = async () => {
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenantId}/members/${member.membershipId}`, { method: 'PATCH', body: JSON.stringify({ isAdmin, functions }) })
      toast.success(originalText(`已更新 ${member.displayName} 的权限`)); onSaved()
    } catch { toast.error(originalText('保存失败')) } finally { setBusy(false) }
  }

  return (
    <div className="mt-2 rounded-md border border-sand-200 bg-sand-50 p-3">
      <label className="flex items-center gap-2 text-body-sm text-sand-800">
        <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
        {originalText('管理员（拥有全部功能）')}
      </label>
      {!isAdmin && <FunctionCheckboxes functions={functions} onToggle={toggle} />}
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={() => { void save() }} disabled={busy}>{originalText('保存')}</Button>
        <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>{originalText('取消')}</Button>
      </div>
    </div>
  )
}

function AddMemberForm({
  tenantId, onCancel, onCreated, onInvite,
}: { tenantId: string; onCancel: () => void; onCreated: () => void; onInvite: (url: string) => void }) {
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)
  const [functions, setFunctions] = useState<WorkspaceFunctionId[]>([])
  const [busy, setBusy] = useState(false)
  const toggle = (id: WorkspaceFunctionId) =>
    setFunctions((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))

  const validBase = (): boolean => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { toast.error(originalText('请填写有效邮箱')); return false }
    if (!displayName.trim()) { toast.error(originalText('请填写姓名')); return false }
    return true
  }
  const seatError = (e: unknown): string =>
    e instanceof Error && e.message === '403' ? originalText('席位已满，请先增加席位')
      : e instanceof Error && e.message === '409' ? originalText('该邮箱已在其他租户使用')
        : originalText('操作失败')

  const createAccount = async () => {
    if (!validBase()) return
    if (password.length < 12) { toast.error(originalText('密码至少 12 位')); return }
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenantId}/members`, {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), displayName: displayName.trim(), password, isAdmin, functions }),
      })
      toast.success(originalText('已创建成员账号')); onCreated()
    } catch (e) { toast.error(seatError(e)) } finally { setBusy(false) }
  }

  const invite = async () => {
    if (!validBase()) return
    setBusy(true)
    try {
      const inv = await api<{ acceptUrl: string }>(`/admin/tenants/${tenantId}/invites`, {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), displayName: displayName.trim(), isAdmin, functions }),
      })
      onInvite(inv.acceptUrl)
    } catch (e) { toast.error(seatError(e)) } finally { setBusy(false) }
  }

  return (
    <div className="rounded-md border border-sand-200 bg-sand-50 p-3">
      <h3 className="mb-2 text-caption font-semibold text-sand-700">{originalText('添加成员')}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder={originalText('邮箱')} type="email" />
        <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={originalText('姓名')} />
      </div>
      <Input
        className="mt-2"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder={originalText('初始密码（至少 12 位）— 或改用邀请链接')}
      />
      <label className="mt-2 flex items-center gap-2 text-body-sm text-sand-800">
        <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
        {originalText('管理员（拥有全部功能）')}
      </label>
      {!isAdmin && <FunctionCheckboxes functions={functions} onToggle={toggle} />}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => { void createAccount() }} disabled={busy}>{originalText('创建账号')}</Button>
        <Button size="sm" variant="outline" onClick={() => { void invite() }} disabled={busy}>{originalText('改为发邀请链接')}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>{originalText('取消')}</Button>
      </div>
    </div>
  )
}

function QuickCredits({ tenantId, tenantName, onDone }: { tenantId: string; tenantName: string; onDone: () => void }) {
  const [creditKey, setCreditKey] = useState<CreditKey>('lead.enrich')
  const [amount, setAmount] = useState('100')
  const [busy, setBusy] = useState(false)

  const add = async () => {
    const n = Number(amount)
    if (!Number.isInteger(n) || n <= 0) { toast.error(originalText('数量需为正整数')); return }
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenantId}/credits/adjust`, {
        method: 'POST',
        body: JSON.stringify({ entitlementKey: creditKey, periodKey: 'wallet', delta: n, reason: originalText('运营后台加额度') }),
      })
      toast.success(originalText(`已为 ${tenantName} 增加 ${n} ${CREDITS[creditKey].label}（加购钱包·不过期）`)); onDone()
    } catch { toast.error(originalText('加额度失败')) } finally { setBusy(false) }
  }

  return (
    <div className="rounded-md border border-sand-200 p-3">
      <h3 className="mb-2 text-caption font-semibold text-sand-700">{originalText('快速加额度（加购钱包·不过期）')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-8 rounded-md border border-sand-200 bg-white px-2 text-body-sm"
          value={creditKey}
          onChange={(e) => setCreditKey(e.target.value as CreditKey)}
        >
          {CREDIT_DISPLAY_ORDER.map((k) => <option key={k} value={k}>{CREDITS[k].label}</option>)}
        </select>
        <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-8 w-24" />
        <Button size="sm" onClick={() => { void add() }} disabled={busy}>{originalText('发放')}</Button>
      </div>
    </div>
  )
}
