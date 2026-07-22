import { useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { History, Plus, Radar } from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { EmptyState, PageHeader, SectionCard } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { CUSTOMERS } from '@/data/mock'
import { DEFAULT_QUERY, buildStrategy, type SearchStrategy } from '@/components/pages/search/data'
import { SearchHero } from '@/components/pages/search/SearchHero'
import { StrategyCard } from '@/components/pages/search/StrategyCard'
import { SearchProgress } from '@/components/pages/search/SearchProgress'
import { ResultMap } from '@/components/pages/search/ResultMap'
import { ResultList } from '@/components/pages/search/ResultList'
import { CompanyDrawer } from '@/components/pages/search/CompanyDrawer'

type Phase = 'idle' | 'strategy' | 'searching' | 'done'

/** 客户搜索（search.md：自然语言 → 策略 → 进度 → 可解释结果 → 详情抽屉） */
export default function Search() {
  const [phase, setPhase] = useState<Phase>('idle')
  const [query, setQuery] = useState(DEFAULT_QUERY)
  const [strategy, setStrategy] = useState<SearchStrategy | null>(null)
  const [drawerId, setDrawerId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const results = useMemo(() => {
    if (!strategy) return []
    return strategy.resultIds
      .map((id) => CUSTOMERS.find((c) => c.id === id))
      .filter((c): c is (typeof CUSTOMERS)[number] => Boolean(c))
  }, [strategy])

  const drawerCustomer = useMemo(
    () => CUSTOMERS.find((c) => c.id === drawerId) ?? null,
    [drawerId],
  )

  const generate = () => {
    if (query.trim().length === 0) return
    setStrategy(buildStrategy(query))
    setPhase('strategy')
  }
  const newSearch = () => {
    setPhase('idle')
    setStrategy(null)
    window.setTimeout(() => inputRef.current?.focus(), 80)
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
    >
      <Toaster position="top-right" richColors closeButton />

      {/* Section 0 — PageHeader */}
      <PageHeader
        title="客户搜索"
        description="猎影 Agent 调度 Google Search / Maps / LinkedIn / Apollo 四源发现 · 累计发现 12,847 家"
        actions={
          <>
            <Button
              variant="outline"
              className="border-sand-300 text-sand-700 hover:bg-sand-100"
              onClick={() => toast.info('历史搜索', { description: '共 28 次搜索记录，最近：德国座椅系统 Q1（3 天前）' })}
            >
              <History size={15} />
              历史搜索（28）
            </Button>
            <Button className="bg-pine-800 text-white hover:bg-pine-700" onClick={newSearch}>
              <Plus size={15} />
              新建搜索
            </Button>
          </>
        }
      />

      {/* Section 1 — AI 搜索输入 */}
      <SearchHero
        ref={inputRef}
        value={query}
        onChange={setQuery}
        onGenerate={generate}
        compact={phase !== 'idle'}
        disabled={phase === 'searching'}
      />

      {/* 空态（未搜索时） */}
      {phase === 'idle' && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.15, duration: 0.4 }}
          className="mt-4"
        >
          <SectionCard noPadding>
            <EmptyState
              icon={Radar}
              title="发现下一个成交客户"
              description="描述你的理想客户，AI 将在 5 分钟内给出可解释的客户机会：匹配理由、采购可能性与推荐切入点。"
            />
          </SectionCard>
        </motion.div>
      )}

      {/* Section 2 — 搜索策略卡 */}
      <AnimatePresence>
        {phase === 'strategy' && strategy && (
          <div className="mt-4" key="strategy">
            <StrategyCard strategy={strategy} onStart={() => setPhase('searching')} onAdjust={() => setPhase('idle')} />
          </div>
        )}
      </AnimatePresence>

      {/* Section 3 — 搜索执行进度 */}
      <AnimatePresence>
        {phase === 'searching' && (
          <SearchProgress
            key="progress"
            onComplete={() => setPhase('done')}
            onCancel={() => setPhase('strategy')}
          />
        )}
      </AnimatePresence>

      {/* Section 4 — 结果区：地图 + 可解释列表（5:7） */}
      {phase === 'done' && strategy && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="mt-4 grid items-start gap-4 xl:grid-cols-12"
        >
          <SectionCard
            className="xl:col-span-5"
            title="结果分布"
            description={`${strategy.region} · 扫描 218 家 · 命中 ${results.length} 家高匹配`}
            contentClassName="p-4"
          >
            <ResultMap results={results} />
          </SectionCard>
          <SectionCard
            className="xl:col-span-7"
            title="可解释结果"
            description="每条结论均可查看匹配理由与证据"
            contentClassName="p-4"
          >
            <ResultList results={results} onDetail={setDrawerId} />
          </SectionCard>
        </motion.div>
      )}

      {/* Section 5 — 公司详情 Drawer */}
      <CompanyDrawer
        customer={drawerCustomer}
        open={drawerId !== null}
        onOpenChange={(open) => !open && setDrawerId(null)}
      />
    </motion.div>
  )
}
