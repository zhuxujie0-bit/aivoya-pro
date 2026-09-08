import { AlertTriangle, Image as ImageIcon, LoaderCircle } from 'lucide-react'
import { useLanguage } from '@/i18n/LanguageProvider'
import { cn } from '@/lib/utils'

/**
 * AI 生成的产品头像 / 档案封面图状态。
 * 'ready' 才有 url；'pending'/'failed' 都不带图，交给对应状态渲染。
 */
export type GeneratedImageState =
  | { readonly status: 'ready'; readonly url: string }
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }

export interface ProductGeneratedImageProps {
  /**
   * undefined：服务端没有返回可用状态（例如尚未生成、接口读取失败）——展示中性占位。
   */
  image?: GeneratedImageState
  /** avatar：小尺寸方形，贴在标题旁；cover：卡片/详情头部的大图区域。 */
  variant: 'avatar' | 'cover'
  /** 用于 alt 文案与 title 提示，不用于兜底占位文字（占位态一律用图标，不显示产品名首字之类的伪内容）。 */
  productName: string
  /** 仅 variant="avatar" 时生效，默认 56px；cover 由外层容器控制尺寸。 */
  size?: number
  className?: string
}

const AVATAR_ICON_SIZE = 18
const COVER_ICON_SIZE = 22

/** 产品头像 / 档案封面图：统一状态语汇（生成中 / 生成失败 / 中性占位），绝不用占位假图顶替。 */
export function ProductGeneratedImage({ image, variant, productName, size, className }: ProductGeneratedImageProps) {
  const { t } = useLanguage()
  const iconSize = variant === 'avatar' ? AVATAR_ICON_SIZE : COVER_ICON_SIZE
  const dimensionStyle = variant === 'avatar' ? { width: size ?? 56, height: size ?? 56 } : undefined
  const baseClassName = cn(
    'relative flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-sand-200 bg-sand-50',
    variant === 'cover' && 'aspect-[16/9] w-full',
    className,
  )

  if (image?.status === 'ready') {
    return (
      <div className={baseClassName} style={dimensionStyle}>
        <img
          src={image.url}
          alt={t(variant === 'avatar' ? 'products.productAvatarAlt' : 'products.productCoverAlt', { product: productName })}
          className="h-full w-full object-cover"
        />
      </div>
    )
  }

  if (image?.status === 'pending') {
    return (
      <div className={cn(baseClassName, 'flex-col gap-1 text-sand-400')} style={dimensionStyle}>
        <LoaderCircle size={iconSize} className="animate-spin" aria-hidden />
        {variant === 'cover' && <span className="text-[10px]">{t('products.generating')}</span>}
      </div>
    )
  }

  if (image?.status === 'failed') {
    return (
      <div
        className={cn(baseClassName, 'flex-col gap-1 text-sand-400')}
        style={dimensionStyle}
        title={t(variant === 'avatar' ? 'products.avatarGenerationFailed' : 'products.coverGenerationFailed')}
      >
        <AlertTriangle size={iconSize} aria-hidden />
        {variant === 'cover' && <span className="text-[10px]">{t('products.generationFailed')}</span>}
      </div>
    )
  }

  // image 为 undefined：展示中性占位——不暗示"进行中"也不暗示"失败"。
  return (
    <div className={cn(baseClassName, 'text-sand-300')} style={dimensionStyle}>
      <ImageIcon size={iconSize} aria-hidden />
    </div>
  )
}
