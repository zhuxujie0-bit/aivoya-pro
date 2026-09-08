import { motion } from 'framer-motion'
import { PageHeader } from '@/components/shared'
import { Toaster } from '@/components/ui/sonner'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { SETTINGS_SECTIONS, SettingsNav, SettingsNavMobile } from '@/components/pages/settings/SettingsNav'
import { TeamSection } from '@/components/pages/settings/TeamSection'
import { IntegrationsSection } from '@/components/pages/settings/IntegrationsSection'
import { BuyerIntelligenceProviderSection } from '@/components/pages/settings/BuyerIntelligenceProviderSection'
import { ComplianceSection } from '@/components/pages/settings/ComplianceSection'
import { BrandSection } from '@/components/pages/settings/BrandSection'
import { BillingSection } from '@/components/pages/settings/BillingSection'
import { useLanguage } from '@/i18n/LanguageProvider'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 系统设置（settings.md：左 200px 子导航 scrollspy + 右侧 max-w 880 内容区） */
export default function Settings() {
  const session = useWorkspaceSession()
  const { t } = useLanguage()
  // 成员只见团队区块（查看自己的账号与授权）；API 集成/合规/品牌/账单等均为管理员专属，
  // 对应接口在服务端同样有 admin 守卫，这里是同一规则的渲染层表达。
  const isAdmin = session?.role === 'admin'
  const sections = isAdmin ? SETTINGS_SECTIONS : SETTINGS_SECTIONS.filter((s) => s.id === 'team')

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: EASE }}
    >
      <PageHeader title={t('settings.page.title')} description={t('settings.page.description')} />

      <SettingsNavMobile sections={sections} />

      <div className="flex items-start gap-6">
        <SettingsNav sections={sections} />
        <div className="flex w-full max-w-[880px] flex-col gap-4">
          <TeamSection />
          {isAdmin && (
            <>
              <IntegrationsSection />
              <BuyerIntelligenceProviderSection />
              <ComplianceSection />
              <BrandSection />
              <BillingSection />
            </>
          )}
        </div>
      </div>

      <Toaster position="top-right" duration={4000} />
    </motion.div>
  )
}
