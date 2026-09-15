import { useEffect, useState } from 'react'
import { AlertTriangle, Image as ImageIcon } from 'lucide-react'
import { useLanguage } from '@/i18n/LanguageProvider'
import { cn } from '@/lib/utils'
import { ProgressRing } from './ProgressRing'
import type { GeneratedImageState } from './profile-image-state'
import {
  PROGRESS_TICK_MS, resolveProfileImageProgress, splitElapsed,
} from './image-progress'
import { displayPercent } from './parse-progress'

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
  /**
   * compact：容器很小（详情页档案头那个 96–144px 宽的缩略图位，16:9 算下来只有 54–81px 高）——
   * 环缩小、下方文案去掉，否则会顶出框。环心的时长仍然保留，那是这里真正的信息。
   */
  density?: 'compact' | 'comfortable'
  className?: string
}

const AVATAR_ICON_SIZE = 18
const COVER_ICON_SIZE = 22
/** 封面区的环：大到能在环心放下一行时长，又不至于压满整个占位区。 */
const COVER_RING_SIZE = 52
const COVER_RING_SIZE_COMPACT = 36
/** 头像位的环占方块的比例。环心放不下文字，所以只靠填充度表达进度。 */
const AVATAR_RING_RATIO = 0.62

/**
 * 生成中每 400ms 重算一次环的位置。
 *
 * 只在真的有东西在生成时才起定时器——列表页十几张卡片里通常只有刚上传的那一张在 pending，
 * 其余的这个 hook 不会产生任何定时器。
 *
 * 返回的是"现在几点"，环的位置由它和服务端 `startedAt` 算出来（纯函数）。
 * 不在组件里累加状态：环的位置只由服务端说的开始时刻决定，与组件何时挂载无关，
 * 于是切页面回来、刷新、换一张卡看，同一次生成给出的位置都一致。
 */
function useTickWhile(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    // 不在这里先同步 setNow 一次：首帧的 useState 初值已经是当下，
    // 后续状态切换最多让环晚 400ms 对齐一次，而同步 setState 会触发一次级联渲染。
    const timer = window.setInterval(() => { setNow(Date.now()) }, PROGRESS_TICK_MS)
    return () => { window.clearInterval(timer) }
  }, [active])
  return now
}

/** 产品头像 / 档案封面图：统一状态语汇（生成中 / 生成失败 / 中性占位），绝不用占位假图顶替。 */
export function ProductGeneratedImage({
  image, variant, productName, size, density = 'comfortable', className,
}: ProductGeneratedImageProps) {
  const { t } = useLanguage()
  const pending = image?.status === 'pending'
  const now = useTickWhile(pending)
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
    const { percent, elapsedMs, stale } = resolveProfileImageProgress(image.startedAt, now)
    const ringLabel = t(
      variant === 'avatar' ? 'products.generatingAvatarLabel' : 'products.generatingCoverLabel',
      { product: productName },
    )
    const elapsed = elapsedMs === undefined ? undefined : splitElapsed(elapsedMs)
    /** 「生成中 · 6 秒」。秒数是这里唯一有真实来源的量，所以它一直在，只是不在环心。 */
    const statusText = elapsed === undefined
      ? t('products.generating')
      : elapsed.minutes > 0
        ? t('products.generatingElapsedMinutes', { minutes: elapsed.minutes, seconds: elapsed.seconds })
        : t('products.generatingElapsedSeconds', { seconds: elapsed.seconds })

    if (variant === 'avatar') {
      // 环心放不下文字，状态挂在 title 上——鼠标停一下仍能读到那个真实秒数。
      return (
        <div
          className={cn(baseClassName, 'text-sand-400')}
          style={dimensionStyle}
          title={statusText}
        >
          <ProgressRing
            percent={percent}
            size={Math.round((size ?? 56) * AVATAR_RING_RATIO)}
            strokeWidth={3}
            tone={stale ? 'stale' : 'active'}
            label={ringLabel}
          />
        </div>
      )
    }

    const compact = density === 'compact'
    /*
      compact 下不画下方文案：容器只有 54–81px 高，环加一行字会顶出框。
      秒数没有丢，由 title 兜底，鼠标停一下就能读到。
    */
    const coverTitle = stale ? t('products.generationStalledHint') : statusText

    return (
      <div
        className={cn(baseClassName, 'flex-col text-sand-500', !compact && 'gap-1.5')}
        style={dimensionStyle}
        title={coverTitle}
      >
        <ProgressRing
          percent={percent}
          size={compact ? COVER_RING_SIZE_COMPACT : COVER_RING_SIZE}
          strokeWidth={compact ? 3 : 4}
          tone={stale ? 'stale' : 'active'}
          label={ringLabel}
        >
          {/*
            环心放的是**环自己的填充度**，和那圈弧严格同一个数。

            这里一开始放的是已等待秒数（`6s`），想法是"不给假完成度"。真机验收当场推翻了：
            铭哥把 `6s` 读成了 **6%**——环心那个位置的视觉约定就是百分比，`s` 那个单位
            小到根本不会被注意到。结果是数字和弧长对不上，看着像坏了，
            **比给一个百分比更糟**。

            所以改成两者合一。代价是这个百分比不是完成度（出图接口不上报完成度，
            它表示的是"已等待时长相对于典型耗时"），但它**没有骗人说自己是完成度**：
            下面那行写的是「生成中 · 6 秒」，真实的量在那里，而且是用户真正会读的形式。
          */}
          {percent === undefined ? null : (
            <span className={cn('tabular-nums text-sand-500', compact ? 'text-[9px]' : 'text-[10px]')}>
              {displayPercent(percent)}%
            </span>
          )}
        </ProgressRing>
        {compact ? null : (
          <span className={cn('text-[10px]', stale && 'text-amber-600')}>
            {stale ? t('products.generationStalled') : statusText}
          </span>
        )}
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
