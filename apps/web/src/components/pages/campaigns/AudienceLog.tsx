/**
 * 受众摘要 + 发送日志（campaigns.md §B4，左右 5:7）。
 */
import { motion } from 'framer-motion'
import { AlertTriangle, ArrowRight, CheckCircle2, Eye, Reply } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/shared'
import { fmtNum } from '@/data/mock'
import { cn } from '@/lib/utils'
import { AUDIENCE_COUNTRIES, AUDIENCE_ROLES, SEND_LOG, type LogTone } from './data'

/* ============================== 受众摘要 ============================== */

function MiniBar({ pct, color, delay }: { pct: number; color: string; delay: number }) {
  return (
    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand-200">
      <motion.div
        className="h-full rounded-full"
        style={{ backgroundColor: color }}
        initial={{ width: 0 }}
        whileInView={{ width: `${pct}%` }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ delay, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
      />
    </div>
  )
}

export function AudienceSummary() {
  const navigate = useNavigate()
  return (
    <SectionCard
      title="受众 500 家"
      description="德国座椅系统制造商 · 采购/工程决策链"
      actions={
        <Button variant="ghost" size="sm" className="cursor-pointer text-pine-700" onClick={() => navigate('/leads')}>
          查看受众名单
          <ArrowRight size={13} className="ml-1" />
        </Button>
      }
      className="lg:col-span-5"
    >
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-caption font-medium text-sand-600">国家分布</p>
          <div className="space-y-2">
            {AUDIENCE_COUNTRIES.map((c, i) => (
              <div key={c.iso} className="flex items-center gap-3">
                <span className="w-8 rounded bg-sand-100 px-1 py-0.5 text-center font-mono text-[10px] font-semibold text-sand-700">{c.iso}</span>
                <MiniBar pct={(c.value / 500) * 100} color={i === 0 ? '#265947' : '#7AAE97'} delay={i * 0.1} />
                <span className="w-10 text-right font-mono text-caption text-sand-700">{fmtNum(c.value)}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-caption font-medium text-sand-600">角色分布</p>
          <div className="flex h-2.5 overflow-hidden rounded-full">
            {AUDIENCE_ROLES.map((r, i) => (
              <motion.div
                key={r.label}
                style={{ backgroundColor: ['#265947', '#D98E2B', '#7AAE97'][i] }}
                initial={{ width: 0 }}
                whileInView={{ width: `${r.pct}%` }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ delay: 0.1 + i * 0.1, duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {AUDIENCE_ROLES.map((r, i) => (
              <span key={r.label} className="flex items-center gap-1.5 text-caption text-sand-600">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ['#265947', '#D98E2B', '#7AAE97'][i] }} />
                {r.label} <span className="font-mono text-sand-800">{r.pct}%</span>
              </span>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-caption font-medium text-sand-600">验证构成</p>
          <div className="grid grid-cols-3 gap-2">
            {[
              { label: '3/3 全通过', pct: 71, cls: 'text-success' },
              { label: '2/3 通过', pct: 24, cls: 'text-sand-700' },
              { label: '1/3 通过', pct: 5, cls: 'text-sand-500' },
            ].map((v) => (
              <div key={v.label} className="rounded-md bg-sand-50 px-3 py-2 text-center">
                <p className={cn('font-mono text-[15px] font-semibold leading-5', v.cls)}>{v.pct}%</p>
                <p className="mt-0.5 text-[11px] text-sand-500">{v.label}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </SectionCard>
  )
}

/* ============================== 发送日志 ============================== */

const TONE_STYLE: Record<LogTone, { icon: typeof CheckCircle2; cls: string }> = {
  success: { icon: CheckCircle2, cls: 'text-success' },
  info: { icon: Eye, cls: 'text-info' },
  danger: { icon: AlertTriangle, cls: 'text-danger' },
  amber: { icon: Reply, cls: 'text-amber-600' },
}

export function SendLog() {
  const navigate = useNavigate()
  return (
    <SectionCard
      title="发送日志"
      description="实时回流 · 拾节 Agent 执行记录"
      actions={<span className="text-caption text-sand-500">最近 24 小时</span>}
      className="lg:col-span-7"
      contentClassName="p-0"
    >
      <ul data-lenis-prevent className="max-h-[360px] overflow-y-auto">
        {SEND_LOG.map((row, i) => {
          const { icon: Icon, cls } = TONE_STYLE[row.tone]
          return (
            <motion.li
              key={row.time + row.text}
              initial={{ opacity: 0, x: -8 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ delay: i * 0.04, duration: 0.3 }}
              className={cn(
                'flex items-start gap-3 border-b border-sand-200 px-5 py-2.5 last:border-0',
                row.tone === 'danger' && 'bg-danger-bg/40',
                row.tone === 'amber' && 'bg-amber-50/60',
              )}
            >
              <span className="mt-0.5 shrink-0 font-mono text-caption text-sand-500">{row.time}</span>
              <motion.span
                initial={{ scale: 0 }}
                whileInView={{ scale: 1 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ delay: i * 0.04 + 0.1, type: 'spring', stiffness: 400, damping: 16 }}
                className="mt-0.5 shrink-0"
              >
                <Icon size={14} className={cls} />
              </motion.span>
              <span className="min-w-0 flex-1 text-body-sm text-sand-800">{row.text}</span>
              {row.link && (
                <button
                  type="button"
                  onClick={() => navigate('/inbox')}
                  className="shrink-0 cursor-pointer text-caption font-medium text-pine-600 hover:text-pine-700 hover:underline"
                >
                  {row.link} →
                </button>
              )}
            </motion.li>
          )
        })}
      </ul>
    </SectionCard>
  )
}
