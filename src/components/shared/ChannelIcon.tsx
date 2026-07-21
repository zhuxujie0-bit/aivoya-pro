import type { LucideIcon } from 'lucide-react'
import { Globe, Linkedin, Mail, MessageCircle } from 'lucide-react'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'

/** 渠道图标映射（design.md §2.3：Mail / Linkedin / MessageCircle / Globe） */
const CHANNEL_ICONS: Record<ChannelKey, LucideIcon> = {
  email: Mail,
  linkedin: Linkedin,
  whatsapp: MessageCircle,
  landing: Globe,
}

interface ChannelIconProps {
  channel: ChannelKey
  /** 图标尺寸，统一 14-16px（design.md §7.12） */
  size?: number
  /** chip 形态：渠道色 10% 底 + 圆角 */
  chip?: boolean
  className?: string
}

export function ChannelIcon({ channel, size = 14, chip = false, className }: ChannelIconProps) {
  const def = CHANNEL_MAP[channel]
  const Icon = CHANNEL_ICONS[channel]
  if (chip) {
    const pad = Math.round(size * 0.45)
    return (
      <span
        title={def.label}
        className={cn('inline-flex shrink-0 items-center justify-center rounded-md', className)}
        style={{ backgroundColor: `${def.color}1A`, padding: pad }}
      >
        <Icon size={size} style={{ color: def.color }} aria-label={def.label} />
      </span>
    )
  }
  return (
    <Icon
      size={size}
      style={{ color: def.color }}
      className={cn('shrink-0', className)}
      aria-label={def.label}
    />
  )
}
