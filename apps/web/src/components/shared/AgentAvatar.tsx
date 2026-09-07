import { AGENT_MAP, type AgentKey } from '@/data/mock'
import { cn } from '@/lib/utils'

export type AgentStatus = 'running' | 'idle' | 'review'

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
  const def = AGENT_MAP[agent]
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <span className="relative shrink-0">
        <span
          className="flex items-center justify-center rounded-lg font-medium text-white"
          style={{ width: size, height: size, backgroundColor: def.color, fontSize: size * 0.42 }}
        >
          {def.char}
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
            {def.codename} · {def.name}
          </span>
          <span className="truncate text-caption text-sand-500">{def.duty}</span>
        </span>
      )}
    </span>
  )
}
