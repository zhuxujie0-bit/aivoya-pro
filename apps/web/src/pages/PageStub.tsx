import { Construction } from 'lucide-react'
import { EmptyState, PageHeader, SectionCard } from '@/components/shared'
import { useLanguage } from '@/i18n/LanguageProvider'

/**
 * 骨架占位页：页面代理将覆盖实现。
 * 展示统一 PageHeader + 空态，保证路由与骨架立即可演示。
 */
export default function PageStub({ title, description }: { title: string; description: string }) {
  const { t } = useLanguage()
  return (
    <div>
      <PageHeader title={title} description={description} />
      <SectionCard noPadding>
        <EmptyState
          icon={Construction}
          title={t('auth.stub.building', { title })}
          description={t('auth.stub.description')}
        />
      </SectionCard>
    </div>
  )
}
