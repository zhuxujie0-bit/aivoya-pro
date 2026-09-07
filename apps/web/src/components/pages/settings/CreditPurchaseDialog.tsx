import { useState } from 'react'
import { toast } from 'sonner'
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

/**
 * Credit top-up checkout — quantity + live total, records purchase intent (客户经理 follows
 * up; no payment gateway yet). Shared by the pricing page and the billing screen's
 * buy-when-low funnel. Swap the submit action for real WeChat Pay/Alipay checkout later.
 */
export function CreditPurchaseDialog({ pack, onClose }: { pack: PackDef; onClose: () => void }) {
  const [count, setCount] = useState(1)
  const unit = pack.creditKey === 'digital_human.avatars' ? '个' : '次'
  const total = pack.priceRmb * count
  const submit = () => {
    toast.success('已记录加购意向', {
      description: `${count} × ${pack.label}（${(pack.quantity * count).toLocaleString('zh-CN')} ${unit} · 合计 ¥${total.toLocaleString('zh-CN')}）— 客户经理将与您联系`,
    })
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>购买 · {pack.label}</DialogTitle>
          <DialogDescription>
            {CREDITS[pack.creditKey].label} · 每包 {pack.quantity.toLocaleString('zh-CN')} {unit} · ¥{pack.priceRmb}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <label className="text-caption text-sand-600">数量（包）</label>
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
            <span className="text-body-sm text-sand-600">合计</span>
            <span className="text-h3 font-semibold text-sand-900">¥{total.toLocaleString('zh-CN')}</span>
          </div>
          <p className="text-caption text-sand-500">支持对公转账 · 可开具增值税发票</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button onClick={submit}>确认购买</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
