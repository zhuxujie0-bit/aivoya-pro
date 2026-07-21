import type { LucideIcon } from 'lucide-react'
import { Check, MailCheck, Phone, Ship } from 'lucide-react'
import type { VerificationStatus } from '@/data/mock'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

const ITEMS: readonly { key: string; label: string; icon: LucideIcon; passText: string }[] = [
  { key: 'phone', label: '电话核验', icon: Phone, passText: '电话：可接通 ✓ 归属地匹配 ✓' },
  { key: 'email', label: '邮箱核验', icon: MailCheck, passText: '邮箱：格式✓ 域名✓ 可达性✓ 风险低' },
  { key: 'customs', label: '反向海关核验', icon: Ship, passText: '海关：出口记录匹配 ✓ 品类一致 ✓' },
] as const

interface VerificationBadgeProps {
  /** [电话, 邮箱, 反向海关] 三级状态 */
  verification: readonly [VerificationStatus, VerificationStatus, VerificationStatus]
  /** 是否显示综合等级文字（已验证 3/3） */
  showLabel?: boolean
  className?: string
}

/**
 * 三级可信验证徽章（design.md §7.2）：
 * 通过 = success 底 + 白勾；待验证 = sand-200 底 + sand-500 图标；失败 = danger 底 + 白图标 + 红点角标。
 */
export function VerificationBadge({ verification, showLabel = true, className }: VerificationBadgeProps) {
  const passCount = verification.filter((s) => s === 'pass').length
  return (
    <TooltipProvider delayDuration={150}>
      <span className={cn('inline-flex items-center gap-2', className)}>
        <span className="inline-flex items-center gap-1">
          {ITEMS.map((item, i) => {
            const status = verification[i] ?? 'pending'
            const Icon = item.icon
            const tip =
              status === 'pass'
                ? `${item.label} · ${item.passText}`
                : status === 'fail'
                  ? `${item.label} · 验证失败，存在风险`
                  : `${item.label} · 待验证`
            return (
              <Tooltip key={item.key}>
                <TooltipTrigger asChild>
                  <span
                    className={cn(
                      'relative flex h-4 w-4 items-center justify-center rounded-full',
                      status === 'pass' && 'bg-success',
                      status === 'pending' && 'bg-sand-200',
                      status === 'fail' && 'bg-danger',
                    )}
                  >
                    {status === 'pass' ? (
                      <Check size={10} strokeWidth={3} className="text-white" />
                    ) : (
                      <Icon size={9} className={status === 'fail' ? 'text-white' : 'text-sand-500'} />
                    )}
                    {status === 'fail' && (
                      <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-danger ring-1 ring-white" />
                    )}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="bg-pine-950 text-caption text-white">
                  {tip}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </span>
        {showLabel && (
          <span
            className={cn(
              'text-caption',
              passCount === 3 ? 'text-success' : passCount >= 2 ? 'text-sand-600' : 'text-warning',
            )}
          >
            已验证 {passCount}/3
          </span>
        )}
      </span>
    </TooltipProvider>
  )
}
