/**
 * 资产卡片封面按媒体真实宽高比选填充模式（content.md §2 补充）：
 * - 'cover'：以宽度为基准填满容器，居中裁切上下——横版或接近容器比例的媒体用它。
 * - 'contain-blur'：以高度为基准完整显示，左右用同一媒体的模糊放大层铺底，避免灰边
 *   （video 平台通用的 letterbox/pillarbox blur backdrop）——明显偏竖版的媒体用它。
 *
 * 阈值：mediaRatio < containerRatio * 0.6 时判定为“特别长”。containerRatio 由调用方传入
 * 的容器实测宽高算出；测量失败（如首次渲染未挂载）时调用方应退回 16:9 近似值。
 */
export type CoverFit = 'cover' | 'contain-blur'

const THRESHOLD_FACTOR = 0.6

export function resolveCoverFit(
  mediaWidth: number,
  mediaHeight: number,
  boxWidth: number,
  boxHeight: number,
): CoverFit {
  if (!Number.isFinite(mediaWidth) || !Number.isFinite(mediaHeight) || mediaWidth <= 0 || mediaHeight <= 0) {
    return 'cover'
  }
  if (!Number.isFinite(boxWidth) || !Number.isFinite(boxHeight) || boxWidth <= 0 || boxHeight <= 0) {
    return 'cover'
  }
  const mediaRatio = mediaWidth / mediaHeight
  const containerRatio = boxWidth / boxHeight
  const threshold = containerRatio * THRESHOLD_FACTOR
  return mediaRatio < threshold ? 'contain-blur' : 'cover'
}
