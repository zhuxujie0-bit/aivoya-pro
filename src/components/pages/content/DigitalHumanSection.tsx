/**
 * 数字人专区（content.md §3）：形象库横条卡 + 试听波形 + 训练新形象虚线卡。
 */
import { useState } from 'react'
import { motion } from 'framer-motion'
import { Play, Plus, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/shared'
import { DIGITAL_HUMANS } from './data'

/** 试听中波形（3 根竖条 600ms 循环，React.memo 隔离 perpetual 动画） */
const Waveform = () => (
  <span className="flex h-3.5 items-end gap-[2px]" aria-hidden>
    {[0, 1, 2].map((i) => (
      <motion.span
        key={i}
        className="w-[3px] rounded-full bg-pine-700"
        animate={{ height: ['4px', '12px', '6px', '10px', '4px'] }}
        transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.12, ease: 'easeInOut' }}
      />
    ))}
  </span>
)

function HumanCard({ human, index, onToast }: { human: (typeof DIGITAL_HUMANS)[number]; index: number; onToast: (msg: string) => void }) {
  const [playing, setPlaying] = useState(false)

  const togglePlay = () => {
    if (playing) {
      setPlaying(false)
      return
    }
    setPlaying(true)
    onToast(`正在试听「${human.name}」样例（德语 TTS · 口型同步）`)
    window.setTimeout(() => setPlaying(false), 4000)
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.3 }}
      transition={{ delay: index * 0.1, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
      className="flex gap-4 rounded-md border border-sand-200 bg-sand-50/50 p-4"
    >
      <motion.img
        src={human.avatar}
        alt={human.name}
        className="h-16 w-16 shrink-0 rounded-full border-2 border-white object-cover shadow-card"
        initial={{ scale: 0.9 }}
        whileInView={{ scale: 1 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ delay: index * 0.1 + 0.1, type: 'spring', stiffness: 300, damping: 18 }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body-sm font-semibold text-sand-900">{human.name}</p>
          <span className="rounded-full bg-success-bg px-2 py-px text-[10px] font-medium text-success">{human.status}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {human.languages.map((l) => (
            <span key={l} className="rounded bg-white px-1.5 py-px text-[10px] text-sand-600 ring-1 ring-sand-200">{l}</span>
          ))}
        </div>
        <p className="mt-1.5 line-clamp-2 text-caption leading-4 text-sand-500">“{human.script}”</p>
        <Button
          variant="ghost"
          size="sm"
          onClick={togglePlay}
          className="mt-2 h-7 cursor-pointer px-2 text-pine-700 hover:bg-pine-50 hover:text-pine-800"
        >
          {playing ? (
            <>
              <Square size={11} className="mr-1.5" />
              停止
              <span className="ml-2"><Waveform /></span>
            </>
          ) : (
            <>
              <Play size={12} className="mr-1.5" />
              试听样例
            </>
          )}
        </Button>
      </div>
    </motion.div>
  )
}

export function DigitalHumanSection({ onToast }: { onToast: (msg: string) => void }) {
  return (
    <SectionCard title="数字人形象库" description="基于授权形象训练 · 支持 6 种语言口型同步">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {DIGITAL_HUMANS.map((h, i) => (
          <HumanCard key={h.id} human={h} index={i} onToast={onToast} />
        ))}
        <button
          type="button"
          onClick={() => onToast('训练新形象：请上传授权书与 5 分钟形象素材（演示）')}
          className="flex min-h-[132px] cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-sand-300 bg-sand-50/40 text-sand-500 transition-colors duration-fast hover:border-pine-400 hover:text-pine-700"
        >
          <Plus size={20} />
          <span className="text-body-sm font-medium">训练新形象</span>
          <span className="text-caption text-sand-400">需上传授权书与 5 分钟形象素材</span>
        </button>
      </div>
    </SectionCard>
  )
}
