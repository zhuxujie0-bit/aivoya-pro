import { motion } from 'framer-motion'
import { PageHeader } from '@/components/shared'
import { Toaster } from '@/components/ui/sonner'
import { useWorkspaceSession } from '@/lib/team/use-workspace-session'
import { isInternalStaffEmail } from '@/lib/team/internal-staff'
import { SETTINGS_SECTIONS, SettingsNav, SettingsNavMobile } from '@/components/pages/settings/SettingsNav'
import { TeamSection } from '@/components/pages/settings/TeamSection'
import { IntegrationsSection } from '@/components/pages/settings/IntegrationsSection'
import { BuyerIntelligenceProviderSection } from '@/components/pages/settings/BuyerIntelligenceProviderSection'
import { BrandSection } from '@/components/pages/settings/BrandSection'
import { BillingSection } from '@/components/pages/settings/BillingSection'
import { AgentCenterSection } from '@/components/pages/settings/AgentCenterSection'
import { useLanguage } from '@/i18n/LanguageProvider'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

/** 系统设置（settings.md：左 200px 子导航 scrollspy + 右侧 max-w 880 内容区） */
export default function Settings() {
  const session = useWorkspaceSession()
  const { t } = useLanguage()
  // 成员可见：团队区块（查看自己的账号与授权）+ 只读的用量额度（知道自己还剩多少，不含价目/购买）。
  // API 集成/合规/品牌/套餐变更等仍为管理员专属；对应接口在服务端同样有 admin 守卫，这里是渲染层表达。
  const isAdmin = session?.role === 'admin'
  // 买家情报源尚未对外开放，只给公司自己人看。判据是**邮箱域名**，与角色、权限都无关——
  // 客户租户里的管理员同样是管理员，但不该看到这一块，所以不能用 isAdmin 表达。
  // 注意这只是渲染层的可见性；对应服务端接口若含敏感数据，需要自己再守一道。
  const isInternalStaff = isInternalStaffEmail(session?.email)
  const sections = (isAdmin
    ? SETTINGS_SECTIONS
    : SETTINGS_SECTIONS.filter((s) => s.id === 'team' || s.id === 'billing')
  // 导航锚点与下面的区块必须同时隐藏：只藏区块会留下一个点了不动的锚点。
  ).filter((s) => s.id !== 'buyer-intelligence' || isInternalStaff)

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
          {isAdmin ? (
            <>
              <IntegrationsSection />
              {isInternalStaff && <BuyerIntelligenceProviderSection />}
              <BrandSection />
              <BillingSection />
              <AgentCenterSection />
            </>
          ) : (
            // 成员只读额度：显示「还剩 N」，隐藏价目、升级与购买入口。
            <BillingSection readOnly />
          )}
        </div>
      </div>

      <Toaster position="top-right" duration={4000} />
    </motion.div>
  )
}
