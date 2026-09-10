import type { ReactNode } from 'react'
import { motion } from 'framer-motion'
import { SectionCard } from '@/components/shared'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

interface SettingsSectionProps {
  id: string
  title: string
  description?: string
  actions?: ReactNode
  noPadding?: boolean
  children: ReactNode
}

/** 设置页区块包装：锚点 id + scroll-mt（顶栏 64px + 间距）+ 入场动画 */
export function SettingsSection({ id, title, description, actions, noPadding, children }: SettingsSectionProps) {
  return (
    <motion.div
      id={id}
      className="scroll-mt-24 min-w-0"
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.1 }}
      transition={{ duration: 0.4, ease: EASE }}
    >
      <SectionCard title={title} description={description} actions={actions} noPadding={noPadding}>
        {children}
      </SectionCard>
    </motion.div>
  )
}
