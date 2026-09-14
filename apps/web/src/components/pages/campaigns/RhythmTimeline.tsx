/**
 * 发送节奏时间线（campaigns.md §B3）：节点圆 40px 白底渠道色边 + 连线标注等待时长。
 * editable 态（创建向导）：间隔天数可输入、节点可增删。
 */
import { motion } from 'framer-motion'
import { Plus, Trash2 } from 'lucide-react'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { ChannelIcon } from '@/components/shared'
import { cn } from '@/lib/utils'
import type { RhythmStep } from './data'
import { useLanguage } from '@/i18n/LanguageProvider'

/** 可切换的外发渠道（着陆页不参与节奏编排）。默认给全渠道，调用方可收窄。 */
const DEFAULT_SWITCHABLE_CHANNELS: readonly Exclude<ChannelKey, 'landing'>[] = ['email', 'linkedin', 'whatsapp']

interface RhythmTimelineProps {
  steps: readonly RhythmStep[]
  /** 可编辑（向导内）：间隔输入 + 增删节点 + 逐节点换渠道 */
  editable?: boolean
  onWaitChange?: (index: number, days: number) => void
  onRemove?: (index: number) => void
  onAdd?: () => void
  /** 逐节点切换渠道（可编辑态）。 */
  onChannelChange?: (index: number, channel: Exclude<ChannelKey, 'landing'>) => void
  /** 允许切换到的渠道集合。只有 1 个时隐藏切换器（客户开发 V1 = 纯 Email）。 */
  switchableChannels?: readonly Exclude<ChannelKey, 'landing'>[]
  className?: string
}

export function RhythmTimeline({ steps, editable = false, onWaitChange, onRemove, onAdd, onChannelChange, switchableChannels = DEFAULT_SWITCHABLE_CHANNELS, className }: RhythmTimelineProps) {
  const { t } = useLanguage()
  return (
    <div className={cn('overflow-x-auto pb-1', className)}>
      <div className="flex min-w-[640px] items-start">
        {steps.map((step, i) => {
          const color = CHANNEL_MAP[step.channel].color
          return (
            <div key={`${step.day}-${i}`} className="flex flex-1 items-start last:flex-none">
              {/* 节点 */}
              <motion.div
                className="relative flex w-[132px] shrink-0 flex-col items-center text-center"
                initial={{ opacity: 0, scale: 0.7 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ delay: i * 0.1, type: 'spring', stiffness: 320, damping: 20 }}
              >
                {editable && i > 0 && onRemove && (
                  <button
                    type="button"
                    onClick={() => onRemove(i)}
                    className="absolute -right-1 -top-1 z-10 flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-sand-200 bg-white text-sand-400 shadow-card hover:text-danger"
                    title={t('campaigns.deleteNode')}
                  >
                    <Trash2 size={10} />
                  </button>
                )}
                <motion.span
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-full border-2 bg-white',
                    !step.done && 'border-dashed',
                  )}
                  style={{ borderColor: color, borderStyle: step.done ? 'solid' : 'dashed' }}
                  animate={step.done ? undefined : { opacity: [0.6, 1, 0.6] }}
                  transition={step.done ? undefined : { duration: 2, repeat: Infinity, ease: 'easeInOut' }}
                >
                  <ChannelIcon channel={step.channel} size={16} />
                </motion.span>
                <p className="mt-2 font-mono text-caption font-semibold text-sand-900">{step.day}</p>
                <p className="text-body-sm font-medium text-sand-800">{step.label}</p>
                {editable && onChannelChange && switchableChannels.length > 1 && (
                  <div className="mt-1.5 flex items-center gap-1 rounded-full border border-sand-200 bg-white p-0.5 shadow-card">
                    {switchableChannels.map((ch) => {
                      const active = step.channel === ch
                      return (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => onChannelChange(i, ch)}
                          title={t('campaigns.switchChannel', { channel: CHANNEL_MAP[ch].label })}
                          className={cn(
                            'flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors duration-fast',
                            active ? 'text-white' : 'text-sand-400 hover:bg-sand-100 hover:text-sand-600',
                          )}
                          style={active ? { backgroundColor: color } : undefined}
                        >
                          <ChannelIcon channel={ch} size={12} />
                        </button>
                      )
                    })}
                  </div>
                )}
                {step.stat && <p className="mt-0.5 max-w-[132px] text-caption leading-4 text-sand-500">{step.stat}</p>}
                {step.done && (
                  <span className="mt-1 rounded-full bg-success-bg px-1.5 py-px text-[10px] font-medium text-success">{t('campaigns.completed')}</span>
                )}
                {!step.done && !editable && (
                  <span className="mt-1 rounded-full bg-sand-100 px-1.5 py-px text-[10px] font-medium text-sand-500">{t('campaigns.pendingExecution')}</span>
                )}
              </motion.div>

              {/* 连线 + 等待时长 */}
              {i < steps.length - 1 && (
                <div className="relative mx-1 mt-5 flex-1">
                  <motion.div
                    className="h-px origin-left bg-sand-300"
                    initial={{ scaleX: 0 }}
                    whileInView={{ scaleX: 1 }}
                    viewport={{ once: true, amount: 0.4 }}
                    transition={{ delay: 0.2 + i * 0.2, duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                  />
                  <div className="absolute inset-x-0 -top-2.5 flex justify-center">
                    {editable ? (
                      <label className="flex items-center gap-1 rounded-full border border-sand-200 bg-white px-2 py-0.5 text-caption text-sand-600 shadow-card">
                        +
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={steps[i + 1].waitDays}
                          onChange={(e) => onWaitChange?.(i + 1, Math.max(1, Number(e.target.value) || 1))}
                          className="w-8 cursor-text bg-transparent text-center font-mono outline-none"
                        />
                        {t(steps[i + 1].waitDays === 1 ? 'campaigns.dayUnit' : 'campaigns.daysUnit')}
                      </label>
                    ) : (
                      <span className="rounded-full bg-sand-100 px-2 py-0.5 text-[10px] text-sand-500">
                        {t(steps[i + 1].waitDays === 1 ? 'campaigns.waitOneDay' : 'campaigns.waitDays', { count: steps[i + 1].waitDays })}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* 添加节点（editable） */}
              {editable && i === steps.length - 1 && onAdd && (
                <div className="mt-2 flex shrink-0 items-start pl-1">
                  <button
                    type="button"
                    onClick={onAdd}
                    className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-dashed border-sand-300 text-sand-400 transition-colors duration-fast hover:border-pine-400 hover:text-pine-600"
                    title={t('campaigns.addOutreachNode')}
                  >
                    <Plus size={15} />
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
