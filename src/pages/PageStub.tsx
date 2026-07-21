import { Construction } from 'lucide-react'
import { EmptyState, PageHeader, SectionCard } from '@/components/shared'

/**
 * 骨架占位页：页面代理将覆盖实现。
 * 展示统一 PageHeader + 空态，保证路由与骨架立即可演示。
 */
export default function PageStub({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <PageHeader title={title} description={description} />
      <SectionCard noPadding>
        <EmptyState
          icon={Construction}
          title={`${title} · 搭建中`}
          description="该页面由页面实现代理交付，当前为骨架占位。共享组件与数据已就绪。"
        />
      </SectionCard>
    </div>
  )
}
