import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useLanguage } from '@/i18n/LanguageProvider'

interface ContentImageLightboxProps {
  src: string
  alt: string
  onClose: () => void
}

/** 内容资产图片的统一放大预览层；交互与产品资料图片预览保持一致。 */
export function ContentImageLightbox({ src, alt, onClose }: ContentImageLightboxProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const { t } = useLanguage()

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    dialogRef.current?.focus()
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('content.imagePreview')}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <img
        src={src}
        alt={alt}
        className="max-h-[90vh] max-w-[90vw] cursor-zoom-in rounded-md object-contain"
        onClick={(event) => event.stopPropagation()}
      />
    </div>,
    document.body,
  )
}
