import { useEffect, useState } from 'react'
import { Bot, Download, FileBadge, Loader2, Lock, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { COMPLIANCE_SWITCHES } from './data'
import { SettingsSection } from './Section'
import { cn } from '@/lib/utils'
import { getAutomationSettings, setInboxAutonomousReply } from '@/lib/settings/automation-client'

/** Section 3 — 合规与安全（外发管控 / 数据合规 / 审计日志） */
export function ComplianceSection() {
  // 主动回复·自动跟进 —— 真实后端开关（tenant_feature_flags / INBOX_AUTONOMOUS_REPLY）。
  const [autoReply, setAutoReply] = useState(false)
  const [autoReplyLoading, setAutoReplyLoading] = useState(true)
  const [autoReplySaving, setAutoReplySaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const res = await getAutomationSettings(controller.signal)
      if (controller.signal.aborted) return
      if (res.ok && res.settings) setAutoReply(res.settings.inboxAutonomousReply)
      setAutoReplyLoading(false)
    })()
    return () => controller.abort()
  }, [])

  const toggleAutoReply = async (v: boolean) => {
    setAutoReplySaving(true)
    const prev = autoReply
    setAutoReply(v) // optimistic
    const res = await setInboxAutonomousReply(v)
    setAutoReplySaving(false)
    if (res.ok && res.settings) {
      setAutoReply(res.settings.inboxAutonomousReply)
      toast.success('设置已保存', {
        description: v
          ? '主动回复已开启 · 非关键节点客户来信将由 AI 自动回复并真实发出（报价/合同/价格/投诉/法律/付款等自动转人工）'
          : '主动回复已关闭 · 客户来信不再自动外发，需人工在统一回复处理',
      })
    } else {
      setAutoReply(prev) // rollback
      toast.error('设置未保存', { description: res.error?.message ?? '请稍后重试。' })
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 外发管控 */}
      <SettingsSection id="compliance" title="合规与安全 · 外发管控" description="守住「人始终在环」底线 · 变更实时同步至守衡 Agent">
        <div className="flex flex-col gap-3">
          {/* 主动回复·自动跟进 —— 真实后端开关 */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-pine-300 bg-pine-50/60 p-4">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-body-sm font-semibold text-sand-900">
                <Bot size={14} className="text-pine-700" />
                主动回复 · 自动跟进（信任模式）
              </p>
              <p className="mt-0.5 text-caption text-sand-600">
                开启后，客户回信会由 AI（执笔起草 → 守衡审核 → 拾节发送）自动回复并真实发出。
                报价 / 合同 / 价格 / 投诉 / 法律 / 付款等关键节点，以及拿不准的内容，自动转人工，不会自动外发。
                频率上限：单会话 20 封 / 天，单租户 500 封 / 天。
              </p>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {autoReplyLoading || autoReplySaving ? (
                <Loader2 size={14} className="animate-spin text-sand-400" />
              ) : (
                <span className={cn('text-caption', autoReply ? 'text-pine-700' : 'text-sand-500')}>
                  {autoReply ? '已开启' : '已关闭'}
                </span>
              )}
              <Switch
                checked={autoReply}
                disabled={autoReplyLoading || autoReplySaving}
                onCheckedChange={(v) => void toggleAutoReply(v)}
              />
            </div>
          </div>
          {COMPLIANCE_SWITCHES.map((item) => (
            <div
              key={item.id}
              className={cn(
                'flex flex-wrap items-center justify-between gap-4 rounded-md border p-4',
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
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <span className="text-caption text-sand-500">暂未接入</span>
                <Switch
                  checked={false}
                  disabled
                />
              </div>
            </div>
          ))}
          <p className="rounded-md bg-sand-50 px-4 py-3 text-caption text-sand-600">
            合规开关接口暂未接入，当前不会保存这些变更。下一步：由管理员配置对应租户策略后再启用。
          </p>
        </div>
      </SettingsSection>

      {/* 数据合规 */}
      <SettingsSection
        id="compliance-data"
        title="数据合规"
        description="认证与备案状态 · 当前租户暂无已接入凭证"
        actions={
          <Button
            variant="ghost"
            size="sm"
            disabled
            title="证书查询接口暂未接入"
          >
            <FileBadge size={14} />
            证书查询暂未接入
          </Button>
        }
      >
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5 rounded-md bg-sand-50 px-3 py-3">
            <ShieldCheck size={15} className="shrink-0 text-sand-400" />
            <p className="flex-1 text-body-sm text-sand-600">暂无已接入的合规凭证，无法确认签署、评估或备案状态。</p>
          </div>
        </div>
      </SettingsSection>

      {/* 审计日志 */}
      <SettingsSection
        id="compliance-audit"
        title="审计日志"
        description="审计日志接口暂未接入，当前租户没有可导出的日志数据"
        actions={
          <Button
            variant="outline"
            size="sm"
            className="border-sand-300"
            disabled
            title="审计日志导出接口暂未接入"
          >
            <Download size={14} />
            日志导出暂未接入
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
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-caption text-sand-500">审计日志接口暂未接入；下一步：由管理员配置审计日志读取与导出能力。</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SettingsSection>
    </div>
  )
}
