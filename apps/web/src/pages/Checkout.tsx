import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { QRCodeSVG } from 'qrcode.react'
import {
  PACKS,
  PLANS,
  PLAN_KEYS,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import type { PaymentCycle, PaymentMethod } from '@aivoya/contracts/billing/checkout'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { useLanguage } from '@/i18n/LanguageProvider'
import { pricingPackLabel, pricingPlanName } from '@/lib/pricing/presentation'

interface CheckoutResponse {
  chargeId: string
  qrContent: string
  amountRmb: number
  method: PaymentMethod
  simulate: boolean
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

/** Self-serve checkout: pick cycle + pay method → render QR → poll → auto-activate on success. */
export default function Checkout() {
  const { t, number } = useLanguage()
  const [params] = useSearchParams()
  const navigate = useNavigate()

  const kind = params.get('kind') === 'topup' ? 'topup' : 'plan'
  const planKey = params.get('plan') as PlanKey | null
  const packId = params.get('pack')
  const quantity = Math.max(1, Number(params.get('qty') ?? '1') || 1)

  const [cycle, setCycle] = useState<PaymentCycle>('yearly')
  const [charge, setCharge] = useState<CheckoutResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [paid, setPaid] = useState(false)

  // Resolve the item + amount from the catalog (display only; the server recomputes authoritatively).
  const item = useMemo(() => {
    if (kind === 'plan') {
      if (!planKey || !(PLAN_KEYS as readonly string[]).includes(planKey)) return null
      const plan = PLANS[planKey]
      if (plan.custom) return null
      const amount = cycle === 'yearly' ? plan.annualRmb : plan.monthlyRmb
      if (amount == null || amount <= 0) return null
      return { name: t('pricing.checkoutItemPlan', { plan: pricingPlanName(planKey, t, plan.name) }), amount }
    }
    const pack = PACKS.find((p) => p.id === packId)
    if (!pack) return null
    return { name: `${pricingPackLabel(pack.id, t, pack.label)} ×${quantity}`, amount: pack.priceRmb * quantity }
  }, [kind, planKey, packId, quantity, cycle, t])

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const stopPoll = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }, [])
  useEffect(() => stopPoll, [stopPoll])

  const onPaid = useCallback(() => {
    stopPoll()
    setPaid(true)
    toast.success(t('pricing.checkoutSuccess'))
    setTimeout(() => navigate('/settings'), 1500)
  }, [navigate, stopPoll, t])

  const startPay = async (method: PaymentMethod) => {
    if (!item) return
    setBusy(true)
    try {
      const body = kind === 'plan'
        ? { kind, method, planKey, cycle, quantity: 1 }
        : { kind, method, packId, quantity }
      const res = await api<CheckoutResponse>('/me/checkout', { method: 'POST', body: JSON.stringify(body) })
      setCharge(res)
      stopPoll()
      pollRef.current = setInterval(() => {
        void api<{ status: string }>(`/me/checkout/${res.chargeId}`)
          .then((s) => { if (s.status === 'paid') onPaid() })
          .catch(() => undefined)
      }, 2500)
    } catch {
      toast.error(t('pricing.checkoutQrFailed'))
    } finally {
      setBusy(false)
    }
  }

  const simulate = async () => {
    if (!charge) return
    setBusy(true)
    try {
      await api(`/me/checkout/${charge.chargeId}/simulate-paid`, { method: 'POST' })
      onPaid()
    } catch {
      toast.error(t('pricing.checkoutQrFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (!item) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={t('pricing.checkoutTitle')} />
        <p className="text-body-sm text-danger">{t('pricing.checkoutInvalid')}</p>
        <div><Button variant="outline" onClick={() => navigate('/pricing')}>{t('pricing.checkoutBack')}</Button></div>
      </div>
    )
  }

  const methodLabel = charge
    ? charge.method === 'alipay' ? t('pricing.checkoutAlipay') : t('pricing.checkoutWechat')
    : ''

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6">
      <PageHeader title={t('pricing.checkoutTitle')} description={item.name} />

      {/* Billing cycle (plans only) */}
      {kind === 'plan' && !charge && (
        <div>
          <p className="mb-2 text-caption text-sand-600">{t('pricing.checkoutCycle')}</p>
          <div className="grid grid-cols-2 gap-2">
            {(['monthly', 'yearly'] as const).map((c) => (
              <button
                key={c}
                onClick={() => setCycle(c)}
                className={`rounded-md border px-3 py-2 text-body-sm ${cycle === c ? 'border-pine-500 bg-pine-50 font-medium text-sand-900' : 'border-sand-200 bg-white text-sand-600'}`}
              >
                {c === 'monthly' ? t('pricing.checkoutMonthly') : t('pricing.checkoutYearly')}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between rounded-md bg-sand-50 px-4 py-3">
        <span className="text-caption text-sand-600">{t('pricing.checkoutAmount')}</span>
        <span className="text-h3 text-sand-900">¥{number(item.amount)}</span>
      </div>

      {!charge ? (
        <div>
          <p className="mb-2 text-caption text-sand-600">{t('pricing.checkoutMethod')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={busy} onClick={() => { void startPay('alipay') }}>{t('pricing.checkoutAlipay')}</Button>
            <Button variant="outline" disabled={busy} onClick={() => { void startPay('wechat') }}>{t('pricing.checkoutWechat')}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-sand-200 bg-white p-6">
          <p className="text-body-sm text-sand-700">{t('pricing.checkoutScan', { method: methodLabel })}</p>
          <div className="rounded-lg bg-white p-3 shadow-card">
            <QRCodeSVG value={charge.qrContent} size={200} />
          </div>
          <p className="text-caption text-sand-500">{paid ? t('pricing.checkoutActivating') : t('pricing.checkoutWaiting')}</p>
          {charge.simulate && !paid && (
            <Button className="w-full" disabled={busy} onClick={() => { void simulate() }}>
              {t('pricing.checkoutSimulate')}
            </Button>
          )}
        </div>
      )}

      <div><Button variant="ghost" size="sm" onClick={() => navigate('/pricing')}>{t('pricing.checkoutBack')}</Button></div>
    </div>
  )
}
