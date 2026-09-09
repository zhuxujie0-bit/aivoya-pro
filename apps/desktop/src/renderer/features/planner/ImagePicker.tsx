import type { SearchImage } from '@aivoya/contracts'
import { ImagePlus, LoaderCircle, X } from 'lucide-react'
import { useState } from 'react'
import type { AivoyaDesktopBridge } from '../../../shared/ipc.js'
import { useT } from '../../i18n/use-locale.js'

export type DisplayImage = SearchImage & { readonly thumbnailDataUrl?: string }

export function ImagePicker({
  bridge,
  taskId,
  images,
  onChange,
}: {
  readonly bridge: AivoyaDesktopBridge
  readonly taskId: string
  readonly images: readonly DisplayImage[]
  readonly onChange: (images: DisplayImage[]) => void
}) {
  const t = useT()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()

  async function pick() {
    setPending(true)
    setError(undefined)
    try {
      const imported = await bridge.images.pick({ taskId, existingCount: images.length })
      onChange([...images, ...imported])
    } catch {
      setError(t('ip.invalid'))
    } finally {
      setPending(false)
    }
  }

  async function remove(image: DisplayImage) {
    await bridge.images.delete({ taskId, localAssetId: image.localAssetId })
    onChange(images.filter(({ localAssetId }) => localAssetId !== image.localAssetId))
  }

  return <div className="image-picker">
    <button type="button" className="image-action" disabled={pending || images.length >= 5} onClick={() => void pick()}>
      {pending ? <LoaderCircle className="spin" /> : <ImagePlus />} {pending ? t('ip.uploading') : t('ip.upload')}
    </button>
    {images.length > 0 && <div className="image-grid">{images.map((image) => <figure key={image.localAssetId}>
      {image.thumbnailDataUrl ? <img src={image.thumbnailDataUrl} alt={t('ip.uploadedAlt')} /> : <div />}
      <figcaption>{Math.ceil(image.size / 1024)} KB · {image.sha256.slice(0, 8)}</figcaption>
      <button type="button" aria-label={t('ip.remove')} onClick={() => void remove(image)}><X /></button>
    </figure>)}</div>}
    {error && <small className="image-error">{error}</small>}
  </div>
}
