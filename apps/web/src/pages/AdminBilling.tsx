import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  CREDIT_DISPLAY_ORDER,
  CREDITS,
  PACKS,
  PLAN_KEYS,
  PLANS,
  creditLabel,
  type CreditKey,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import type { BillingIntentView } from '@aivoya/contracts/billing/intents'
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

/** 把一条意向翻译成中文可读的请求说明。 */
function intentLabel(intent: BillingIntentView): string {
  if (intent.kind === 'topup') {
    const pack = PACKS.find((p) => p.id === intent.packId)
    const name = pack?.label ?? intent.packId ?? '未知加购包'
    return `${name} × ${intent.quantity}`
  }
  const planName = intent.targetPlanKey && intent.targetPlanKey in PLANS
    ? PLANS[intent.targetPlanKey as PlanKey].name
    : intent.targetPlanKey ?? '未知套餐'
  return `升级到 ${planName}`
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
  const [tenants, setTenants] = useState<TenantRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adjustFor, setAdjustFor] = useState<TenantRow | null>(null)
  const [planFor, setPlanFor] = useState<TenantRow | null>(null)
  const [creating, setCreating] = useState(false)
  const [intents, setIntents] = useState<BillingIntentView[] | null>(null)
  const [busyIntent, setBusyIntent] = useState<string | null>(null)

  const reload = useCallback(() => {
    setError(null)
    api<{ tenants: TenantRow[] }>('/admin/tenants')
      .then((data) => setTenants(data.tenants))
      .catch(() => setError('无法读取租户列表（需要 system.admin 权限，且 admin API 正在运行）'))
  }, [])

  const reloadIntents = useCallback(() => {
    api<{ intents: BillingIntentView[] }>('/admin/billing-intents')
      .then((data) => setIntents(data.intents))
      .catch(() => setIntents([]))
  }, [])

  useEffect(reload, [reload])
  useEffect(reloadIntents, [reloadIntents])

  const approveIntent = async (id: string) => {
    setBusyIntent(id)
    try {
      await api(`/admin/billing-intents/${id}/approve`, { method: 'POST' })
      toast.success('已批准并开通')
      reloadIntents()
      reload()
    } catch {
      toast.error('批准失败')
    } finally {
      setBusyIntent(null)
    }
  }

  const rejectIntent = async (id: string) => {
    setBusyIntent(id)
    try {
      await api(`/admin/billing-intents/${id}/reject`, { method: 'POST' })
      toast('已拒绝')
      reloadIntents()
    } catch {
      toast.error('拒绝失败')
    } finally {
      setBusyIntent(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="运营控制台"
        description="跨租户管理套餐与额度 · 仅限内部"
        actions={<Button size="sm" onClick={() => setCreating(true)}>新建客户公司</Button>}
      />

      {error && <p className="rounded-md border border-danger/30 bg-danger/5 p-4 text-body-sm text-danger">{error}</p>}

      <div className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
        <h2 className="text-body font-semibold text-sand-900">
          意向收件箱 <span className="text-caption font-normal text-sand-500">（待处理 {intents?.length ?? 0}）</span>
        </h2>
        {intents === null ? (
          <p className="mt-3 text-body-sm text-sand-500">正在读取意向…</p>
        ) : intents.length === 0 ? (
          <p className="mt-3 text-body-sm text-sand-500">暂无待处理意向</p>
        ) : (
          <ul className="mt-3 flex flex-col divide-y divide-sand-100">
            {intents.map((intent) => (
              <li key={intent.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body-sm font-semibold text-sand-900">{intent.tenantName}</span>
                    <Badge variant="secondary">{intent.tenantSlug}</Badge>
                    <Badge>{intentLabel(intent)}</Badge>
                  </div>
                  {intent.note && <p className="mt-0.5 text-caption text-sand-600">备注：{intent.note}</p>}
                  <p className="mt-0.5 text-caption text-sand-400">
                    {new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(intent.createdAt))}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" onClick={() => { void approveIntent(intent.id) }} disabled={busyIntent === intent.id}>批准</Button>
                  <Button size="sm" variant="outline" onClick={() => { void rejectIntent(intent.id) }} disabled={busyIntent === intent.id}>拒绝</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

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
  const [tenantName, setTenantName] = useState('')
  const [tenantSlug, setTenantSlug] = useState('')
  const [planKey, setPlanKey] = useState<PlanKey>('pro')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminDisplayName, setAdminDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CreatedTenant | null>(null)

  const submit = async () => {
    if (!tenantName.trim()) { toast.error('请填写公司名称'); return }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantSlug.trim())) { toast.error('标识只能包含小写字母、数字与连字符'); return }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) { toast.error('请填写有效的管理员邮箱'); return }
    if (!adminDisplayName.trim()) { toast.error('请填写管理员姓名'); return }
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
      toast.success(`已创建客户公司「${created.tenant.name}」`)
      setResult(created)
    } catch (err) {
      // api() throws Error(`${status}`)。409 → 标识已被占用。
      toast.error(err instanceof Error && err.message === '409' ? '标识已被占用' : '创建失败')
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.adminInvite.acceptUrl)
      toast.success('管理员邀请链接已复制')
    } catch {
      toast.error('复制失败，请手动选择链接复制')
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && (result ? onDone() : onClose())}>
      <DialogContent className="sm:max-w-[460px]">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle>客户公司已创建 · {result.tenant.name}</DialogTitle>
              <DialogDescription>把此链接发给该公司管理员，他们打开后自行设置密码即可登录。链接只显示这一次。</DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input readOnly value={result.adminInvite.acceptUrl} onFocus={(e) => e.currentTarget.select()} className="font-mono text-caption" />
              <Button onClick={copy}>复制链接</Button>
            </div>
            <DialogFooter>
              <Button onClick={onDone}>完成</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>新建客户公司</DialogTitle>
              <DialogDescription>创建租户、分配套餐并生成管理员邀请链接。</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3">
              <label className="text-caption text-sand-600">公司名称</label>
              <Input value={tenantName} onChange={(e) => setTenantName(e.target.value)} placeholder="宁波示例贸易有限公司" />
              <label className="text-caption text-sand-600">标识 slug</label>
              <Input value={tenantSlug} onChange={(e) => setTenantSlug(e.target.value.toLowerCase())} placeholder="ningbo-example" />
              <p className="-mt-1 text-caption text-sand-400">仅小写字母、数字与连字符，例如 ningbo-example</p>
              <label className="text-caption text-sand-600">套餐</label>
              <select
                className="h-9 rounded-md border border-sand-200 bg-white px-3 text-body-sm"
                value={planKey}
                onChange={(e) => setPlanKey(e.target.value as PlanKey)}
              >
                {PLAN_KEYS.map((k) => <option key={k} value={k}>{PLANS[k].name}</option>)}
              </select>
              <label className="text-caption text-sand-600">管理员邮箱</label>
              <Input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@example.com" />
              <label className="text-caption text-sand-600">管理员姓名</label>
              <Input value={adminDisplayName} onChange={(e) => setAdminDisplayName(e.target.value)} placeholder="张三" />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>取消</Button>
              <Button onClick={submit} disabled={busy}>创建</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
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
