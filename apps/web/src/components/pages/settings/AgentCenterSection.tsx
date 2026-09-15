import { useState } from 'react'
import { motion } from 'framer-motion'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AgentCenterPanel } from '@/components/pages/agents/AgentCenterPanel'
import { useLanguage } from '@/i18n/LanguageProvider'

/**
 * 设置页内的「AI Agent 中心」可折叠板块。默认收起，展开后才挂载 AgentCenterPanel，
 * 避免未打开时也去轮询增长运行 / 审核队列数据。
 */
export function AgentCenterSection() {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  return (
    <motion.section id="agents" className="scroll-mt-24 overflow-hidden rounded-xl border border-sand-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left transition-colors duration-fast hover:bg-sand-50"
      >
        <div className="min-w-0">
          <h3 className="text-body font-semibold text-sand-900">{t('settings.agentCenter.title')}</h3>
          <p className="text-caption text-sand-500">{t('settings.agentCenter.description')}</p>
        </div>
        <ChevronDown size={18} className={cn('shrink-0 text-sand-400 transition-transform duration-fast', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="border-t border-sand-200 p-5">
          <AgentCenterPanel />
        </div>
      ) : null}
    </motion.section>
  )
}
