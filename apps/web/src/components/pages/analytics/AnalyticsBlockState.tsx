import { Database, Loader2, TriangleAlert } from 'lucide-react'
import { EmptyState } from '@/components/shared'

export function AnalyticsLoading() {
  return (
    <div className="flex items-center justify-center gap-2 px-6 py-12 text-body-sm text-sand-500">
      <Loader2 size={16} className="animate-spin" />
      正在加载真实分析数据…
    </div>
  )
}

export function AnalyticsUnavailable({ message = '数据暂不可用，请稍后重试。' }: { message?: string }) {
  return <EmptyState icon={TriangleAlert} title="数据暂不可用" description={message} />
}

export function AnalyticsNoSource({ description }: { description: string }) {
  return <EmptyState icon={Database} title="尚无数据来源" description={description} />
}
