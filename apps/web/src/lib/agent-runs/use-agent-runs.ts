import { useEffect, useRef, useState } from 'react'
import type {
  AgentRunRecentResponse,
  AgentRunSummaryResponse,
} from '@aivoya/contracts/agent-runs'
import { createWebAgentRunsClient } from './client'

const POLL_INTERVAL_MS = 30_000

export interface AgentRunsPollState {
  /** 最近一次成功拉取的汇总；从未成功过时为 null。 */
  summary: AgentRunSummaryResponse | null
  /** 最近一次成功拉取的运行列表（未开启 includeRecent 时恒为空数组）。 */
  recent: AgentRunRecentResponse['items']
  /** 首次请求尚未返回。 */
  loading: boolean
  /** 最近一次轮询失败（网络或后端错误）。 */
  error: boolean
  /** 曾经成功过，但最近一次轮询失败——当前展示的是「上次已知」数据，而非最新数据。 */
  stale: boolean
}

export interface UseAgentRunsPollingOptions {
  /** 是否同时拉取近期运行列表（供任务流使用）；默认 false，只拉汇总。 */
  includeRecent?: boolean
  /** 近期运行列表条数，默认 20。 */
  recentLimit?: number
}

/**
 * 每 30 秒轮询一次 Agent 运行汇总（及可选的近期运行列表）。
 * 断网或后端出错时保留上一次已知数据并标记 stale，不回退到任何演示/固定数据。
 */
export function useAgentRunsPolling(options: UseAgentRunsPollingOptions = {}): AgentRunsPollState {
  const { includeRecent = false, recentLimit = 20 } = options
  const [state, setState] = useState<AgentRunsPollState>({
    summary: null,
    recent: [],
    loading: true,
    error: false,
    stale: false,
  })
  const clientRef = useRef(createWebAgentRunsClient())

  useEffect(() => {
    let cancelled = false

    async function tick() {
      try {
        const [summary, recent] = await Promise.all([
          clientRef.current.summary(),
          includeRecent ? clientRef.current.list({ limit: recentLimit }) : Promise.resolve(null),
        ])
        if (cancelled) return
        setState({
          summary,
          recent: recent ? recent.items : [],
          loading: false,
          error: false,
          stale: false,
        })
      } catch {
        if (cancelled) return
        setState((prev) => ({
          ...prev,
          loading: false,
          error: true,
          stale: prev.summary !== null,
        }))
      }
    }

    void tick()
    const iv = window.setInterval(() => {
      void tick()
    }, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(iv)
    }
  }, [includeRecent, recentLimit])

  return state
}
