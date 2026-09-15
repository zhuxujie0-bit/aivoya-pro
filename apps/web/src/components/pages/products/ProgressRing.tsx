import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'
import { PROGRESS_TICK_MS } from './image-progress'

/**
 * 环形进度。用在「产品视觉素材正在生成」这一处。
 *
 * 为什么是环不是条：这个位置是一张图的占位区（方形头像 / 16:9 封面），
 * 横条会把本来就窄的占位区再切一刀，而环和占位区的形状是同构的——它填满的过程
 * 正好对应"这块地方即将出现一张图"。
 *
 * `percent` 为 undefined 时退回**不定态**：只转不填。
 * 这是刻意留的退路——服务端没给出开始时刻（旧版本、或字段读取失败）时，
 * 我们对"跑了多久"一无所知，那就不假装知道。
 */

export interface ProgressRingProps {
  /** 0–100。undefined = 不定态（只转不填）。 */
  percent?: number
  /** 环的外径（px）。 */
  size: number
  /** 环的线宽（px）。 */
  strokeWidth?: number
  /** stale：已超出合理时长，多半卡住了——换成告警色并停住。 */
  tone?: 'active' | 'stale'
  /** 环心内容。塞不下就别传（小尺寸的头像位就是这种情况）。 */
  children?: ReactNode
  /** 无障碍标签：环本身没有文字时，读屏要能说出它在做什么。 */
  label: string
  className?: string
}

/** 不定态时那段弧占整圈的比例。四分之一圈是 spinner 的通行画法，转起来最容易被识别为"忙"。 */
const INDETERMINATE_ARC = 0.25

export function ProgressRing({
  percent, size, strokeWidth = 3, tone = 'active', children, label, className,
}: ProgressRingProps) {
  const radius = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * radius
  const indeterminate = percent === undefined
  const clamped = Math.min(Math.max(percent ?? 0, 0), 100)
  const dashOffset = indeterminate
    ? circumference * (1 - INDETERMINATE_ARC)
    : circumference * (1 - clamped / 100)

  return (
    <div
      className={cn('relative inline-flex items-center justify-center', className)}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-label={label}
      {...(indeterminate ? {} : { 'aria-valuenow': Math.floor(clamped), 'aria-valuemin': 0, 'aria-valuemax': 100 })}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className={cn(indeterminate && 'animate-spin')}
        aria-hidden
      >
        {/* 轨道：让人看出这个环有多长，没有它就读不出填充了几成。 */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          className="stroke-sand-200"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className={cn(
            tone === 'stale' ? 'stroke-amber-500' : 'stroke-pine-600',
            // 从 12 点方向开始顺时针，这是进度环的通行方向；SVG 默认从 3 点开始。
            'origin-center -rotate-90',
            // 和推进节拍等长：每 400ms 走一步、每步用 400ms 补间，合起来是连续运动而不是跳格。
            !indeterminate && 'transition-[stroke-dashoffset] ease-linear',
          )}
          style={indeterminate ? undefined : { transitionDuration: `${PROGRESS_TICK_MS}ms` }}
        />
      </svg>
      {children ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
          {children}
        </div>
      ) : null}
    </div>
  )
}
