import { motion } from 'framer-motion'
import { PageHeader } from '@/components/shared'
import { Toaster } from '@/components/ui/sonner'
import { SettingsNav, SettingsNavMobile } from '@/components/pages/settings/SettingsNav'
import { TeamSection } from '@/components/pages/settings/TeamSection'
import { IntegrationsSection } from '@/components/pages/settings/IntegrationsSection'
import { BuyerIntelligenceProviderSection } from '@/components/pages/settings/BuyerIntelligenceProviderSection'
import { ComplianceSection } from '@/components/pages/settings/ComplianceSection'
import { BrandSection } from '@/components/pages/settings/BrandSection'
import { BillingSection } from '@/components/pages/settings/BillingSection'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 系统设置（settings.md：左 200px 子导航 scrollspy + 右侧 max-w 880 内容区） */
export default function Settings() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: EASE }}
    >
      <PageHeader title="系统设置" description="宁波精成汽车部件有限公司 · 企业版" />

      <SettingsNavMobile />

      <div className="flex items-start gap-6">
        <SettingsNav />
        <div className="flex w-full max-w-[880px] flex-col gap-4">
          <TeamSection />
          <IntegrationsSection />
          <BuyerIntelligenceProviderSection />
          <ComplianceSection />
          <BrandSection />
          <BillingSection />
        </div>
      </div>

      <Toaster position="top-right" duration={4000} />
    </motion.div>
  )
}
