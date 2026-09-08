import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  CREDIT_DISPLAY_ORDER,
  CREDITS,
  PACKS,
  PLAN_KEYS,
  PLANS,
  UNLIMITED,
  creditLabel,
  type CreditKey,
  type PackDef,
  type PlanDef,
  type PlanKey,
} from '@aivoya/contracts/pricing/catalog'
import { PageHeader } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { CreditPurchaseDialog } from '@/components/pages/settings/CreditPurchaseDialog'
import { createBillingIntent } from '@/lib/billing/intents-client'

function money(v: number | null): string {
  if (v === null) return '定制'
  if (v === 0) return '¥0'
  return `¥${v.toLocaleString('zh-CN')}`
}
function qty(n: number): string {
  return n === UNLIMITED ? '不限' : n.toLocaleString('zh-CN')
}

/** Upgrade/CTA button per plan — records a real intent (客户经理 follows up); no payment yet. */
function planCta(planKey: PlanKey, plan: PlanDef, currentPlan: string | null) {
  const base = 'mt-auto w-full pt-5'
  if (currentPlan && currentPlan === plan.name) {
    return <div className={base}><Button className="w-full" variant="outline" disabled>当前套餐</Button></div>
  }
  if (plan.custom) {
    return <div className={base}><Button className="w-full" onClick={() => toast.success('已通知客户经理', { description: '我们将尽快与您联系，为您定制企业方案' })}>联系客户经理</Button></div>
  }
  if (plan.annualRmb === 0) {
    return <div className={base}><Button className="w-full" variant="outline" onClick={() => toast.success('免费版即刻可用', { description: '登录后即可开始使用' })}>免费开始</Button></div>
  }
  const upgrade = async () => {
    try {
      await createBillingIntent({ kind: 'upgrade', targetPlanKey: planKey, quantity: 1 })
      toast.success('已提交升级申请', { description: '客户经理会尽快与您联系开通' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败，请稍后重试')
    }
  }
  return (
    <div className={base}>
      <Button
        className="w-full"
        variant={plan.featured ? 'default' : 'outline'}
        onClick={() => { void upgrade() }}
      >
        升级到{plan.name}
      </Button>
    </div>
  )
}

/** 价格说明页：套餐、单项额度价目、计费规则（对客户展示）。 */
export default function Pricing() {
  const [currentPlan, setCurrentPlan] = useState<string | null>(null)
  const [buyPack, setBuyPack] = useState<PackDef | null>(null)
  useEffect(() => {
    let cancelled = false
    void fetch('/api/v1/me', { credentials: 'include', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => { if (!cancelled) setCurrentPlan(me?.subscription?.planName ?? null) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  const rowKeys = CREDIT_DISPLAY_ORDER

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="价格与计费" description="按额度计费 · 人民币 · 支持对公转账与增值税发票" />

      {/* 套餐 */}
      <section>
        <h2 className="mb-3 text-h3 text-sand-900">套餐</h2>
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
                  <span className="text-body font-semibold text-sand-900">{plan.name}</span>
                  {currentPlan === plan.name
                    ? <Badge className="bg-pine-700 text-white hover:bg-pine-700">当前套餐</Badge>
                    : plan.featured && <Badge>最受欢迎</Badge>}
                </div>
                <div className="mt-2">
                  <span className="text-h2 text-sand-900">{money(plan.annualRmb)}</span>
                  {plan.annualRmb !== null && plan.annualRmb > 0 && <span className="text-caption text-sand-500"> /年</span>}
                  {plan.custom && <span className="text-caption text-sand-500"> 起</span>}
                </div>
                {plan.monthlyRmb !== null && plan.monthlyRmb > 0 && (
                  <p className="text-caption text-sand-500">或 ¥{plan.monthlyRmb}/月 · 年付省 2 个月</p>
                )}
                <dl className="mt-4 flex flex-col gap-1.5 border-t border-sand-200/70 pt-4 text-body-sm">
                  {rowKeys.map((ck) => (
                    <div key={ck} className="flex justify-between">
                      <dt className="text-sand-600">{creditLabel(ck)}</dt>
                      <dd className="font-mono text-sand-800">{qty(plan.quotas[ck as CreditKey])}</dd>
                    </div>
                  ))}
                  <div className="flex justify-between"><dt className="text-sand-600">席位</dt><dd className="font-mono text-sand-800">{qty(plan.seats)}</dd></div>
                  <div className="flex justify-between"><dt className="text-sand-600">支持</dt><dd className="text-sand-800">{plan.support}</dd></div>
                </dl>
                {planCta(key, plan, currentPlan)}
              </div>
            )
          })}
        </div>
      </section>

      {/* 单项额度价目 */}
      <section>
        <h2 className="mb-3 text-h3 text-sand-900">单项额度价目（加购）</h2>
        <div className="overflow-hidden rounded-xl border border-sand-200 bg-white">
          <table className="w-full text-body-sm">
            <thead>
              <tr className="border-b border-sand-200 bg-sand-50 text-left text-caption text-sand-500">
                <th className="px-4 py-2 font-medium">额度</th>
                <th className="px-4 py-2 font-medium">加购包</th>
                <th className="px-4 py-2 text-right font-medium">单价</th>
                <th className="px-4 py-2 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {PACKS.map((pack) => (
                <tr key={pack.id} className="border-b border-sand-100 last:border-0">
                  <td className="px-4 py-2.5 text-sand-800">{CREDITS[pack.creditKey].label}</td>
                  <td className="px-4 py-2.5 text-sand-600">{pack.label} · {pack.quantity.toLocaleString('zh-CN')} {pack.creditKey === 'digital_human.avatars' ? '个' : '次'}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-sand-900">
                    ¥{pack.priceRmb} <span className="text-sand-400">（¥{(pack.priceRmb / pack.quantity).toFixed(2)}/{pack.creditKey === 'digital_human.avatars' ? '个' : '次'}）</span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button size="sm" variant="outline" onClick={() => setBuyPack(pack)}>购买</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 计费说明 */}
      <section>
        <h2 className="mb-3 text-h3 text-sand-900">计费说明</h2>
        <ul className="flex flex-col gap-2 rounded-xl border border-sand-200 bg-white p-5 text-body-sm text-sand-700">
          <li>· 套餐额度<strong className="text-sand-900">每月 1 日重置、不结转</strong>；加购包<strong className="text-sand-900">有效期 12 个月</strong>。</li>
          <li>· 额度用尽后暂停对应功能，可随时<strong className="text-sand-900">购买额度</strong>或<strong className="text-sand-900">升级套餐</strong>继续。</li>
          <li>· <strong className="text-sand-900">邮箱/公司验证</strong>由自建服务提供；打开公司海关档案免费，且永久缓存不重复计费。</li>
          <li>· 年付 = 月付 × 10（相当于省 2 个月）。企业版按合同定制额度。</li>
          <li>· 支持<strong className="text-sand-900">对公转账</strong>与开具<strong className="text-sand-900">增值税发票</strong>。</li>
        </ul>
      </section>

      {buyPack && <CreditPurchaseDialog pack={buyPack} onClose={() => setBuyPack(null)} />}
      <Toaster />
    </div>
  )
}
