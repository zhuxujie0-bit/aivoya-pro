import { Linkedin, Mail, MessageCircle } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { CHANNEL_MAP, type ChannelKey } from '@/data/mock'
import { cn } from '@/lib/utils'

/** 头像底色按公司名 hash（design.md §7.12：pine/amber/terracotta 等） */
const PALETTE = ['#265947', '#D98E2B', '#BE4A38', '#2B6C9C', '#946B2D'] as const

function hash(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0
  return Math.abs(h)
}

const CHANNEL_BADGE_ICONS: Partial<Record<ChannelKey, LucideIcon>> = {
  email: Mail,
  linkedin: Linkedin,
  whatsapp: MessageCircle,
}

interface CompanyAvatarProps {
  company: string
  /** 头像直径，默认 36px */
  size?: number
  /** 渠道角标（12px 圆，渠道色底白图标，压头像右下） */
  channel?: ChannelKey
  className?: string
}

export function CompanyAvatar({ company, size = 36, channel, className }: CompanyAvatarProps) {
  const color = PALETTE[hash(company) % PALETTE.length]
  const initial = (company.match(/[A-Za-z]/)?.[0] ?? company[0] ?? '?').toUpperCase()
  const BadgeIcon = channel ? CHANNEL_BADGE_ICONS[channel] : undefined
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <span
        className="flex items-center justify-center rounded-full font-semibold text-white"
        style={{ width: size, height: size, backgroundColor: color, fontSize: Math.round(size * 0.4) }}
      >
        {initial}
      </span>
      {channel && BadgeIcon && (
        <span
          className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full ring-2 ring-white"
          style={{ width: 14, height: 14, backgroundColor: CHANNEL_MAP[channel].color }}
          title={CHANNEL_MAP[channel].label}
        >
          <BadgeIcon size={8} color="#fff" />
        </span>
      )}
    </span>
  )
}
