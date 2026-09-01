import { useEffect, useState } from 'react'

export interface BoardRuntime {
  readonly schemaVersion: number
  readonly updatedAt: string
  readonly browser: Record<string, unknown>
  readonly account: Record<string, unknown> | null
  readonly job: Record<string, unknown>
  readonly currentRecord: Record<string, unknown> | null
  readonly recentResults: readonly Record<string, unknown>[]
}

export interface BoardState {
  readonly runtime: BoardRuntime
}

export type BoardConnection = 'connecting' | 'connected' | 'error'

export interface PollingOptions {
  readonly fetchState: () => Promise<BoardState>
  readonly onState: (state: BoardState) => void
  readonly onError?: (error: unknown) => void
  readonly intervalMs?: number
}

export function startBoardPolling({
  fetchState,
  onState,
  onError,
  intervalMs = 1_000,
}: PollingOptions): () => void {
  let stopped = false
  const poll = async () => {
    try {
      onState(await fetchState())
    } catch (error) {
      onError?.(error)
    }
  }
  void poll()
  const timer = window.setInterval(() => {
    if (!stopped) void poll()
  }, intervalMs)
  return () => {
    stopped = true
    window.clearInterval(timer)
  }
}

async function fetchBoardState(): Promise<BoardState> {
  const response = await fetch('/api/state', {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`状态读取失败：${response.status}`)
  return response.json() as Promise<BoardState>
}

export function useBoardState(): {
  readonly state: BoardState | null
  readonly connection: BoardConnection
} {
  const [state, setState] = useState<BoardState | null>(null)
  const [connection, setConnection] = useState<BoardConnection>('connecting')

  useEffect(() => startBoardPolling({
    fetchState: fetchBoardState,
    onState: (nextState) => {
      setState(nextState)
      setConnection('connected')
    },
    onError: () => setConnection('error'),
  }), [])

  return { state, connection }
}
