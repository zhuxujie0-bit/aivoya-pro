import { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { Download, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import type { AgentKey } from '@/data/mock'
import { PageHeader } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { StatusBar } from '@/components/pages/agents/StatusBar'
import { OrchestrationCanvas } from '@/components/pages/agents/OrchestrationCanvas'
import { AgentGrid } from '@/components/pages/agents/AgentGrid'
import { TaskLog } from '@/components/pages/agents/TaskLog'
import { ReviewQueue } from '@/components/pages/agents/ReviewQueue'
import { AgentDrawer } from '@/components/pages/agents/AgentDrawer'
import { REVIEW_ITEMS, type ReviewState } from '@/components/pages/agents/data'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

function scrollToReview() {
  document.getElementById('review')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/** AI Agent 编排中心（agents.md：编排画布 / 状态网格 / 实时日志 / 审核队列 / 详情 Drawer） */
export default function Agents() {
  const [drawerAgent, setDrawerAgent] = useState<AgentKey | null>(null)
  const [takeover, setTakeover] = useState<Record<AgentKey, boolean>>({
    xiwei: false, guanlan: false, lieying: false, zhiyin: false,
    zhibi: false, shouheng: false, feishu: false, fupan: false,
  })
  const [reviewStates, setReviewStates] = useState<Record<string, ReviewState>>(() =>
    Object.fromEntries(REVIEW_ITEMS.map((i) => [i.id, 'pending' as ReviewState])),
  )
  const pendingCount = useMemo(
    () => Object.values(reviewStates).filter((s) => s === 'pending').length,
    [reviewStates],
  )

  const resolveReview = (id: string, state: ReviewState) =>
    setReviewStates((prev) => ({ ...prev, [id]: state }))

  const setAgentTakeover = (agent: AgentKey, value: boolean) =>
    setTakeover((prev) => ({ ...prev, [agent]: value }))

  return (
    <div>
      <PageHeader
        title="AI Agent 中心"
        description="8 类专业 Agent 协同 · 今日已执行 1,284 次任务"
        actions={
          <>
            <Button
              variant="outline"
              className="border-sand-300"
              onClick={() =>
                toast.success('日志导出任务已创建', { description: '完成后将发送至 zhangrui@jingcheng-auto.com' })
              }
            >
              <Download size={14} />
              运行日志导出
            </Button>
            <Button
              className="bg-pine-800 text-white hover:bg-pine-700"
              onClick={() =>
                toast.success('编排画布已就绪', { description: '拖拽节点即可调整数据流，变更需人工授权后生效' })
              }
            >
              <Workflow size={14} />
              编排新工作流
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-4">
        <StatusBar pendingCount={pendingCount} onGoReview={scrollToReview} />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.1, ease: EASE }}
        >
          <OrchestrationCanvas onSelect={setDrawerAgent} takeover={takeover} pendingCount={pendingCount} />
        </motion.div>

        <AgentGrid onSelect={setDrawerAgent} takeover={takeover} />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.15 }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <TaskLog onGoReview={scrollToReview} />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.1 }}
          transition={{ duration: 0.5, ease: EASE }}
        >
          <ReviewQueue items={REVIEW_ITEMS} states={reviewStates} onResolve={resolveReview} />
        </motion.div>
      </div>

      <AgentDrawer
        agent={drawerAgent}
        onClose={() => setDrawerAgent(null)}
        takeover={takeover}
        onTakeover={setAgentTakeover}
      />
      <Toaster position="top-right" duration={4000} />
    </div>
  )
}
