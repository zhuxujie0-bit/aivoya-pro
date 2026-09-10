import { useState } from 'react'

/**
 * 候选企业头像：有发现配图就用产品图，没有就回落彩色首字母。
 *
 * 以图搜客户命中的产品图在采集时已被主进程抓成本地 JPEG，文件名固定是
 * `<candidateId>.jpg`，所以这里直接拼地址即可，不需要额外的 IPC 或存在性探测。
 * 关键词与地图搜索的候选本来就没有配图，那个地址会 404，onError 回落首字母——
 * 「没有图」是常态而不是错误。
 *
 * 抽成共用组件的原因：实时结果面板和线索池此前各写了一套头像，
 * 只给其中一处加图片就会出现「结果列表有图、线索池没图」。
 */
export function CandidateAvatar({
  candidateId,
  displayName,
  className,
  fallbackColor,
}: {
  readonly candidateId: string
  readonly displayName: string
  readonly className: string
  /** 首字母回落时的底色；不给就用样式表里的默认色。 */
  readonly fallbackColor?: string
}) {
  const [failed, setFailed] = useState(false)
  const letter = displayName.trim().charAt(0).toUpperCase() || '·'

  if (failed) {
    return <span
      className={className}
      aria-hidden="true"
      {...(fallbackColor ? { style: { background: fallbackColor } } : {})}
    >{letter}</span>
  }
  return <img
    className={`${className} candidate-avatar-image`}
    src={`media://thumbnail/${candidateId}.jpg`}
    alt=""
    aria-hidden="true"
    onError={() => setFailed(true)}
  />
}
