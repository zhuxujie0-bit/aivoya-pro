import { useState } from 'react'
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
 * Credit top-up preview. The purchase API is not configured in this deployment, so this
 * dialog must never claim that an order or purchase intent was recorded.
 */
export function CreditPurchaseDialog({ pack, onClose }: { pack: PackDef; onClose: () => void }) {
  const [count, setCount] = useState(1)
  const unit = pack.creditKey === 'digital_human.avatars' ? '个' : '次'
  const total = pack.priceRmb * count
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
          <p className="text-caption text-amber-700">购买接口暂未配置。请联系管理员完成支付能力配置后再购买额度。</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button disabled>购买接口暂未配置</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
