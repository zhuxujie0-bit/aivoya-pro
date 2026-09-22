import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import {
  CREDIT_DISPLAY_ORDER,
  CREDITS,
  PACKS,
  PLAN_KEYS,
  PLANS,
  UNLIMITED,
  type CreditKey,
  type PackDef,
  type PlanDef,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import { PageHeader } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { CreditPurchaseDialog } from '@/components/pages/settings/CreditPurchaseDialog'
import { createBillingIntent, isBillingIntentSubmissionError } from '@/lib/billing/intents-client'
import { useLanguage } from '@/i18n/LanguageProvider'
import { pricingCreditLabel, pricingPackLabel, pricingPlanName, pricingPlanSupport } from '@/lib/pricing/presentation'
import { switchToFreePlan } from '@/lib/billing/plan-client'

type PricingLanguage = ReturnType<typeof useLanguage>

function money(v: number | null, { t, number }: PricingLanguage): string {
  if (v === null) return t('pricing.custom')
  if (v === 0) return '¥0'
  return `¥${number(v)}`
}
function qty(n: number, { t, number }: PricingLanguage): string {
  return n === UNLIMITED ? t('pricing.unlimited') : number(n)
}

interface PlanCtaOptions {
  /** True when the current user may change the org's plan (member.manage). */
  canManage: boolean
  /** Open the org-wide "downgrade to Free" confirmation. */
  onFreeDowngrade: () => void
}

/** CTA button per plan — routes to the self-serve checkout for paid plan changes. */
function planCta(planKey: PlanKey, plan: PlanDef, currentPlan: string | null, { t }: PricingLanguage, navigate: (to: string) => void, opts: PlanCtaOptions) {
  const planName = pricingPlanName(plan.key, t, plan.name)
  const base = 'mt-auto w-full pt-5'
  if (currentPlan && currentPlan === plan.name) {
    return <div className={base}><Button className="w-full" variant="outline" disabled>{t('pricing.currentPlan')}</Button></div>
  }
  // Direction relative to the current plan (by catalog tier order free<pro<team<enterprise).
  // A plan below the current one is a downgrade, not an upgrade — label it honestly.
  const currentKey = currentPlan ? PLAN_KEYS.find((k) => PLANS[k].name === currentPlan) ?? null : null
  const currentIndex = currentKey ? PLAN_KEYS.indexOf(currentKey) : -1
  const isDowngrade = currentIndex >= 0 && PLAN_KEYS.indexOf(planKey) < currentIndex

  // 企业版不做「客户经理已通知」这种一弹了之：它和其它套餐走同一个按钮，真的落一条
  // 询价记录，运营侧才看得到。文案在下面按 plan.custom 区分。
  if (plan.annualRmb === 0) {
    // 免费版给的是真入口，不是一句「免费版已可用」的提示——按钮说了「开始」就得真的
    // 把人送进应用。
    if (!isDowngrade) {
      return <div className={base}><Button className="w-full" variant="outline" asChild><Link to="/">{t('pricing.startFree')}</Link></Button></div>
    }
    // 降到免费版是 ¥0 的组织级变更（套餐挂在租户上）：管理员确认后即时生效，
    // 非管理员改不了组织套餐——这段是 main 新加的，照收。
    if (!opts.canManage) {
      return (
        <div className={base}>
          <Button className="w-full" variant="outline" disabled>{t('pricing.downgradeTo', { plan: planName })}</Button>
          <p className="mt-1.5 text-center text-caption text-sand-500">{t('pricing.downgradeAdminOnly')}</p>
        </div>
      )
    }
    return <div className={base}><Button className="w-full" variant="outline" onClick={opts.onFreeDowngrade}>{t('pricing.downgradeTo', { plan: planName })}</Button></div>
  }
  // 企业版没有标价，自助结账走不通；它落一条真实询价记录，运营侧接得住。
  // 其余套餐走 main 新接的支付宝/微信自助结账。
  const requestEnterprisePlan = async () => {
    try {
      await createBillingIntent({ kind: 'upgrade', targetPlanKey: planKey, quantity: 1 })
      toast.success(t('pricing.upgradeSubmitted'), { description: t('pricing.upgradeFollowup') })
    } catch (err) {
      toast.error(isBillingIntentSubmissionError(err) ? t('pricing.billingSubmissionFailed') : err instanceof Error ? err.message : t('pricing.submissionFailed'))
    }
  }
  return (
    <div className={base}>
      <Button
        className="w-full"
        variant={plan.featured && !isDowngrade ? 'default' : 'outline'}
        onClick={plan.custom
          ? () => { void requestEnterprisePlan() }
          : () => navigate(`/checkout?kind=plan&plan=${planKey}`)}
      >
        {plan.custom
          ? t('pricing.contactManager')
          : t(isDowngrade ? 'pricing.downgradeTo' : 'pricing.upgradeTo', { plan: planName })}
      </Button>
    </div>
  )
}

/** 价格说明页：套餐、单项额度价目、计费规则（对客户展示）。 */
export default function Pricing() {
  const language = useLanguage()
  const { t, number } = language
  const navigate = useNavigate()
  const [currentPlan, setCurrentPlan] = useState<string | null>(null)
  /*
    读不到当前套餐时必须说出来，不能静默。

    这两处读取原先都是 `.catch(() => null)` / `.catch(() => undefined)`，失败后 currentPlan
    停在 null——而 null 在界面上的含义是"你还没有套餐"。于是"请求失败"被渲染成了
    "你是免费用户"：付费用户会看到自己的套餐凭空消失，还可能因此去重复下单。
    加载中、真的没有、读取失败，是三件不同的事，必须让用户分得清。
  */
  const [planError, setPlanError] = useState(false)
  const [canManage, setCanManage] = useState(false)
  const [confirmFree, setConfirmFree] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [buyPack, setBuyPack] = useState<PackDef | null>(null)

  const loadMe = async () => {
    const me = await fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
    setPlanError(me === null)
    if (me === null) return
    setCurrentPlan(me?.subscription?.planName ?? null)
    setCanManage(Array.isArray(me?.permissions) && me.permissions.includes('member.manage'))
  }

  useEffect(() => {
    let cancelled = false
    void fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (cancelled) return
        setPlanError(me === null)
        if (me === null) return
        setCurrentPlan(me?.subscription?.planName ?? null)
        setCanManage(Array.isArray(me?.permissions) && me.permissions.includes('member.manage'))
      })
      .catch(() => { if (!cancelled) setPlanError(true) })
    return () => { cancelled = true }
  }, [])

  // Org-wide downgrade to Free: apply instantly, then refresh so every plan card + badge updates.
  const applyFreeDowngrade = async () => {
    setSwitching(true)
    try {
      await switchToFreePlan()
      await loadMe()
      setConfirmFree(false)
      toast.success(t('pricing.downgradeApplied'), { description: t('pricing.downgradeAppliedDesc') })
    } catch {
      toast.error(t('pricing.submissionFailed'))
    } finally {
      setSwitching(false)
    }
  }

  const rowKeys = CREDIT_DISPLAY_ORDER

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title={t('pricing.title')} description={t('pricing.description')} />
      {planError && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-caption text-amber-800">
          {t('pricing.planLoadFailed')}
        </p>
      )}

      {/* 套餐 */}
      <section>
        <h2 className="mb-3 text-h3 text-sand-900">{t('pricing.plans')}</h2>
        <div className="grid gap-4 lg:grid-cols-4">
          {PLAN_KEYS.map((key) => {
            const plan = PLANS[key]
            return (
              <div
                key={key}
                className={`flex flex-col rounded-xl border p-5 ${
                  plan.featured ? 'border-pine-500 bg-pine-50 shadow-card' : 'border-sand-200 bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-body font-semibold text-sand-900">{pricingPlanName(plan.key, t, plan.name)}</span>
                  {currentPlan === plan.name
                    ? <Badge className="bg-pine-700 text-white hover:bg-pine-700">{t('pricing.currentPlan')}</Badge>
                    : plan.featured && <Badge>{t('pricing.popular')}</Badge>}
                </div>
                <div className="mt-2">
                  <span className="text-h2 text-sand-900">{money(plan.annualRmb, language)}</span>
                  {plan.annualRmb !== null && plan.annualRmb > 0 && <span className="text-caption text-sand-500">{t('pricing.perYear')}</span>}
                  {plan.custom && <span className="text-caption text-sand-500">{t('pricing.startingFrom')}</span>}
                </div>
                {plan.monthlyRmb !== null && plan.monthlyRmb > 0 && (
                  <p className="text-caption text-sand-500">{t('pricing.monthlyAlternative', { price: plan.monthlyRmb })}</p>
                )}
                <dl className="mt-4 flex flex-col gap-1.5 border-t border-sand-200/70 pt-4 text-body-sm">
                  {rowKeys.map((ck) => (
                    <div key={ck} className="flex justify-between">
                      <dt className="text-sand-600">{pricingCreditLabel(ck, t, CREDITS[ck].label)}</dt>
                      <dd className="font-mono text-sand-800">{qty(plan.quotas[ck as CreditKey], language)}</dd>
                    </div>
                  ))}
                  <div className="flex justify-between"><dt className="text-sand-600">{t('pricing.seats')}</dt><dd className="font-mono text-sand-800">{qty(plan.seats, language)}</dd></div>
                  <div className="flex justify-between"><dt className="text-sand-600">{t('pricing.support')}</dt><dd className="text-sand-800">{pricingPlanSupport(plan.key, t, plan.support)}</dd></div>
                </dl>
                {planCta(key, plan, currentPlan, language, navigate, { canManage, onFreeDowngrade: () => setConfirmFree(true) })}
              </div>
            )
          })}
        </div>
      </section>

      {/* 单项额度价目 */}
      <section>
        <h2 className="mb-3 text-h3 text-sand-900">{t('pricing.topUps')}</h2>
        <div className="overflow-hidden rounded-xl border border-sand-200 bg-white">
          <table className="w-full text-body-sm">
            <thead>
              <tr className="border-b border-sand-200 bg-sand-50 text-left text-caption text-sand-500">
                <th className="px-4 py-2 font-medium">{t('pricing.credit')}</th>
                <th className="px-4 py-2 font-medium">{t('pricing.pack')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('pricing.unitPrice')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('pricing.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {PACKS.map((pack) => (
                <tr key={pack.id} className="border-b border-sand-100 last:border-0">
                  <td className="px-4 py-2.5 text-sand-800">{pricingCreditLabel(pack.creditKey, t, CREDITS[pack.creditKey].label)}</td>
                  <td className="px-4 py-2.5 text-sand-600">{pricingPackLabel(pack.id, t, pack.label)} · {number(pack.quantity)} {pack.creditKey === 'digital_human.avatars' ? t(pack.quantity === 1 ? 'pricing.avatarSingular' : 'pricing.avatarPlural') : t(pack.quantity === 1 ? 'pricing.useSingular' : 'pricing.usePlural')}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-sand-900">
                    ¥{pack.priceRmb} <span className="text-sand-400">{t('pricing.unitPriceDetail', { price: (pack.priceRmb / pack.quantity).toFixed(2), unit: t(pack.creditKey === 'digital_human.avatars' ? 'pricing.avatarSingular' : 'pricing.useSingular') })}</span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button size="sm" variant="outline" onClick={() => setBuyPack(pack)}>{t('pricing.buy')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 计费说明 */}
      <section>
        <h2 className="mb-3 text-h3 text-sand-900">{t('pricing.billingRules')}</h2>
        <ul className="flex flex-col gap-2 rounded-xl border border-sand-200 bg-white p-5 text-body-sm text-sand-700">
          <li>{t('pricing.monthlyPrefix')}<strong className="text-sand-900">{t('pricing.monthlyReset')}</strong>{t('pricing.packValidityPrefix')}<strong className="text-sand-900">{t('pricing.packValidity')}</strong>{t('pricing.sentenceEnd')}</li>
          <li>{t('pricing.quotaPausePrefix')}<strong className="text-sand-900">{t('pricing.purchaseCredits')}</strong>{t('pricing.or')}<strong className="text-sand-900">{t('pricing.upgradePlan')}</strong>{t('pricing.continueSuffix')}</li>
          <li>· <strong className="text-sand-900">{t('pricing.verificationLabel')}</strong>{t('pricing.verificationRule')}</li>
          <li>{t('pricing.annualRule')}</li>
          <li>{t('pricing.paymentsPrefix')}<strong className="text-sand-900">{t('pricing.bankTransfers')}</strong>{t('pricing.invoicesPrefix')}<strong className="text-sand-900">{t('pricing.vatInvoices')}</strong>{t('pricing.sentenceEnd')}</li>
        </ul>
      </section>

      {buyPack && <CreditPurchaseDialog pack={buyPack} onClose={() => setBuyPack(null)} />}

      <Dialog open={confirmFree} onOpenChange={(o) => { if (!o && !switching) setConfirmFree(false) }}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t('pricing.downgradeConfirmTitle')}</DialogTitle>
            <DialogDescription>{t('pricing.downgradeConfirmBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={switching} onClick={() => setConfirmFree(false)}>{t('pricing.downgradeCancel')}</Button>
            <Button variant="destructive" disabled={switching} onClick={() => { void applyFreeDowngrade() }}>{t('pricing.downgradeConfirmCta')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Toaster />
    </div>
  )
}
