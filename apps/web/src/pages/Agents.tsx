import { PageHeader } from '@/components/shared'
import { Toaster } from '@/components/ui/sonner'
import { AgentCenterPanel } from '@/components/pages/agents/AgentCenterPanel'
import { useLanguage } from '@/i18n/LanguageProvider'

/**
 * AI Agent 编排中心（精简版）：快速指标 / 增长闭环编排 / 待人工授权队列。
 * 主入口已移至「设置」页的可折叠板块；此独立页保留供直链访问，不在主导航展示。
 */
export default function Agents() {
  const { t } = useLanguage()
  return (
    <div>
      <PageHeader title={t('agents.title')} description={t('agents.description')} />
      <AgentCenterPanel />
      <Toaster position="top-right" duration={4000} />
    </div>
  )
}
