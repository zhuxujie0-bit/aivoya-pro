import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { PACKS, PLANS, type PlanKey } from '@aivoya/contracts/pricing/catalog'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'
import '@/i18n/catalogs/internal/register'

/** One purchase order row (mirrors the API's PaymentOrderRow). */
interface OrderRow {
  id: string
  tenantName: string
  tenantSlug: string
  kind: string
  planKey: string | null
  cycle: string | null
  packId: string | null
  quantity: number
  method: string
  amountRmb: number
  status: string
  createdAt: string
  paidAt: string | null
}

const RANGES = [
  { days: 7, label: originalText('近 7 天') },
  { days: 30, label: originalText('近 30 天') },
  { days: 90, label: originalText('近 90 天') },
  { days: 365, label: originalText('近一年') },
] as const

type StatusTab = 'all' | 'paid' | 'pending'

async function api<T>(path: string): Promise<T> {
  const res = await fetch(`/api/v1${path}`, { credentials: 'include', headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${res.status}`)
  return res.json() as Promise<T>
}

const yuan = (n: number): string => `¥${n.toLocaleString('zh-CN')}`

/** Human product label: "专业版 · 年付" or a pack name. */
function productLabel(o: OrderRow): string {
  if (o.kind === 'topup') {
    const pack = PACKS.find((p) => p.id === o.packId)
    return pack ? pack.label : (o.packId ?? originalText('充值包'))
  }
  const plan = o.planKey && o.planKey in PLANS ? PLANS[o.planKey as PlanKey].name : (o.planKey ?? originalText('套餐'))
  const cycle = o.cycle === 'yearly' ? originalText('年付') : o.cycle === 'monthly' ? originalText('月付') : ''
  return cycle ? `${plan} · ${cycle}` : plan
}

const methodLabel = (m: string): string =>
  m === 'alipay' ? originalText('支付宝') : m === 'wechat' ? originalText('微信') : m

function StatusBadge({ status }: { status: string }) {
  const label = status === 'paid' ? originalText('已支付')
    : status === 'pending' ? originalText('待支付')
    : status === 'failed' ? originalText('失败')
    : status === 'expired' ? originalText('已过期') : status
  const variant = status === 'paid' ? 'default' : status === 'pending' ? 'secondary' : 'destructive'
  return <Badge variant={variant}>{label}</Badge>
}

function Kpi({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-sand-200 bg-white p-4 shadow-card">
      <p className="text-caption text-sand-500">{label}</p>
      <p className={`mt-1 text-title font-semibold ${accent ? 'text-pine-600' : 'text-sand-900'}`}>{value}</p>
    </div>
  )
}

/** 营收看板 — 跨租户付款订单拆解（system.admin 专属，内部专用）。 */
export default function AdminRevenue() {
  const { date } = useLanguage()
  const [rangeDays, setRangeDays] = useState(30)
  const [tab, setTab] = useState<StatusTab>('all')
  // 按 rangeDays 存结果：切换时间范围时，旧范围留下的 orders/error 不会在新范围下
  // 被渲染出来（用派生值替代「effect 里同步 setOrders(null)/setError(null)」）
  const [result, setResult] = useState<{ rangeDays: number; orders: OrderRow[] | null; error: string | null } | null>(null)
  const orders = result?.rangeDays === rangeDays ? result.orders : null
  const error = result?.rangeDays === rangeDays ? result.error : null

  useEffect(() => {
    let cancelled = false
    const to = new Date()
    const from = new Date(to.getTime() - rangeDays * 24 * 60 * 60 * 1000)
    api<{ orders: OrderRow[] }>(`/admin/revenue-summary?from=${from.toISOString()}&to=${to.toISOString()}`)
      .then((d) => { if (!cancelled) setResult({ rangeDays, orders: d.orders, error: null }) })
      .catch(() => { if (!cancelled) setResult({ rangeDays, orders: null, error: originalText('无法读取营收数据（需要 system.admin 权限，且后台 API 正在运行）') }) })
    return () => { cancelled = true }
  }, [rangeDays])

  const stats = useMemo(() => {
    const list = orders ?? []
    const paid = list.filter((o) => o.status === 'paid')
    const pending = list.filter((o) => o.status === 'pending')
    const paidRevenue = paid.reduce((s, o) => s + o.amountRmb, 0)
    const pendingRevenue = pending.reduce((s, o) => s + o.amountRmb, 0)
    const decided = paid.length + pending.length
    const conversion = decided > 0 ? Math.round((paid.length / decided) * 100) : 0

    const productMap = new Map<string, { label: string; count: number; revenue: number }>()
    for (const o of paid) {
      const label = productLabel(o)
      const cur = productMap.get(label) ?? { label, count: 0, revenue: 0 }
      cur.count += 1
      cur.revenue += o.amountRmb
      productMap.set(label, cur)
    }
    const byProduct = [...productMap.values()].sort((a, b) => b.revenue - a.revenue)

    const methodMap = new Map<string, { method: string; count: number; revenue: number }>()
    for (const o of paid) {
      const cur = methodMap.get(o.method) ?? { method: o.method, count: 0, revenue: 0 }
      cur.count += 1
      cur.revenue += o.amountRmb
      methodMap.set(o.method, cur)
    }
    const byMethod = [...methodMap.values()].sort((a, b) => b.revenue - a.revenue)

    return { paidRevenue, pendingRevenue, paidCount: paid.length, pendingCount: pending.length, conversion, byProduct, byMethod }
  }, [orders])

  const filtered = useMemo(() => {
    const list = orders ?? []
    return tab === 'all' ? list : list.filter((o) => o.status === tab)
  }, [orders, tab])

  const tabs: ReadonlyArray<{ key: StatusTab; label: string; count: number }> = [
    { key: 'all', label: originalText('全部'), count: orders?.length ?? 0 },
    { key: 'paid', label: originalText('已支付'), count: stats.paidCount },
    { key: 'pending', label: originalText('待支付'), count: stats.pendingCount },
  ]

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={originalText('营收看板')}
        description={originalText('付款订单 · 按产品与支付渠道拆解 · 内部专用')}
        actions={
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" asChild>
              <Link to="/billing">{originalText('← 运营台')}</Link>
            </Button>
            {RANGES.map((r) => (
              <Button key={r.days} size="sm" variant={rangeDays === r.days ? 'default' : 'outline'} onClick={() => setRangeDays(r.days)}>
                {r.label}
              </Button>
            ))}
          </div>
        }
      />

      {error && <p className="rounded-md border border-danger/30 bg-danger/5 p-4 text-body-sm text-danger">{error}</p>}

      {orders === null && !error ? (
        <p className="text-body-sm text-sand-500">{originalText('正在读取…')}</p>
      ) : (
        <>
          {/* 1. KPI row */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Kpi label={originalText('已收款 (¥)')} value={yuan(stats.paidRevenue)} accent />
            <Kpi label={originalText('待收款 (¥)')} value={yuan(stats.pendingRevenue)} />
            <Kpi label={originalText('已付订单')} value={String(stats.paidCount)} />
            <Kpi label={originalText('待付订单')} value={String(stats.pendingCount)} />
            <Kpi label={originalText('付款转化率')} value={`${stats.conversion}%`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* 2. By product */}
            <div className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
              <h2 className="text-body font-semibold text-sand-900">{originalText('按产品')}</h2>
              {stats.byProduct.length === 0 ? (
                <p className="mt-3 text-body-sm text-sand-500">{originalText('暂无已支付订单')}</p>
              ) : (
                <table className="mt-3 w-full text-left text-body-sm">
                  <thead>
                    <tr className="text-caption text-sand-500">
                      <th className="pb-2 font-normal">{originalText('产品')}</th>
                      <th className="pb-2 text-right font-normal">{originalText('数量')}</th>
                      <th className="pb-2 text-right font-normal">{originalText('营收')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sand-100">
                    {stats.byProduct.map((p) => (
                      <tr key={p.label}>
                        <td className="py-2 text-sand-800">{p.label}</td>
                        <td className="py-2 text-right tabular-nums text-sand-700">{p.count}</td>
                        <td className="py-2 text-right tabular-nums font-medium text-sand-900">{yuan(p.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* 3. By method */}
            <div className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
              <h2 className="text-body font-semibold text-sand-900">{originalText('按支付方式')}</h2>
              {stats.byMethod.length === 0 ? (
                <p className="mt-3 text-body-sm text-sand-500">{originalText('暂无已支付订单')}</p>
              ) : (
                <table className="mt-3 w-full text-left text-body-sm">
                  <thead>
                    <tr className="text-caption text-sand-500">
                      <th className="pb-2 font-normal">{originalText('支付方式')}</th>
                      <th className="pb-2 text-right font-normal">{originalText('笔数')}</th>
                      <th className="pb-2 text-right font-normal">{originalText('营收')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sand-100">
                    {stats.byMethod.map((m) => (
                      <tr key={m.method}>
                        <td className="py-2 text-sand-800">{methodLabel(m.method)}</td>
                        <td className="py-2 text-right tabular-nums text-sand-700">{m.count}</td>
                        <td className="py-2 text-right tabular-nums font-medium text-sand-900">{yuan(m.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* 4. Orders list with status tabs */}
          <div className="rounded-xl border border-sand-200 bg-white p-5 shadow-card">
            <div className="flex flex-wrap gap-1.5">
              {tabs.map((tb) => (
                <Button key={tb.key} size="sm" variant={tab === tb.key ? 'default' : 'outline'} onClick={() => setTab(tb.key)}>
                  {tb.label} ({tb.count})
                </Button>
              ))}
            </div>
            {filtered.length === 0 ? (
              <p className="mt-4 text-body-sm text-sand-500">{originalText('暂无订单')}</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-body-sm">
                  <thead>
                    <tr className="text-caption text-sand-500">
                      <th className="pb-2 font-normal">{originalText('客户')}</th>
                      <th className="pb-2 font-normal">{originalText('产品')}</th>
                      <th className="pb-2 font-normal">{originalText('方式')}</th>
                      <th className="pb-2 text-right font-normal">{originalText('金额')}</th>
                      <th className="pb-2 font-normal">{originalText('状态')}</th>
                      <th className="pb-2 font-normal">{originalText('时间')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sand-100">
                    {filtered.map((o) => (
                      <tr key={o.id}>
                        <td className="py-2">
                          <span className="font-medium text-sand-900">{o.tenantName}</span>
                          <span className="ml-1 text-caption text-sand-400">{o.tenantSlug}</span>
                        </td>
                        <td className="py-2 text-sand-700">{productLabel(o)}{o.quantity > 1 ? ` × ${o.quantity}` : ''}</td>
                        <td className="py-2 text-sand-700">{methodLabel(o.method)}</td>
                        <td className="py-2 text-right tabular-nums text-sand-900">{yuan(o.amountRmb)}</td>
                        <td className="py-2"><StatusBadge status={o.status} /></td>
                        <td className="py-2 text-caption text-sand-400">{date(new Date(o.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
