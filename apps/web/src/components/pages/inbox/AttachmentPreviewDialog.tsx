import { Download, ExternalLink, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLanguage } from '@/i18n/LanguageProvider'
import { attachmentPreviewKind } from './attachment-preview'

export interface PreviewableAttachment {
  name: string
  size: string
  mimeType?: string | undefined
  url?: string | undefined
}

/**
 * 会话附件的站内预览。
 *
 * 原先附件是一个 `<a target="_blank">`，点一下就把人带出产品——在统一回复这种「正在处理一封询盘」
 * 的上下文里，跳走意味着丢掉当前会话的位置和思路，回来还要重新找。改成就地打开，
 * 关掉就回到原来的位置。
 *
 * 渲染口径与内容资产库的预览抽屉一致（图片/视频/PDF）。**不能内联的格式一定要留下载入口**，
 * 否则点开是一个空白框，既看不到也拿不走，比原先直接跳转更糟。
 * 同理，能预览的也保留「新标签页打开」——PDF 要逐页翻、图纸要放大时，浏览器自带的阅读器更好用。
 *
 * 附件地址由服务端以 `Content-Disposition: inline` 签发（inbound-email-api 的 contentDisposition），
 * 所以 img/iframe 能直接渲染而不是触发下载。
 */
export function AttachmentPreviewDialog({
  attachment,
  open,
  onOpenChange,
}: {
  attachment: PreviewableAttachment
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useLanguage()
  const kind = attachmentPreviewKind(attachment)
  const url = attachment.url

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(90vw,1000px)] gap-0 p-0">
        <DialogHeader className="border-b border-sand-200 px-5 py-3.5">
          <DialogTitle className="flex items-center gap-2 text-body-sm font-semibold text-sand-900">
            <FileText size={14} className="shrink-0 text-sand-500" />
            <span className="truncate">{attachment.name}</span>
            <span className="shrink-0 font-mono text-[10px] font-normal text-sand-400">{attachment.size}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="bg-sand-50">
          {!url ? (
            // 地址缺失和「格式不支持」是两回事，分开说：前者是我们没拿到文件，
            // 后者是拿到了但浏览器渲染不了。混成一句话用户没法判断该找谁。
            <PreviewFallback text={t('inbox.attachmentUnavailable')} />
          ) : kind === 'image' ? (
            <img src={url} alt={attachment.name} className="mx-auto block max-h-[70vh] w-full object-contain" />
          ) : kind === 'video' ? (
            <video controls src={url} aria-label={attachment.name} className="block max-h-[70vh] w-full bg-pine-950 object-contain" />
          ) : kind === 'pdf' ? (
            <iframe src={url} title={attachment.name} className="h-[70vh] w-full border-0 bg-white" />
          ) : (
            <PreviewFallback text={t('inbox.attachmentCannotInlinePreview')} />
          )}
        </div>

        {url && (
          <div className="flex items-center justify-end gap-2 border-t border-sand-200 px-5 py-3">
            <Button asChild variant="ghost" size="sm">
              <a href={url} target="_blank" rel="noreferrer">
                <ExternalLink size={13} />
                {t('inbox.attachmentOpenInNewTab')}
              </a>
            </Button>
            <Button asChild variant="secondary" size="sm">
              {/* download 属性让浏览器存盘而不是导航走，配合 inline 签发的地址仍然有效。 */}
              <a href={url} download={attachment.name}>
                <Download size={13} />
                {t('inbox.attachmentDownload')}
              </a>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function PreviewFallback({ text }: { text: string }) {
  return (
    <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 px-6 text-center">
      <FileText size={28} className="text-sand-300" />
      <p className="text-body-sm text-sand-600">{text}</p>
    </div>
  )
}
