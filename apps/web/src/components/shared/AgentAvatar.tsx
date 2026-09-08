import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { cn } from '@/lib/utils'
import { useLanguage } from '@/i18n/LanguageProvider'
import type { TranslationKey } from '@/i18n/types'

export type AgentStatus = 'running' | 'idle' | 'review'

const AGENT_TEXT_KEYS: Record<AgentKey, {
  codename: TranslationKey
  name: TranslationKey
  duty: TranslationKey
  char: TranslationKey
}> = {
  xiwei: { codename: 'shared.agentXiwei', name: 'shared.agentProductAnalysis', duty: 'shared.agentXiweiDuty', char: 'shared.agentXiweiChar' },
  guanlan: { codename: 'shared.agentGuanlan', name: 'shared.agentMarketResearch', duty: 'shared.agentGuanlanDuty', char: 'shared.agentGuanlanChar' },
  lieying: { codename: 'shared.agentLieying', name: 'shared.agentCustomerSearch', duty: 'shared.agentLieyingDuty', char: 'shared.agentLieyingChar' },
  zhiyin: { codename: 'shared.agentZhiyin', name: 'shared.agentValueMatching', duty: 'shared.agentZhiyinDuty', char: 'shared.agentZhiyinChar' },
  zhibi: { codename: 'shared.agentZhibi', name: 'shared.agentContentCreation', duty: 'shared.agentZhibiDuty', char: 'shared.agentZhibiChar' },
  shouheng: { codename: 'shared.agentShouheng', name: 'shared.agentComplianceReview', duty: 'shared.agentShouhengDuty', char: 'shared.agentShouhengChar' },
  feishu: { codename: 'shared.agentShijie', name: 'shared.agentOutreachExecution', duty: 'shared.agentShijieDuty', char: 'shared.agentShijieChar' },
  fupan: { codename: 'shared.agentFupan', name: 'shared.agentPerformanceOptimization', duty: 'shared.agentFupanDuty', char: 'shared.agentFupanChar' },
}

interface AgentAvatarProps {
  agent: AgentKey
  /** 头像边长，默认 32px */
  size?: number
  /** 是否显示右侧名称 + 角色 */
  showName?: boolean
  /** 状态点：运行中 = 绿脉冲，待机 = sand-400，待审核 = amber 常亮（design.md §7.5） */
  status?: AgentStatus
  className?: string
}

/** Agent 头像（design.md §7.5：32px 圆角方形，Agent 专属色底 + 白色代号单字，旁双色字） */
export function AgentAvatar({ agent, size = 32, showName = false, status, className }: AgentAvatarProps) {
  const { t } = useLanguage()
  const knownAgent = Object.hasOwn(AGENT_MAP, agent) && Object.hasOwn(AGENT_TEXT_KEYS, agent)
  const def = knownAgent ? AGENT_MAP[agent] : null
  const textKeys = knownAgent ? AGENT_TEXT_KEYS[agent] : null
  const codename = textKeys ? t(textKeys.codename) : String(agent)
  const name = textKeys ? t(textKeys.name) : ''
  const duty = textKeys ? t(textKeys.duty) : ''
  const char = textKeys ? t(textKeys.char) : (Array.from(String(agent))[0] ?? '?').toUpperCase()
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span className="relative shrink-0">
        <span
          className="flex items-center justify-center rounded-lg font-medium text-white"
          style={{ width: size, height: size, backgroundColor: def?.color ?? '#4B5E58', fontSize: size * 0.42 }}
        >
          {char}
        </span>
        {status && (
          /*
           * 运行态不再用 animate-ping 角标——同一条"在跑"信息已经由画布节点的
           * 辉光和卡片边框承担，这里再闪一次只是噪音。保留纯色静态点，
           * 作为背景层的弱提示即可（动效音量表：主角=运行节点，其余安静）。
           */
          <span className="absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5">
            <span
              className={cn(
                'relative inline-flex h-2.5 w-2.5 rounded-full ring-2 ring-white',
                status === 'running' && 'bg-success',
                status === 'idle' && 'bg-sand-400',
                status === 'review' && 'bg-amber-500',
              )}
            />
          </span>
        )}
      </span>
      {showName && (
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-body-sm font-semibold text-sand-900">
            {codename}{name ? ` · ${name}` : ''}
          </span>
          {duty && <span className="truncate text-caption text-sand-500">{duty}</span>}
        </span>
      )}
    </span>
  )
}
