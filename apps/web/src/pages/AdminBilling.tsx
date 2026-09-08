import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  CREDIT_DISPLAY_ORDER,
  CREDITS,
  PLAN_KEYS,
  PLANS,
  type CreditKey,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import { pricingCreditLabel, pricingPlanName } from '@/lib/pricing/presentation'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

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
  buckets: Bucket[]
}

const CURRENT_PERIOD = new Date().toISOString().slice(0, 7)
const TENANT_STATUS_KEYS: Readonly<Record<string, string>> = {
  ACTIVE: 'admin.statusActive',
  SUSPENDED: 'admin.statusSuspended',
  CLOSED: 'admin.statusClosed',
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
  const [tenants, setTenants] = useState<TenantRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adjustFor, setAdjustFor] = useState<TenantRow | null>(null)
  const [planFor, setPlanFor] = useState<TenantRow | null>(null)
  const [creating, setCreating] = useState(false)

  const reload = useCallback(() => {
    setError(null)
    api<{ tenants: TenantRow[] }>('/admin/tenants')
      .then((data) => setTenants(data.tenants))
      .catch(() => setError('admin.loadError'))
  }, [])

  useEffect(reload, [reload])

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t('admin.consoleTitle')}
        description={t('admin.consoleDescription')}
        actions={<Button size="sm" onClick={() => setCreating(true)}>{t('admin.createCompany')}</Button>}
      />

      {error && <p className="rounded-md border border-danger/30 bg-danger/5 p-4 text-body-sm text-danger">{t(error)}</p>}
      {!tenants && !error && <p className="text-body-sm text-sand-500">{t('admin.loadingTenants')}</p>}

      {tenants?.map((tenant) => (
        <div key={tenant.tenantId} className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-body font-semibold text-sand-900">{tenant.name}</span>
                <Badge variant="secondary">{tenant.slug}</Badge>
                <Badge>{tenant.planName ?? t('admin.noPlan')}</Badge>
                {tenant.status !== 'ACTIVE' && <Badge variant="destructive">{t(Object.hasOwn(TENANT_STATUS_KEYS, tenant.status) ? TENANT_STATUS_KEYS[tenant.status] : 'admin.statusUnknown')}</Badge>}
              </div>
              <p className="mt-0.5 text-caption text-sand-500">
                {t('admin.expires', { date: tenant.subscriptionEndsAt ? date(new Date(tenant.subscriptionEndsAt)) : t('admin.noExpiry') })}
              </p>
            </div>
            <div className="flex gap-2">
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
      ))}

      {adjustFor && (
        <AdjustDialog tenant={adjustFor} onClose={() => setAdjustFor(null)} onDone={() => { setAdjustFor(null); reload() }} />
      )}
      {planFor && (
        <ChangePlanDialog tenant={planFor} onClose={() => setPlanFor(null)} onDone={() => { setPlanFor(null); reload() }} />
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
