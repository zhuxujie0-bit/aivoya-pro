import { useEffect, useRef, useState } from 'react'
import type { JobListItem } from '@aivoya/contracts/jobs'
import { createWebJobsClient } from './client'

const POLL_INTERVAL_MS = 30_000

export interface RelatedJobsState {
  jobs: readonly JobListItem[]
  loading: boolean
  error: boolean
  stale: boolean
}

export function useRelatedJobsPolling(limit = 50): RelatedJobsState {
  const [state, setState] = useState<RelatedJobsState>({ jobs: [], loading: true, error: false, stale: false })
  const clientRef = useRef(createWebJobsClient())

  useEffect(() => {
    let cancelled = false
    const poll = async () => {
      try {
        const response = await clientRef.current.list({ limit })
        if (cancelled) return
        setState({ jobs: response.items, loading: false, error: false, stale: false })
      } catch {
        if (cancelled) return
        setState((previous) => ({ ...previous, loading: false, error: true, stale: previous.jobs.length > 0 }))
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [limit])

  return state
}
