import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  CREDIT_DISPLAY_ORDER,
  CREDITS,
  PLAN_KEYS,
  PLANS,
  creditLabel,
  type CreditKey,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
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
  const [tenants, setTenants] = useState<TenantRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adjustFor, setAdjustFor] = useState<TenantRow | null>(null)
  const [planFor, setPlanFor] = useState<TenantRow | null>(null)

  const reload = useCallback(() => {
    setError(null)
    api<{ tenants: TenantRow[] }>('/admin/tenants')
      .then((data) => setTenants(data.tenants))
      .catch(() => setError('无法读取租户列表（需要 system.admin 权限，且 admin API 正在运行）'))
  }, [])

  useEffect(reload, [reload])

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="运营控制台" subtitle="跨租户管理套餐与额度 · 仅限内部" />

      {error && <p className="rounded-md border border-danger/30 bg-danger/5 p-4 text-body-sm text-danger">{error}</p>}
      {!tenants && !error && <p className="text-body-sm text-sand-500">正在读取租户…</p>}

      {tenants?.map((t) => (
        <div key={t.tenantId} className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-body font-semibold text-sand-900">{t.name}</span>
                <Badge variant="secondary">{t.slug}</Badge>
                <Badge>{t.planName ?? '无套餐'}</Badge>
                {t.status !== 'ACTIVE' && <Badge variant="destructive">{t.status}</Badge>}
              </div>
              <p className="mt-0.5 text-caption text-sand-500">
                到期：{t.subscriptionEndsAt ? new Intl.DateTimeFormat('zh-CN').format(new Date(t.subscriptionEndsAt)) : '长期有效'}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setPlanFor(t)}>改套餐</Button>
              <Button size="sm" onClick={() => setAdjustFor(t)}>调额度</Button>
            </div>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {CREDIT_DISPLAY_ORDER.map((key) => {
              const bucket = t.buckets.find((b) => b.entitlementKey === key && b.periodKey === CURRENT_PERIOD)
              const used = bucket ? Number(bucket.used) : null
              const limit = bucket ? Number(bucket.limit) : null
              const remaining = used !== null && limit !== null ? Math.max(0, limit - used) : null
              return (
                <div key={key} className="flex items-center justify-between rounded-md bg-sand-50 px-3 py-2">
                  <span className="text-caption text-sand-700">{creditLabel(key)}</span>
                  <span className="font-mono text-caption text-sand-800">
                    {remaining === null ? '—' : `还剩 ${remaining}`}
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
    </div>
  )
}

function AdjustDialog({ tenant, onClose, onDone }: { tenant: TenantRow; onClose: () => void; onDone: () => void }) {
  const [creditKey, setCreditKey] = useState<CreditKey>('lead.enrich')
  const [delta, setDelta] = useState('100')
  const [reason, setReason] = useState('运营调整')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const deltaNum = Number(delta)
    if (!Number.isInteger(deltaNum) || deltaNum === 0) { toast.error('增减数量必须是非零整数'); return }
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/credits/adjust`, {
        method: 'POST',
        body: JSON.stringify({ entitlementKey: creditKey, periodKey: CURRENT_PERIOD, delta: deltaNum, reason }),
      })
      toast.success(`已为 ${tenant.name} 调整「${creditLabel(creditKey)}」${deltaNum > 0 ? '+' : ''}${deltaNum}`)
      onDone()
    } catch {
      toast.error('调整失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>调额度 · {tenant.name}</DialogTitle>
          <DialogDescription>为该租户增减本月额度（{CURRENT_PERIOD}），正数发放、负数扣减。</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="text-caption text-sand-600">额度类型</label>
          <select
            className="h-9 rounded-md border border-sand-200 bg-white px-3 text-body-sm"
            value={creditKey}
            onChange={(e) => setCreditKey(e.target.value as CreditKey)}
          >
            {CREDIT_DISPLAY_ORDER.map((k) => <option key={k} value={k}>{CREDITS[k].label}</option>)}
          </select>
          <label className="text-caption text-sand-600">增减数量（±）</label>
          <Input type="number" value={delta} onChange={(e) => setDelta(e.target.value)} />
          <label className="text-caption text-sand-600">原因</label>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={240} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button onClick={submit} disabled={busy}>确认调整</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ChangePlanDialog({ tenant, onClose, onDone }: { tenant: TenantRow; onClose: () => void; onDone: () => void }) {
  const [planKey, setPlanKey] = useState<PlanKey>((tenant.planKey as PlanKey) ?? 'pro')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    try {
      await api(`/admin/tenants/${tenant.tenantId}/plan`, { method: 'POST', body: JSON.stringify({ planKey }) })
      toast.success(`已将 ${tenant.name} 切换到「${PLANS[planKey].name}」`)
      onDone()
    } catch {
      toast.error('变更套餐失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>改套餐 · {tenant.name}</DialogTitle>
          <DialogDescription>切换套餐会按新套餐额度重建本月额度桶（保留已用量）。</DialogDescription>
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
              <span className="font-medium text-sand-900">{PLANS[k].name}</span>
              <span className="text-caption text-sand-500">
                {PLANS[k].annualRmb === null ? '定制' : PLANS[k].annualRmb === 0 ? '免费' : `¥${PLANS[k].annualRmb}/年`}
              </span>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>取消</Button>
          <Button onClick={submit} disabled={busy}>确认变更</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
