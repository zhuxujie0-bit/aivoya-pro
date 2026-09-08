/**
 * 发送授权确认 Modal（campaigns.md 交互补充：所有"发送"类操作均弹授权确认）。
 * 列出发送对象数 / 渠道 / 时间，确认后按钮 loading → success。
 */
import { useState } from 'react'
import { CheckCircle2, Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ChannelIcon } from '@/components/shared'
import type { ChannelKey } from '@/data/mock'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText } from '@/i18n/types'

export interface AuthorizeBatch {
  channel: ChannelKey
  count: number
  window: string
  note: string
}

const DEFAULT_BATCHES: readonly AuthorizeBatch[] = [
  { channel: 'email', count: 4, window: originalText('今天 15:00（柏林 09:00）'), note: originalText('D0 首轮补发 · 新增受众') },
  { channel: 'linkedin', count: 2, window: originalText('今天 16:00（柏林 10:00）'), note: originalText('D3 连接请求') },
]

interface AuthorizeModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 确认成功后的回调（toast 等） */
  onConfirmed?: () => void
  batches?: readonly AuthorizeBatch[]
}

export function AuthorizeModal({ open, onOpenChange, onConfirmed, batches = DEFAULT_BATCHES }: AuthorizeModalProps) {
  const { t } = useLanguage()
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done'>('idle')
  const total = batches.reduce((acc, b) => acc + b.count, 0)
  const usingDefaultBatches = batches === DEFAULT_BATCHES

  const reset = (o: boolean) => {
    if (!o) setPhase('idle')
    onOpenChange(o)
  }

  const confirm = () => {
    setPhase('loading')
    window.setTimeout(() => {
      setPhase('done')
      window.setTimeout(() => {
        reset(false)
        onConfirmed?.()
      }, 700)
    }, 900)
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-amber-500" />
            {t('campaigns.authorizeTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('campaigns.authorizeDescription', { total })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {batches.map((b, index) => (
            <div key={b.channel} className="flex items-center gap-3 rounded-md border border-sand-200 bg-sand-50/60 px-3.5 py-3">
              <ChannelIcon channel={b.channel} chip size={14} />
              <div className="min-w-0 flex-1">
                <p className="text-body-sm font-medium text-sand-900">{usingDefaultBatches ? t(index === 0 ? 'campaigns.defaultEmailBatchNote' : 'campaigns.defaultLinkedinBatchNote') : b.note}</p>
                <p className="text-caption text-sand-500">{t('campaigns.sendWindow', { window: usingDefaultBatches ? t(index === 0 ? 'campaigns.defaultEmailWindow' : 'campaigns.defaultLinkedinWindow') : b.window })}</p>
              </div>
              <span className="font-mono text-body-sm font-semibold text-sand-900">×{b.count}</span>
            </div>
          ))}
        </div>

        <div className="rounded-md border border-amber-500/30 bg-amber-50 px-3.5 py-2.5 text-caption leading-5 text-amber-600">
          {t('campaigns.complianceNotice', { total })}
        </div>

        <DialogFooter>
          <Button variant="ghost" className="cursor-pointer" onClick={() => reset(false)} disabled={phase === 'loading'}>
            {t('campaigns.cancel')}
          </Button>
          <Button
            className="cursor-pointer bg-amber-500 text-pine-950 hover:bg-amber-400"
            onClick={confirm}
            disabled={phase !== 'idle'}
          >
            {phase === 'loading' && <Loader2 size={14} className="mr-1.5 animate-spin" />}
            {phase === 'done' && <CheckCircle2 size={14} className="mr-1.5" />}
            {phase === 'idle' && t('campaigns.confirmAuthorize')}
            {phase === 'loading' && t('campaigns.authorizing')}
            {phase === 'done' && t('campaigns.authorized')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
