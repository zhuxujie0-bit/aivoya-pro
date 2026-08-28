import { useEffect, useState } from 'react'
import { FileText, Image, Loader2, Upload, Video } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAnalyzedProducts } from '@/lib/products/useAnalyzedProducts'
import { composerAssetToFile, listComposerAssets, type ComposerAssetDto } from '@/lib/email/composer-assets-client'

async function fileFromThumbnail(dataUrl: string, filename: string): Promise<File> {
  const response = await fetch(dataUrl)
  const blob = await response.blob()
  return new File([blob], filename.replace(/[^\p{L}\p{N}._-]+/gu, '_'), { type: blob.type || 'image/jpeg', lastModified: Date.now() })
}

export function ComposerAssetPicker({
  open, kind, onClose, onSelect, onPickLocal,
}: {
  open: boolean
  kind?: 'IMAGE' | 'DOCUMENT' | 'VIDEO'
  onClose: () => void
  onSelect: (file: File, asset: ComposerAssetDto) => void
  onPickLocal: () => void
}) {
  const [assets, setAssets] = useState<ComposerAssetDto[]>([])
  const analyzedProducts = useAnalyzedProducts()
  const [library, setLibrary] = useState<'PRODUCT' | 'CONTENT'>('CONTENT')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selecting, setSelecting] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true); setError('')
    void listComposerAssets(kind, library).then((result) => {
      if (cancelled) return
      if (result.ok) setAssets(result.assets)
      else setError(result.error.message)
    }).catch((reason) => !cancelled && setError(reason instanceof Error ? reason.message : '资产加载失败')).finally(() => !cancelled && setLoading(false))
    return () => { cancelled = true }
  }, [open, kind, library])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-pine-950/35 p-4" onClick={onClose}>
      <div className="max-h-[76vh] w-full max-w-2xl overflow-hidden rounded-xl border border-sand-200 bg-white shadow-overlay" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-sand-200 px-5 py-4">
          <div><h3 className="text-body font-semibold text-sand-900">选择邮件附件</h3><p className="text-caption text-sand-500">本地文件或内容资产库 · 最多 5 个附件</p></div>
          <button type="button" onClick={onClose} className="text-sand-500">✕</button>
        </div>
        <div className="flex flex-wrap gap-2 border-b border-sand-200 p-4">
          <Button variant="outline" onClick={() => { onPickLocal(); onClose() }}><Upload size={14} /> 从本地选择</Button>
          <Button variant={library === 'PRODUCT' ? 'default' : 'outline'} onClick={() => setLibrary('PRODUCT')}>产品资料库</Button>
          <Button variant={library === 'CONTENT' ? 'default' : 'outline'} onClick={() => setLibrary('CONTENT')}>内容资产库</Button>
        </div>
        <div className="max-h-[52vh] overflow-y-auto p-4">
          <p className="mb-2 text-caption font-medium text-sand-700">{library === 'PRODUCT' ? '产品资料库' : '内容资产库'}</p>
          {loading ? <p className="flex items-center gap-2 py-8 text-caption text-sand-500"><Loader2 size={14} className="animate-spin" /> 正在加载资产…</p> : null}
          {error ? <p className="py-8 text-caption text-danger">{error}</p> : null}
          {!loading && !error && assets.length === 0 && !(library === 'PRODUCT' && analyzedProducts.some((product) => product.thumbnailDataUrl)) ? <p className="py-8 text-center text-caption text-sand-500">暂无可发送的真实资产</p> : null}
          <div className="grid gap-2 sm:grid-cols-2">
            {library === 'PRODUCT' && (kind === undefined || kind === 'IMAGE') && analyzedProducts.filter((product) => product.thumbnailDataUrl).map((product) => (
              <button
                key={`local-${product.id}`}
                type="button"
                onClick={() => {
                  void fileFromThumbnail(product.thumbnailDataUrl!, `${product.productName}.jpg`).then((file) => {
                    onSelect(file, {
                      source: 'PRODUCT_FILE', id: `local:${product.id}`, workflowRunId: null,
                      productId: product.id, productName: product.productName, filename: file.name,
                      mimeType: file.type, kind: 'IMAGE', size: file.size, sha256: '', locale: null,
                      status: 'READY', createdAt: product.analyzedAt, contentPath: '',
                    })
                    onClose()
                  }).catch((reason) => setError(reason instanceof Error ? reason.message : '产品封面读取失败'))
                }}
                className="flex min-w-0 items-center gap-3 rounded-lg border border-sand-200 p-3 text-left hover:border-pine-400 hover:bg-pine-50/30"
              >
                <img src={product.thumbnailDataUrl} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                <span className="min-w-0"><span className="block truncate text-body-sm font-medium text-sand-800">{product.productName}</span><span className="text-caption text-sand-500">产品封面 · 浏览器缓存图片</span></span>
              </button>
            ))}
            {assets.map((asset) => (
              <button
                key={asset.id}
                type="button"
                disabled={selecting !== null}
                onClick={() => {
                  setSelecting(asset.id)
                  void composerAssetToFile(asset).then((file) => { onSelect(file, asset); onClose() }).catch((reason) => setError(reason instanceof Error ? reason.message : '资产读取失败')).finally(() => setSelecting(null))
                }}
                className="flex min-w-0 items-center gap-3 rounded-lg border border-sand-200 p-3 text-left hover:border-pine-400 hover:bg-pine-50/30 disabled:opacity-50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-sand-100 text-pine-700">
                  {selecting === asset.id ? <Loader2 size={16} className="animate-spin" /> : asset.kind === 'IMAGE' ? <Image size={16} /> : asset.kind === 'VIDEO' ? <Video size={16} /> : <FileText size={16} />}
                </span>
                <span className="min-w-0 flex-1"><span className="block truncate text-body-sm font-medium text-sand-800">{asset.filename}</span><span className="text-caption text-sand-500">{asset.locale ?? '通用'} · {(asset.size / 1024 / 1024).toFixed(1)}MB · {asset.status === 'UNASSOCIATED' ? '未绑定产品（人工选择）' : '产品资产'}</span></span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
