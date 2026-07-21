import { useState } from 'react'
import { motion } from 'framer-motion'
import { Download, FileBadge, Lock, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { AUDIT_LOG, COMPLIANCE_SWITCHES, DATA_COMPLIANCE } from './data'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'

const EASE = [0.16, 1, 0.3, 1] as [number, number, number, number]

const RESULT_BADGE: Record<string, string> = {
  成功: 'bg-success-bg text-success',
  已记录: 'bg-sand-100 text-sand-600',
  已回滚: 'bg-warning-bg text-warning',
}

/** Section 3 — 合规与安全（外发管控 / 数据合规 / 审计日志） */
export function ComplianceSection() {
  const [switches, setSwitches] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(COMPLIANCE_SWITCHES.map((s) => [s.id, s.defaultOn])),
  )

  const toggle = (id: string, title: string, v: boolean) => {
    setSwitches((s) => ({ ...s, [id]: v }))
    toast.success('设置已保存', { description: `「${title}」已${v ? '开启' : '关闭'}` })
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 外发管控 */}
      <SettingsSection id="compliance" title="合规与安全 · 外发管控" description="守住「人始终在环」底线 · 变更实时同步至守衡 Agent">
        <div className="flex flex-col gap-3">
          {COMPLIANCE_SWITCHES.map((item) => (
            <div
              key={item.id}
              className={cn(
                'flex items-center justify-between gap-4 rounded-md border p-4',
                item.emphasize
                  ? 'border-amber-300 bg-amber-50'
                  : 'border-sand-200 bg-white',
              )}
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                  {item.title}
                  {item.locked && (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Lock size={12} className="text-sand-400" />
                        </TooltipTrigger>
                        <TooltipContent>管理员强制开启，不可关闭</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  )}
                </p>
                <p className="mt-0.5 text-caption text-sand-600">{item.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={cn('text-caption', switches[item.id] ? 'text-pine-700' : 'text-sand-500')}>
                  {switches[item.id] ? '已开启' : '已关闭'}
                </span>
                <Switch
                  checked={switches[item.id]}
                  disabled={item.locked}
                  onCheckedChange={(v) => toggle(item.id, item.title, v)}
                />
              </div>
            </div>
          ))}
        </div>
      </SettingsSection>

      {/* 数据合规 */}
      <SettingsSection
        id="compliance-data"
        title="数据合规"
        description="认证与备案状态 · 守衡 Agent 每次数据操作前自动校验"
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => toast.success('证书包已生成', { description: '包含 3 份合规文件，下载链接已发送至邮箱' })}
          >
            <FileBadge size={14} />
            查看证书
          </Button>
        }
      >
        <div className="flex flex-col gap-2.5">
          {DATA_COMPLIANCE.map((d) => (
            <div key={d.text} className="flex items-center gap-2.5 rounded-md bg-success-bg/60 px-3 py-2.5">
              <ShieldCheck size={15} className="shrink-0 text-success" />
              <p className="flex-1 text-body-sm text-sand-800">{d.text}</p>
              {d.date && <span className="font-mono text-caption text-sand-500">{d.date}</span>}
            </div>
          ))}
        </div>
      </SettingsSection>

      {/* 审计日志 */}
      <SettingsSection
        id="compliance-audit"
        title="审计日志"
        description="全部授权 / 驳回 / 导出操作留痕 · 保留 24 个月"
        actions={
          <Button
            variant="outline"
            size="sm"
            className="border-sand-300"
            onClick={() => toast.success('完整日志导出任务已创建', { description: '共 1,847 条记录，完成后邮件通知' })}
          >
            <Download size={14} />
            导出完整日志
          </Button>
        }
        noPadding
      >
        <div data-lenis-prevent className="overflow-x-auto px-5 pb-5">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr className="bg-sand-100 text-left">
                <th className="rounded-l-md px-3 py-2 text-caption font-medium text-sand-600">时间</th>
                <th className="px-3 py-2 text-caption font-medium text-sand-600">操作者</th>
                <th className="px-3 py-2 text-caption font-medium text-sand-600">行为</th>
                <th className="px-3 py-2 text-caption font-medium text-sand-600">对象</th>
                <th className="rounded-r-md px-3 py-2 text-right text-caption font-medium text-sand-600">结果</th>
              </tr>
            </thead>
            <tbody>
              {AUDIT_LOG.map((row, i) => (
                <motion.tr
                  key={`${row.time}-${row.action}`}
                  initial={{ opacity: 0, y: 6 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.25, delay: i * 0.04, ease: EASE }}
                  className="border-b border-sand-200 last:border-0 hover:bg-sand-50"
                >
                  <td className="px-3 py-2.5 font-mono text-caption text-sand-500">{row.time}</td>
                  <td className="px-3 py-2.5 text-body-sm text-sand-800">{row.operator}</td>
                  <td className="px-3 py-2.5 text-body-sm text-sand-700">{row.action}</td>
                  <td className="max-w-[260px] truncate px-3 py-2.5 text-body-sm text-sand-700">{row.object}</td>
                  <td className="px-3 py-2.5 text-right">
                    <span className={cn('rounded-full px-2 py-0.5 text-caption font-medium', RESULT_BADGE[row.result])}>
                      {row.result}
                    </span>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      </SettingsSection>
    </div>
  )
}
