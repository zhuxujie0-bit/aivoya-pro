import { useLanguage } from '@/i18n/LanguageProvider'
import { localErrorMessage, markLocalError } from '@/i18n/local-error'
import { originalText } from '@/i18n/types'
import { useCallback, useEffect, useRef, useState } from "react"
import {
  generateGrowthSuggestions,
  getGrowthSuggestions,
  type GrowthSuggestionDto,
} from "@/lib/growth/client"

/**
 * 工作台「AI 增长建议」的实时数据。挂载即读缓存；缓存为空或已过期（stale）时，
 * 后台自动触发一次复盘 Agent 生成。所有内容来自近 30 天真实经营数据，无来源则空态，绝不编造。
 */
export interface GrowthSuggestionsState {
  /** 首次读取缓存中 */
  loading: boolean
  /** 复盘 Agent 正在生成 */
  generating: boolean
  suggestions: GrowthSuggestionDto[]
  generatedAt: string | null
  /** 生成失败等软错误提示（不阻断展示既有建议） */
  error: string | null
  /** 手动重新生成 */
  regenerate: () => void
}

export function useGrowthSuggestions(): GrowthSuggestionsState {
  const { t } = useLanguage()
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [suggestions, setSuggestions] = useState<GrowthSuggestionDto[]>([])
  const [generatedAt, setGeneratedAt] = useState<string | null>(null)
  const [error, setError] = useState<{ message?: string } | null>(null)

  const controllerRef = useRef<AbortController | null>(null)
  const generatingRef = useRef(false)

  const runGenerate = useCallback((signal: AbortSignal) => {
    if (generatingRef.current) return
    generatingRef.current = true
    setGenerating(true)
    setError(null)
    void generateGrowthSuggestions({ signal }).then((result) => {
      if (signal.aborted) return
      if (result.ok) {
        setSuggestions(result.suggestions)
        setGeneratedAt(result.generatedAt)
      } else {
        // 保留既有建议（如有），仅提示软错误。
        setSuggestions((prev) => (result.suggestions.length ? result.suggestions : prev))
        setError(result.error?.message != null ? result.error : markLocalError({ message: originalText('增长建议生成失败。') }, { key: 'dashboard.growthGenerationFailed' }))
      }
    }).finally(() => {
      if (!signal.aborted) setGenerating(false)
      generatingRef.current = false
    })
  }, [])

  const regenerate = useCallback(() => {
    const controller = controllerRef.current ?? new AbortController()
    controllerRef.current = controller
    runGenerate(controller.signal)
  }, [runGenerate])

  useEffect(() => {
    const controller = new AbortController()
    controllerRef.current = controller
    let cancelled = false

    async function load() {
      const result = await getGrowthSuggestions({ signal: controller.signal })
      if (cancelled || controller.signal.aborted) return
      setLoading(false)
      if (result.ok) {
        setSuggestions(result.suggestions)
        setGeneratedAt(result.generatedAt)
      }
      // 缓存空或已过期 → 后台生成一次（无既有建议时也会生成）。
      if (result.stale || result.suggestions.length === 0) {
        runGenerate(controller.signal)
      }
    }

    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [runGenerate])

  return { loading, generating, suggestions, generatedAt, error: error ? localErrorMessage(error, t) ?? null : null, regenerate }
}
