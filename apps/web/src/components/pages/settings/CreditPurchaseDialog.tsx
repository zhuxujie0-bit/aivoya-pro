import { useState } from 'react'
import { useNavigate } from 'react-router'
import { CREDITS, type PackDef } from '@aivoya/contracts/pricing/catalog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useLanguage } from '@/i18n/LanguageProvider'
import { pricingCreditLabel, pricingPackLabel } from '@/lib/pricing/presentation'

/**
 * Credit top-up — quantity + live total, then routes to the self-serve checkout to pay via
 * 支付宝/微信. Shared by the pricing page and the billing screen's buy-when-low funnel.
 */
export function CreditPurchaseDialog({ pack, onClose }: { pack: PackDef; onClose: () => void }) {
  const { t, number } = useLanguage()
  const navigate = useNavigate()
  const [count, setCount] = useState(1)
  const packLabel = pricingPackLabel(pack.id, t, pack.label)
  const unitFor = (quantity: number) => pack.creditKey === 'digital_human.avatars'
    ? t(quantity === 1 ? 'settings.purchase.avatarUnit' : 'settings.purchase.avatarsUnit')
    : t(quantity === 1 ? 'settings.purchase.creditUnit' : 'settings.purchase.creditsUnit')
  const total = pack.priceRmb * count
  const submit = () => {
    onClose()
    navigate(`/checkout?kind=topup&pack=${pack.id}&qty=${count}`)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t('settings.purchase.title', { pack: packLabel })}</DialogTitle>
          <DialogDescription>
            {t('settings.purchase.description', {
              credit: pricingCreditLabel(pack.creditKey, t, CREDITS[pack.creditKey].label),
              quantity: number(pack.quantity), unit: unitFor(pack.quantity), price: pack.priceRmb,
            })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="text-caption text-sand-600">{t('settings.purchase.quantity')}</label>
          <div className="flex items-center gap-3">
            <Button variant="outline" size="sm" onClick={() => setCount((c) => Math.max(1, c - 1))}>−</Button>
            <Input
              className="w-20 text-center"
              type="number"
              min={1}
              value={count}
              onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))}
            />
            <Button variant="outline" size="sm" onClick={() => setCount((c) => c + 1)}>＋</Button>
          </div>
          <div className="flex items-center justify-between border-t border-sand-200 pt-3">
            <span className="text-body-sm text-sand-600">{t('settings.purchase.total')}</span>
            <span className="text-h3 font-semibold text-sand-900">¥{number(total)}</span>
          </div>
          <p className="text-caption text-sand-500">{t('settings.purchase.paymentNote')}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t('settings.team.cancel')}</Button>
          <Button onClick={submit}>{t('settings.purchase.confirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
