import { Info } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useLanguage } from '@/i18n/LanguageProvider'

/** 图表卡标题旁的口径说明图标（analytics.md 交互补充：全部图表卡标题带 Info tooltip） */
export function InfoTip({ text }: { text: string }) {
  const { t } = useLanguage()
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={t('analytics.metricDefinition')}
            className="flex h-5 w-5 cursor-help items-center justify-center rounded text-sand-400 transition-colors duration-fast hover:text-sand-600"
          >
            <Info size={14} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-[260px] bg-pine-950 text-caption leading-relaxed text-white">
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
