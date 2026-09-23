import { getCanonicalAssetPresentation } from './mapCanonicalAsset'
import { useEffect, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { AlertCircle, Archive, Download, FileText, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ChannelIcon } from '@/components/shared'
import { CHANNEL_MAP } from '@/data/mock'
import { AssetClientError, createAssetClient } from '@/lib/assets/client'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'
import { ContentImageLightbox } from './ContentImageLightbox'
import { TYPE_LABEL, type ContentAsset } from './data'

/**
 * mapCanonicalAsset 已经把语言统一成中文名，这里不再二次转换——曾经有三份各自
 * 为政的 displayLanguage，改了映射函数界面照旧是代码，因为下游又转回去了。
 */
const ASSET_STATUS_LABEL_KEYS: Record<string, TranslationKey> = {
  DRAFT: 'content.statusDraft',
  PENDING_REVIEW: 'content.statusPendingReview',
  APPROVED: 'content.statusApproved',
  ARCHIVED: 'content.statusArchived',
}

const TYPE_LABEL_KEYS: Record<ContentAsset['type'], TranslationKey> = {
  copy: 'content.assetTypeCopy',
  image: 'content.assetTypeImage',
  poster: 'content.assetTypePoster',
  video: 'content.assetTypeVideo',
  dh: 'content.assetTypeDigitalHuman',
  document: 'content.assetTypeDocument',
}

type DownloadState =
  | { status: 'idle' }
  /**
   * previewUrl 用 disposition=inline 签发，喂给 img/video/iframe src——响应头是
   * Content-Disposition: inline，浏览器才会内联渲染而不是把导航当成下载。
   * downloadUrl 用 disposition=attachment 单独签发，只挂在显式的“下载文件”按钮上。
   * 两者绝不能共用同一个签名 URL，否则要么预览变下载，要么下载按钮变预览。
   */
  | { status: 'ready'; assetId: string; previewUrl: string; downloadUrl: string }
  | { status: 'error'; assetId: string; error: unknown }

interface LightboxState {
  assetId: string
  src: string
}

interface AssetPreviewDrawerProps {
  asset: ContentAsset | null
  onClose: () => void
  onToast: (msg: string) => void
  onRename?: (asset: ContentAsset, newTitle: string) => void
  onRestore?: (asset: ContentAsset) => void
  assetClient?: Pick<ReturnType<typeof createAssetClient>, 'getAssetDownload'>
  onDownload?: (asset: ContentAsset) => void
  productNames?: Readonly<Record<string, string>>
}

export function AssetPreviewDrawer({
  asset,
  onClose,
  onRestore,
  assetClient: injectedClient,
  onDownload,
  productNames = {},
}: AssetPreviewDrawerProps) {
  const { t } = useLanguage()
  const presentation = asset ? getCanonicalAssetPresentation(asset) : undefined
  const ownClient = useMemo(() => createAssetClient(), [])
  const assetClient = injectedClient ?? ownClient
  const [download, setDownload] = useState<DownloadState>({ status: 'idle' })
  const [lightbox, setLightbox] = useState<LightboxState | null>(null)
  const canonicalBinary = Boolean(asset?.assetKind && asset.assetKind !== 'COPY' && asset.mimeType)
  const archived = asset?.assetStatus === 'ARCHIVED'
  const channelDefinition = asset?.channel && asset.channel !== 'general' ? CHANNEL_MAP[asset.channel] : undefined

  const closeDrawer = () => {
    setLightbox(null)
    onClose()
  }

  useEffect(() => {
    if (!asset || !canonicalBinary || archived) return
    const controller = new AbortController()
    void Promise.all([
      assetClient.getAssetDownload(asset.id, controller.signal, 'inline'),
      assetClient.getAssetDownload(asset.id, controller.signal, 'attachment'),
    ]).then(([preview, downloadable]) => {
      if (!controller.signal.aborted) {
        setDownload({ status: 'ready', assetId: asset.id, previewUrl: preview.url, downloadUrl: downloadable.url })
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setDownload({ status: 'error', assetId: asset.id, error })
    })
    return () => controller.abort()
  }, [archived, asset, assetClient, canonicalBinary])
  const visibleDownload: DownloadState | { status: 'loading' } = canonicalBinary && asset
    && (!('assetId' in download) || download.assetId !== asset.id)
    ? { status: 'loading' }
    : download

  return (
    <Sheet open={asset !== null} onOpenChange={(open) => !open && closeDrawer()}>
      <SheetContent side="right" data-lenis-prevent className="w-full overflow-y-auto bg-sand-50 p-0 sm:max-w-[720px]">
        {asset && (
          <div className="flex min-h-full flex-col">
            <SheetHeader className="border-b border-sand-200 bg-white px-6 py-4">
              <SheetTitle className="flex items-center gap-2 text-h3 text-sand-900">
                <span className="rounded bg-sand-100 px-1.5 py-0.5 text-[10px] font-medium text-sand-600">{assetTypeLabel(asset.type, t)}</span>
                {asset.title}
              </SheetTitle>
              <SheetDescription className="sr-only">{t('content.assetPreviewDescription')}</SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-4 px-6 py-5">
              <section className="overflow-hidden rounded-lg border border-sand-200 bg-white">
                {asset.assetKind === 'COPY' || asset.type === 'copy' ? (
                  <div className="space-y-2.5 px-6 py-5">
                    {(asset.previewLines ?? []).map((line) => <p key={line} className="text-body leading-relaxed text-sand-800">{line}</p>)}
                  </div>
                ) : archived ? (
                  <PreviewMessage icon={Archive} text={t('content.archivedUnavailable')} />
                ) : visibleDownload.status === 'loading' ? (
                  // 等签名地址的这一轮往返里，图片类资产直接先显示卡片上已缓存的缩略图，
                  // 而不是一个转圈——用户点开的那一刻就能看到内容，原图随后无缝换上。
                  asset.mimeType?.startsWith('image/') && asset.cover
                    ? <img src={asset.cover} alt={asset.title} className="max-h-[90vh] w-full object-contain" />
                    : <PreviewMessage icon={Loader2} text={t('content.loadingSecurePreview')} spin />
                ) : visibleDownload.status === 'error' ? (
                  <div role="alert"><PreviewMessage icon={AlertCircle} text={downloadError(visibleDownload.error, t)} /></div>
                ) : visibleDownload.status === 'ready' ? (
                  <CanonicalPreview asset={asset} previewUrl={visibleDownload.previewUrl} onImageZoom={(src) => setLightbox({ assetId: asset.id, src })} />
                ) : (
                  <PreviewMessage icon={FileText} text={t('content.noPreviewFile')} />
                )}
              </section>

              <section className="rounded-lg border border-sand-200 bg-white px-5 py-4">
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-body-sm md:grid-cols-3">
                  <Metadata label={t('content.channel')}>
                    {asset.channel === 'general'
                      ? t('content.general')
                      : channelDefinition
                        ? <span className="inline-flex items-center gap-1.5"><ChannelIcon channel={asset.channel} size={13} />{channelDefinition.label}</span>
                        : asset.channel}
                  </Metadata>
                  <Metadata label={t('content.targetMarket')}>{asset.market}</Metadata>
                  <Metadata label={t('content.language')}>{presentation?.language ? t(presentation.language) : asset.language}</Metadata>
                  <Metadata label={t('content.relatedProduct')}>{asset.productId ? productNames[asset.productId] ?? t('content.unknownProduct') : t('content.unlinkedProduct')}</Metadata>
                  <Metadata label={t('content.createdAt')}>{asset.created}</Metadata>
                  {asset.assetStatus && <Metadata label={t('content.assetStatus')}>{assetStatusLabel(asset.assetStatus, t)}</Metadata>}
                </div>
              </section>
            </div>

            <div className="sticky bottom-0 flex items-center gap-2 border-t border-sand-200 bg-white px-6 py-4">
              {visibleDownload.status === 'ready' && (
                <a href={visibleDownload.downloadUrl} target="_blank" rel="noreferrer" onClick={() => onDownload?.(asset)} className="inline-flex h-9 items-center rounded-md border border-sand-300 px-3 text-body-sm text-pine-700">
                  <Download size={14} className="mr-1.5" />{t('content.downloadFile')}
                </a>
              )}
              {/*
                这里曾经还有一个「归档」按钮。第二轮已经把「已归档」视图整个从前台收起——
                归档之后用户没有任何入口能再看到它，等于东西凭空消失。按钮撤掉，
                archiveAsset 后端能力和卡片 hover 遮罩上的归档动作都不动。
              */}
              {archived && (
                asset.archiveRestoreKnown ? (
                  <Button variant="ghost" className="text-pine-700" onClick={() => { closeDrawer(); onRestore?.(asset) }}>
                    <RotateCcw size={14} className="mr-1.5" />{t('content.restore')}
                  </Button>
                ) : (
                  <Button variant="ghost" disabled aria-label={t('content.cannotRestore')}>{t('content.unknownHistoryCannotRestore')}</Button>
                )
              )}
            </div>
          </div>
        )}
      </SheetContent>
      {asset && lightbox?.assetId === asset.id && <ContentImageLightbox src={lightbox.src} alt={asset.title} onClose={() => setLightbox(null)} />}
    </Sheet>
  )
}
function CanonicalPreview({ asset, previewUrl, onImageZoom }: { asset: ContentAsset; previewUrl: string; onImageZoom: (src: string) => void }) {
  const { t } = useLanguage()
  if (asset.mimeType?.startsWith('image/')) {
    // 抽屉与放大都用原图（inline 签名地址）——asset.cover 现在是 480px 缩略图，只配给卡片用。
    return (
      <button
        type="button"
        aria-label={t('content.zoomPreview', { title: asset.title })}
        className="block w-full cursor-zoom-in"
        onClick={() => onImageZoom(previewUrl)}
      >
        <ProgressiveImage full={previewUrl} placeholder={asset.cover} alt={asset.title} className="max-h-[90vh] w-full cursor-zoom-in object-contain" />
      </button>
    )
  }
  if (asset.mimeType?.startsWith('video/')) {
    return <video controls src={previewUrl} aria-label={asset.title} className="block max-h-[min(70vh,720px)] w-full bg-pine-950 object-contain" />
  }
  if (asset.mimeType === 'application/pdf') return <iframe src={previewUrl} title={asset.title} className="h-[min(70vh,720px)] w-full border-0" />
  return <PreviewMessage icon={FileText} text={t('content.cannotInlinePreview')} />
}

/**
 * 先显示缩略图、原图到了再换上（业内的 LQIP / 渐进加载做法）。
 *
 * 生成海报原图一张 1–2 MB，直接放原图时它会从上往下一行行地慢慢画出来（铭哥真机反馈）。
 * 缩略图在卡片上已经加载过、浏览器有缓存，所以抽屉一打开就有完整的画面；
 * 原图在后台下载（display:none 的 img 照样会发请求），加载完成后无缝替换。
 */
function ProgressiveImage({ full, placeholder, alt, className }: {
  full: string
  placeholder: string | undefined
  alt: string
  className: string
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const showPlaceholder = Boolean(placeholder) && loadedSrc !== full
  return (
    <>
      {showPlaceholder && <img src={placeholder} alt="" aria-hidden="true" className={className} />}
      <img
        src={full}
        alt={alt}
        onLoad={() => setLoadedSrc(full)}
        className={cn(className, showPlaceholder && 'hidden')}
      />
    </>
  )
}

function PreviewMessage({ icon: Icon, text, spin = false }: { icon: typeof FileText; text: string; spin?: boolean }) {
  return <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 bg-sand-50 px-6 text-center"><Icon size={28} className={spin ? 'animate-spin text-sand-400' : 'text-sand-300'} /><p className="text-body-sm text-sand-600">{text}</p></div>
}

function Metadata({ label, children }: { label: string; children: React.ReactNode }) {
  // 有标题没有值时，这一格看起来像渲染丢了（「目标市场」下面直接贴着「语言」）。
  // 空值就明说是空，不要留白。
  const empty = children === null || children === undefined || children === '' || children === false
  return (
    <div>
      <p className="text-caption text-sand-500">{label}</p>
      <div className={empty ? 'mt-0.5 text-sand-400' : 'mt-0.5 text-sand-800'}>{empty ? '—' : children}</div>
    </div>
  )
}

function downloadError(error: unknown, t: (key: TranslationKey) => string): string {
  if (error instanceof AssetClientError) {
    if (error.status === 403) return t('content.noDownloadPermission')
    if (error.status === 404) return t('content.fileNotFound')
    return error.message
  }
  return error instanceof Error ? error.message : t('content.previewUrlFailed')
}

function assetTypeLabel(type: ContentAsset['type'], t: (key: TranslationKey) => string): string {
  const key = Object.hasOwn(TYPE_LABEL_KEYS, type) ? TYPE_LABEL_KEYS[type] : undefined
  return key ? t(key) : (Object.hasOwn(TYPE_LABEL, type) ? TYPE_LABEL[type] : String(type))
}

function assetStatusLabel(status: string, t: (key: TranslationKey) => string): string {
  const key = Object.hasOwn(ASSET_STATUS_LABEL_KEYS, status) ? ASSET_STATUS_LABEL_KEYS[status] : undefined
  return key ? t(key) : status
}
