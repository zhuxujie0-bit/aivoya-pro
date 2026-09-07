import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Archive, Download, FileText, Loader2, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ChannelIcon } from '@/components/shared'
import { CHANNEL_MAP } from '@/data/mock'
import { AssetClientError, createAssetClient } from '@/lib/assets/client'
import { ContentImageLightbox } from './ContentImageLightbox'
import { TYPE_LABEL, type ContentAsset } from './data'

/**
 * mapCanonicalAsset 已经把语言统一成中文名，这里不再二次转换——曾经有三份各自
 * 为政的 displayLanguage，改了映射函数界面照旧是代码，因为下游又转回去了。
 */
const ASSET_STATUS_LABEL: Record<string, string> = {
  DRAFT: '草稿',
  PENDING_REVIEW: '待审核',
  APPROVED: '已通过',
  ARCHIVED: '已归档',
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
  | { status: 'error'; assetId: string; message: string }

interface LightboxState {
  assetId: string
  src: string
}

interface AssetPreviewDrawerProps {
  asset: ContentAsset | null
  onClose: () => void
  onToast: (msg: string) => void
  onRename?: (asset: ContentAsset, newTitle: string) => void
  onArchive?: (asset: ContentAsset) => void
  onRestore?: (asset: ContentAsset) => void
  assetClient?: Pick<ReturnType<typeof createAssetClient>, 'getAssetDownload'>
  onDownload?: (asset: ContentAsset) => void
  productNames?: Readonly<Record<string, string>>
}

export function AssetPreviewDrawer({
  asset,
  onClose,
  onArchive,
  onRestore,
  assetClient: injectedClient,
  onDownload,
  productNames = {},
}: AssetPreviewDrawerProps) {
  const ownClient = useMemo(() => createAssetClient(), [])
  const assetClient = injectedClient ?? ownClient
  const [download, setDownload] = useState<DownloadState>({ status: 'idle' })
  const [lightbox, setLightbox] = useState<LightboxState | null>(null)
  const canonicalBinary = Boolean(asset?.assetKind && asset.assetKind !== 'COPY' && asset.mimeType)
  const archived = asset?.assetStatus === 'ARCHIVED'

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
      if (!controller.signal.aborted) setDownload({ status: 'error', assetId: asset.id, message: downloadError(error) })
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
                <span className="rounded bg-sand-100 px-1.5 py-0.5 text-[10px] font-medium text-sand-600">{TYPE_LABEL[asset.type]}</span>
                {asset.title}
              </SheetTitle>
              <SheetDescription className="sr-only">内容资产预览与生命周期操作</SheetDescription>
            </SheetHeader>

            <div className="flex-1 space-y-4 px-6 py-5">
              <section className="overflow-hidden rounded-lg border border-sand-200 bg-white">
                {asset.assetKind === 'COPY' || asset.type === 'copy' ? (
                  <div className="space-y-2.5 px-6 py-5">
                    {(asset.previewLines ?? []).map((line) => <p key={line} className="text-body leading-relaxed text-sand-800">{line}</p>)}
                  </div>
                ) : archived ? (
                  <PreviewMessage icon={Archive} text="已归档资产不可预览或下载" />
                ) : visibleDownload.status === 'loading' ? (
                  <PreviewMessage icon={Loader2} text="正在获取安全预览地址…" spin />
                ) : visibleDownload.status === 'error' ? (
                  <div role="alert"><PreviewMessage icon={AlertCircle} text={visibleDownload.message} /></div>
                ) : visibleDownload.status === 'ready' ? (
                  <CanonicalPreview asset={asset} previewUrl={visibleDownload.previewUrl} onImageZoom={(src) => setLightbox({ assetId: asset.id, src })} />
                ) : (
                  <PreviewMessage icon={FileText} text="该资产暂无可预览文件" />
                )}
              </section>

              <section className="rounded-lg border border-sand-200 bg-white px-5 py-4">
                <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-body-sm md:grid-cols-3">
                  <Metadata label="渠道">
                    {asset.channel === 'general' ? '通用' : <span className="inline-flex items-center gap-1.5"><ChannelIcon channel={asset.channel} size={13} />{CHANNEL_MAP[asset.channel].label}</span>}
                  </Metadata>
                  <Metadata label="目标市场">{asset.market}</Metadata>
                  <Metadata label="语言">{asset.language}</Metadata>
                  <Metadata label="关联产品">{asset.productId ? productNames[asset.productId] ?? '未知产品' : '未关联产品'}</Metadata>
                  <Metadata label="创建时间">{asset.created}</Metadata>
                  {asset.assetStatus && <Metadata label="资产状态">{ASSET_STATUS_LABEL[asset.assetStatus] ?? '未知状态'}</Metadata>}
                </div>
              </section>
            </div>

            <div className="sticky bottom-0 flex items-center gap-2 border-t border-sand-200 bg-white px-6 py-4">
              {visibleDownload.status === 'ready' && (
                <a href={visibleDownload.downloadUrl} target="_blank" rel="noreferrer" onClick={() => onDownload?.(asset)} className="inline-flex h-9 items-center rounded-md border border-sand-300 px-3 text-body-sm text-pine-700">
                  <Download size={14} className="mr-1.5" />下载文件
                </a>
              )}
              {archived ? (
                asset.archiveRestoreKnown ? (
                  <Button variant="ghost" className="text-pine-700" onClick={() => { closeDrawer(); onRestore?.(asset) }}>
                    <RotateCcw size={14} className="mr-1.5" />恢复
                  </Button>
                ) : (
                  <Button variant="ghost" disabled aria-label="无法恢复">历史状态未知，无法恢复</Button>
                )
              ) : onArchive ? (
                <Button variant="ghost" className="text-sand-500" onClick={() => { closeDrawer(); onArchive(asset) }}>
                  <Archive size={14} className="mr-1.5" />归档
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </SheetContent>
      {asset && lightbox?.assetId === asset.id && <ContentImageLightbox src={lightbox.src} alt={asset.title} onClose={() => setLightbox(null)} />}
    </Sheet>
  )
}
function CanonicalPreview({ asset, previewUrl, onImageZoom }: { asset: ContentAsset; previewUrl: string; onImageZoom: (src: string) => void }) {
  if (asset.mimeType?.startsWith('image/')) {
    const src = asset.cover ?? previewUrl
    return (
      <button
        type="button"
        aria-label={`放大预览 ${asset.title}`}
        className="block w-full cursor-zoom-in"
        onClick={() => onImageZoom(src)}
      >
        <img src={src} alt={asset.title} className="max-h-[90vh] w-full cursor-zoom-in object-contain" />
      </button>
    )
  }
  if (asset.mimeType?.startsWith('video/')) {
    return <video controls src={previewUrl} aria-label={asset.title} className="block max-h-[min(70vh,720px)] w-full bg-pine-950 object-contain" />
  }
  if (asset.mimeType === 'application/pdf') return <iframe src={previewUrl} title={asset.title} className="h-[min(70vh,720px)] w-full border-0" />
  return <PreviewMessage icon={FileText} text="该文件无法内联预览，请使用下载文件" />
}

function PreviewMessage({ icon: Icon, text, spin = false }: { icon: typeof FileText; text: string; spin?: boolean }) {
  return <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 bg-sand-50 px-6 text-center"><Icon size={28} className={spin ? 'animate-spin text-sand-400' : 'text-sand-300'} /><p className="text-body-sm text-sand-600">{text}</p></div>
}

function Metadata({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><p className="text-caption text-sand-500">{label}</p><div className="mt-0.5 text-sand-800">{children}</div></div>
}

function downloadError(error: unknown): string {
  if (error instanceof AssetClientError) {
    if (error.status === 403) return '没有下载权限'
    if (error.status === 404) return '文件不存在'
    return error.message
  }
  return error instanceof Error ? error.message : '预览地址获取失败'
}
