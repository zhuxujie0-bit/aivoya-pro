import { FileText, Image, ShieldCheck } from 'lucide-react'
import { CHANNEL_MAP } from '@/data/mock'
import { ChannelIcon } from '@/components/shared'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  customerOf,
  getInboxPresentation,
  type Conversation,
  type LocalizedInboxText,
} from './inbox-data'
import { formatAttachmentSize } from './attachment-selection'
import { useLanguage } from '@/i18n/LanguageProvider'

interface SendConfirmDialogProps {
  conv: Conversation | null
  /** 待发送内容摘要 */
  text: string
  attachments: readonly File[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}

/** 发送确认（inbox.md §交互补充：AI 辅助开启时，发送前先人工授权） */
export function SendConfirmDialog({ conv, text, attachments, open, onOpenChange, onConfirm }: SendConfirmDialogProps) {
  const { t } = useLanguage()
  if (!conv) return null
  const customer = customerOf(conv)
  const channel = CHANNEL_MAP[conv.channel]
  const presentation = getInboxPresentation(conv)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck size={17} className="text-amber-500" />
            {t('inbox.sendConfirmationManualApproval')}
          </DialogTitle>
          <DialogDescription>{t('inbox.aiModeManualApprovalDescription')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 rounded-lg border border-sand-200 bg-sand-50 p-4">
          <div className="flex items-center justify-between text-body-sm">
            <span className="text-caption text-sand-500">{t('inbox.recipient')}</span>
            <span className="font-medium text-sand-900">
              {displayText(customer.contact.name, presentation?.displayName, t)} · {displayText(customer.company, presentation?.customerCompany, t)}
            </span>
          </div>
          <div className="flex items-center justify-between text-body-sm">
            <span className="text-caption text-sand-500">{t('inbox.channel')}</span>
            <span className="inline-flex items-center gap-1.5 text-sand-800">
              <ChannelIcon channel={conv.channel} size={13} />
              {channel.label} · {displayText(conv.language, presentation?.language, t)}
            </span>
          </div>
          <div>
            <span className="text-caption text-sand-500">{t('inbox.contentSummary')}</span>
            <p className="mt-1 line-clamp-3 rounded-md border border-sand-200 bg-white px-3 py-2 text-caption leading-5 text-sand-700">
              {text || t('inbox.attachmentsOnly')}
            </p>
          </div>
          {attachments.length > 0 && (
            <div>
              <span className="text-caption text-sand-500">{t(attachments.length === 1 ? 'inbox.oneAttachmentHeading' : 'inbox.attachmentHeading', { count: attachments.length })}</span>
              <div className="mt-1 flex flex-col gap-1">
                {attachments.map((file) => (
                  <div
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    className="flex items-center gap-1.5 rounded-md border border-sand-200 bg-white px-3 py-1.5 text-caption text-sand-700"
                  >
                    {file.type.startsWith('image/') ? <Image size={12} /> : <FileText size={12} />}
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <span className="shrink-0 font-mono text-[10px] text-sand-400">{formatAttachmentSize(file.size)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" className="text-sand-600" onClick={() => onOpenChange(false)}>
            {t('inbox.cancel')}
          </Button>
          <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={onConfirm}>
            {t('inbox.confirmSend')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function displayText(
  source: string,
  presentation: LocalizedInboxText | undefined,
  t: ReturnType<typeof useLanguage>['t'],
): string {
  return presentation ? t(presentation.key, presentation.vars) : source
}
