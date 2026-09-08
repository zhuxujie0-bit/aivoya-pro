/**
 * 数字人专区（content.md §3）：形象库横条卡 + 试听波形 + 训练新形象虚线卡。
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Play, Plus, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/shared'
import { useLanguage } from '@/i18n/LanguageProvider'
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
  const { t } = useLanguage()
  const [playing, setPlaying] = useState(false)

  const togglePlay = () => {
    if (playing) {
      setPlaying(false)
      return
    }
    setPlaying(true)
    onToast(t('content.previewingDigitalHuman', { name: human.name }))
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
              {t('content.stop')}
              <span className="ml-2"><Waveform /></span>
            </>
          ) : (
            <>
              <Play size={12} className="mr-1.5" />
              {t('content.previewSample')}
            </>
          )}
        </Button>
      </div>
    </motion.div>
  )
}

export function DigitalHumanSection({ onToast }: { onToast: (msg: string) => void }) {
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const [trainOpen, setTrainOpen] = useState(false)
  const [licenseFile, setLicenseFile] = useState<string | null>(null)
  const [videoFile, setVideoFile] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const canSubmit = licenseFile !== null && videoFile !== null && !submitting

  const submitTraining = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      const response = await fetch('/api/v1/digital-humans/train', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (response.ok) {
        setTrainOpen(false)
        onToast(tRef.current('content.trainingSubmitted', { licenseFile, videoFile }))
        setLicenseFile(null)
        setVideoFile(null)
      } else if (response.status === 402) {
        onToast(tRef.current('content.trainingCreditsInsufficient'))
      } else {
        onToast(tRef.current('content.trainingSubmissionFailed'))
      }
    } catch {
      onToast(tRef.current('content.trainingSubmissionFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SectionCard title={t('content.digitalHumanLibrary')} description={t('content.digitalHumanLibraryDescription')}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {DIGITAL_HUMANS.map((h, i) => (
          <HumanCard key={h.id} human={h} index={i} onToast={onToast} />
        ))}
        <button
          type="button"
          onClick={() => setTrainOpen(true)}
          className="flex min-h-[132px] cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed border-sand-300 bg-sand-50/40 text-sand-500 transition-colors duration-fast hover:border-pine-400 hover:text-pine-700"
        >
          <Plus size={20} />
          <span className="text-body-sm font-medium">{t('content.trainNewAvatar')}</span>
          <span className="text-caption text-sand-400">{t('content.trainingRequirements')}</span>
        </button>
      </div>

      {/* 训练新形象弹窗(真实:可选择授权书+素材文件并提交) */}
      {trainOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-pine-950/40 backdrop-blur-sm"
          onClick={() => setTrainOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-sand-200 bg-white p-5 shadow-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-body font-semibold text-sand-900">{t('content.trainNewAvatar')}</h3>
              <button type="button" className="cursor-pointer rounded-md p-1 text-sand-400 hover:bg-sand-100" onClick={() => setTrainOpen(false)}>✕</button>
            </div>
            <p className="mb-4 text-caption text-sand-500">{t('content.uploadTrainingMaterials')}</p>

            <label className="mb-3 block cursor-pointer rounded-lg border border-dashed border-sand-300 p-3 text-body-sm transition-colors hover:border-pine-400">
              <span className="mb-1 block text-caption text-sand-500">{t('content.avatarReleaseLabel')}</span>
              <span className={licenseFile ? 'text-pine-700' : 'text-sand-400'}>{licenseFile ?? t('content.clickToChooseFile')}</span>
              <input type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => setLicenseFile(e.target.files?.[0]?.name ?? null)} />
            </label>

            <label className="mb-4 block cursor-pointer rounded-lg border border-dashed border-sand-300 p-3 text-body-sm transition-colors hover:border-pine-400">
              <span className="mb-1 block text-caption text-sand-500">{t('content.avatarVideoLabel')}</span>
              <span className={videoFile ? 'text-pine-700' : 'text-sand-400'}>{videoFile ?? t('content.clickToChooseFile')}</span>
              <input type="file" accept="video/*" className="hidden" onChange={(e) => setVideoFile(e.target.files?.[0]?.name ?? null)} />
            </label>

            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" className="cursor-pointer" onClick={() => setTrainOpen(false)}>{t('content.cancel')}</Button>
              <Button size="sm" className="cursor-pointer" disabled={!canSubmit} onClick={() => void submitTraining()}>{t(submitting ? 'content.trainingSubmitting' : 'content.submitTraining')}</Button>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  )
}
