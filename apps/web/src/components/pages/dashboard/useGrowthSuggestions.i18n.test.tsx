// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { useGrowthSuggestions } from './useGrowthSuggestions'

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('aivoya_locale', 'en')
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('renders a local growth-service failure in the active locale without refetching', async () => {
  const fetcher = vi.fn(async () => { throw new TypeError('Failed to fetch') })
  vi.stubGlobal('fetch', fetcher)
  const { result } = renderHook(() => ({ ...useGrowthSuggestions(), ...useLanguage() }), { wrapper: LanguageProvider })
  await waitFor(() => expect(result.current.error).toBeTruthy())
  expect(result.current.error).toBe('Could not connect to the growth suggestions service. Please try again later.')
  act(() => result.current.setLocale('zh'))
  expect(result.current.error).toBe('无法连接增长建议服务，请稍后重试。')
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it.each(['无法连接增长建议服务，请稍后重试。', ''])('preserves API error text %j across locale changes', async (message) => {
  const fetcher = vi.fn(async () => Response.json({ ok: false, suggestions: [], generatedAt: null, error: { message } }))
  vi.stubGlobal('fetch', fetcher)
  const { result } = renderHook(() => ({ ...useGrowthSuggestions(), ...useLanguage() }), { wrapper: LanguageProvider })
  await waitFor(() => expect(result.current.error).not.toBeNull())
  expect(result.current.error).toBe(message)
  act(() => result.current.setLocale('zh'))
  expect(result.current.error).toBe(message)
  expect(fetcher).toHaveBeenCalledTimes(2)
})
