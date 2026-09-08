import type { LucideIcon } from 'lucide-react'
import { Check, MailCheck, Phone, Ship } from 'lucide-react'
import type { VerificationStatus } from '@/data/mock'
import { cn } from '@/lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

const ITEMS: readonly { key: string; labelKey: TranslationKey; icon: LucideIcon; passTextKey: TranslationKey }[] = [
  { key: 'phone', labelKey: 'shared.phoneVerification', icon: Phone, passTextKey: 'shared.phoneVerificationPassed' },
  { key: 'email', labelKey: 'shared.emailVerification', icon: MailCheck, passTextKey: 'shared.emailVerificationPassed' },
  { key: 'customs', labelKey: 'shared.reverseCustomsVerification', icon: Ship, passTextKey: 'shared.customsVerificationPassed' },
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
  const { t } = useLanguage()
  const passCount = verification.filter((s) => s === 'pass').length
  return (
    <TooltipProvider delayDuration={150}>
      <span className={cn('inline-flex items-center gap-2', className)}>
        <span className="inline-flex items-center gap-1">
          {ITEMS.map((item, i) => {
            const status = verification[i] ?? 'pending'
            const Icon = item.icon
            const label = t(item.labelKey)
            const tip =
              status === 'pass'
                ? t('shared.verificationPassedDetail', { label, detail: t(item.passTextKey) })
                : status === 'fail'
                  ? t('shared.verificationFailedRisk', { label })
                  : t('shared.verificationPending', { label })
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
            {t('shared.verifiedCount', { count: passCount })}
          </span>
        )}
      </span>
    </TooltipProvider>
  )
}
