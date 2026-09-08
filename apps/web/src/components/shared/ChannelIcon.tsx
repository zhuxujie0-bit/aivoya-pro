import type { LucideIcon } from 'lucide-react'
import { Globe, Linkedin, Mail, MessageCircle } from 'lucide-react'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

/** 渠道图标映射（design.md §2.3：Mail / Linkedin / MessageCircle / Globe） */
const CHANNEL_ICONS: Record<ChannelKey, LucideIcon> = {
  email: Mail,
  linkedin: Linkedin,
  whatsapp: MessageCircle,
  landing: Globe,
}

const CHANNEL_LABEL_KEYS: Record<ChannelKey, TranslationKey> = {
  email: 'shared.channelEmail',
  linkedin: 'shared.channelLinkedin',
  whatsapp: 'shared.channelWhatsapp',
  landing: 'shared.channelLandingPage',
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
  const { t } = useLanguage()
  const knownChannel = Object.hasOwn(CHANNEL_MAP, channel)
    && Object.hasOwn(CHANNEL_ICONS, channel)
    && Object.hasOwn(CHANNEL_LABEL_KEYS, channel)
  const def = knownChannel ? CHANNEL_MAP[channel] : null
  const Icon = knownChannel ? CHANNEL_ICONS[channel] : Globe
  const color = def?.color ?? '#4B5E58'
  const label = knownChannel ? t(CHANNEL_LABEL_KEYS[channel]) : String(channel)
  if (chip) {
    const pad = Math.round(size * 0.45)
    return (
      <span
        title={label}
        className={cn('inline-flex shrink-0 items-center justify-center rounded-md', className)}
        style={{ backgroundColor: `${color}1A`, padding: pad }}
      >
        <Icon size={size} style={{ color }} aria-label={label} />
      </span>
    )
  }
  return (
    <Icon
      size={size}
      style={{ color }}
      className={cn('shrink-0', className)}
      aria-label={label}
    />
  )
}
