import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import { originalText, type TranslationKey } from '@/i18n/types'

export const SETTINGS_SECTIONS = [
  { id: 'team', label: originalText('团队与权限') },
  { id: 'api', label: originalText('API 集成') },
  { id: 'buyer-intelligence', label: originalText('买家情报源') },
  { id: 'brand', label: originalText('品牌与签名') },
  { id: 'billing', label: originalText('用量与账单') },
  { id: 'agents', label: originalText('AI Agent 中心') },
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

const SETTINGS_SECTION_LABEL_KEYS = new Map<SettingsSection, TranslationKey>([
  [SETTINGS_SECTIONS[0], 'settings.nav.team'],
  [SETTINGS_SECTIONS[1], 'settings.nav.api'],
  [SETTINGS_SECTIONS[2], 'settings.nav.buyerIntelligence'],
  [SETTINGS_SECTIONS[3], 'settings.nav.brand'],
  [SETTINGS_SECTIONS[4], 'settings.nav.billing'],
  [SETTINGS_SECTIONS[5], 'settings.nav.agentCenter'],
])

interface SettingsNavProps {
  /** 该账号可见的区块（成员仅团队区块）；默认全部。 */
  sections?: readonly SettingsSection[]
}

/** 左侧锚点子导航（settings.md §Section 0：sticky top 88px + scrollspy 高亮 + layout 指示条） */
export function SettingsNav({ sections = SETTINGS_SECTIONS }: SettingsNavProps) {
  const [active, setActive] = useState<SettingsSectionId>('team')
  const { t } = useLanguage()

  /* scrollspy：以视口顶部 88px 以下为判定线 */
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(entry.target.id as SettingsSectionId)
        }
      },
      { rootMargin: '-88px 0px -65% 0px', threshold: 0 },
    )
    sections.forEach(({ id }) => {
      const el = document.getElementById(id)
      if (el) observer.observe(el)
    })
    return () => observer.disconnect()
  }, [sections])

  const jump = (id: SettingsSectionId) => {
    setActive(id)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <nav className="sticky top-[88px] hidden w-[200px] shrink-0 flex-col gap-0.5 self-start lg:flex">
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => jump(s.id)}
          className={cn(
            'relative flex h-9 cursor-pointer items-center rounded-md px-3 text-body-sm transition-colors duration-fast',
            active === s.id ? 'font-medium text-pine-800' : 'text-sand-600 hover:bg-sand-100 hover:text-sand-800',
          )}
        >
          {active === s.id && (
            <motion.span
              layoutId="settings-nav-indicator"
              transition={{ duration: 0.2 }}
              className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-amber-500"
            />
          )}
          {SETTINGS_SECTION_LABEL_KEYS.has(s) ? t(SETTINGS_SECTION_LABEL_KEYS.get(s)!) : s.label}
        </button>
      ))}
    </nav>
  )
}

/** 移动端横向滚动 Tab 条 */
export function SettingsNavMobile({ sections = SETTINGS_SECTIONS }: SettingsNavProps) {
  const { t } = useLanguage()
  const jump = (id: SettingsSectionId) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  return (
    <div className="mb-4 flex gap-2 overflow-x-auto pb-1 lg:hidden">
      {sections.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => jump(s.id)}
          className="shrink-0 cursor-pointer rounded-full border border-sand-200 bg-white px-3 py-1.5 text-body-sm text-sand-700 shadow-card"
        >
          {SETTINGS_SECTION_LABEL_KEYS.has(s) ? t(SETTINGS_SECTION_LABEL_KEYS.get(s)!) : s.label}
        </button>
      ))}
    </div>
  )
}
