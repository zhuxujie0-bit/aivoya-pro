// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { SEARCH_HISTORY_STORAGE_KEY } from '@/lib/search-history'
import Search from './Search'

const US_QUERY = '美国 Tier1 内饰采购总监'
const US_DISPLAY = 'Purchasing directors for interiors at US Tier 1 suppliers'
const US_KEYWORDS = [US_QUERY, 'Purchasing / Procurement 美国 Tier1 内饰采购总监']

const PRESETS = [
  {
    name: 'default',
    query: '帮我找德国和波兰的座椅系统制造商，目标是采购负责人，年采购规模 500 万欧元以上',
    display: 'Find seat system manufacturers in Germany and Poland, targeting procurement managers with annual purchases over €5 million',
    keywordsZh: ['帮我找德国和波兰的座椅系统制造商', '目标是采购负责人', '年采购规模 500 万欧元以上', 'Purchasing / Procurement 帮我找德国和波兰的座椅系统制造商'],
    keywordsEn: ['Seat system manufacturers in Germany and Poland', 'Targeting procurement managers', 'Annual purchases over €5 million', 'Purchasing / Procurement: seat system manufacturers in Germany and Poland'],
  },
  {
    name: 'Mexico',
    query: '墨西哥汽配经销商，有中国采购记录',
    display: 'Mexican auto parts distributors with purchasing history in China',
    keywordsZh: ['墨西哥汽配经销商', '有中国采购记录', 'Purchasing / Procurement 墨西哥汽配经销商'],
    keywordsEn: ['Mexican auto parts distributors', 'Purchasing history in China', 'Purchasing / Procurement: Mexican auto parts distributors'],
  },
  {
    name: 'United States',
    query: US_QUERY,
    display: US_DISPLAY,
    keywordsZh: US_KEYWORDS,
    keywordsEn: [US_DISPLAY, 'Purchasing / Procurement: interiors at US Tier 1 suppliers'],
  },
  {
    name: 'United Arab Emirates',
    query: '阿联酋汽配贸易商，覆盖海湾市场',
    display: 'UAE auto parts traders serving Gulf markets',
    keywordsZh: ['阿联酋汽配贸易商', '覆盖海湾市场', 'Decision maker 阿联酋汽配贸易商'],
    keywordsEn: ['UAE auto parts traders', 'Serving Gulf markets', 'Decision makers: UAE auto parts traders'],
  },
  {
    name: 'Vietnam',
    query: '越南本土制造商，模具外协需求',
    display: 'Vietnamese manufacturers seeking outsourced mold production',
    keywordsZh: ['越南本土制造商', '模具外协需求', 'Decision maker 越南本土制造商'],
    keywordsEn: ['Vietnamese manufacturers', 'Outsourced mold production needs', 'Decision makers: Vietnamese manufacturers'],
  },
  {
    name: 'Germany automation', nextPage: true,
    query: '德国工业自动化设备经销商，寻找控制系统供应商',
    display: 'German automation distributors seeking control system suppliers',
    keywordsZh: ['德国工业自动化设备经销商', '寻找控制系统供应商', 'Decision maker 德国工业自动化设备经销商'],
    keywordsEn: ['German automation distributors', 'Seeking control system suppliers', 'Decision makers: German automation distributors'],
  },
  {
    name: 'Poland furniture', nextPage: true,
    query: '波兰家具制造商，采购金属五金配件',
    display: 'Polish furniture manufacturers sourcing metal hardware',
    keywordsZh: ['波兰家具制造商', '采购金属五金配件', 'Purchasing / Procurement 波兰家具制造商'],
    keywordsEn: ['Polish furniture manufacturers', 'Sourcing metal hardware', 'Purchasing / Procurement: Polish furniture manufacturers'],
  },
  {
    name: 'Mexico packaging', nextPage: true,
    query: '墨西哥包装材料进口商，寻找中国供应商',
    display: 'Mexican packaging importers seeking suppliers in China',
    keywordsZh: ['墨西哥包装材料进口商', '寻找中国供应商', 'Decision maker 墨西哥包装材料进口商'],
    keywordsEn: ['Mexican packaging importers', 'Seeking suppliers in China', 'Decision makers: Mexican packaging importers'],
  },
  {
    name: 'Vietnam appliances', nextPage: true,
    query: '越南家电制造商，采购电机',
    display: 'Vietnamese appliance manufacturers sourcing electric motors',
    keywordsZh: ['越南家电制造商', '采购电机', 'Purchasing / Procurement 越南家电制造商'],
    keywordsEn: ['Vietnamese appliance manufacturers', 'Sourcing electric motors', 'Purchasing / Procurement: Vietnamese appliance manufacturers'],
  },
] as const

const fetcher = vi.fn<typeof fetch>()

function LanguageControls() {
  const { setLocale } = useLanguage()
  return <><button onClick={() => setLocale('en')}>English</button><button onClick={() => setLocale('zh')}>Chinese</button></>
}

function renderSearch(path = '/search') {
  return render(<LanguageProvider><MemoryRouter initialEntries={[path]}><LanguageControls /><Search /></MemoryRouter></LanguageProvider>)
}

function strategyCopy() {
  const heading = screen.getByRole('heading', { name: /Search strategy|搜索策略/ })
  const card = within(heading.closest('section')!)
  return {
    industry: card.getByText(/^(Industry|行业)$/).nextElementSibling?.textContent,
    keywords: Array.from(card.getByText(/^(Keyword matrix|关键词矩阵)$/).nextElementSibling!.children, (item) => item.textContent),
  }
}

async function generate() {
  fireEvent.click(screen.getByRole('button', { name: 'Generate search strategy' }))
  await screen.findByRole('heading', { name: /Search strategy/ })
}

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('aivoya_locale', 'en')
  fetcher.mockReset()
  fetcher.mockResolvedValue(new Response(JSON.stringify({ ok: true, results: [] }), { status: 200 }))
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((media: string) => ({
    matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('built-in search strategy presentation', () => {
  it.each(PRESETS)('localizes the $name preset while preserving its exact Chinese strategy', async (preset) => {
    renderSearch()
    if ('nextPage' in preset) fireEvent.click(screen.getByRole('button', { name: 'Next examples' }))
    if (preset.name !== 'default') fireEvent.click(screen.getByRole('button', { name: new RegExp(preset.display) }))
    await generate()

    expect(strategyCopy()).toEqual({ industry: preset.display, keywords: preset.keywordsEn })
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    expect(strategyCopy()).toEqual({ industry: preset.query, keywords: preset.keywordsZh })
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(strategyCopy()).toEqual({ industry: preset.display, keywords: preset.keywordsEn })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('keeps the generated preset provenance when the input changes before or after completion', async () => {
    renderSearch()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(US_DISPLAY) }))
    fireEvent.click(screen.getByRole('button', { name: 'Generate search strategy' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '客户原文 before completion' } })
    await screen.findByRole('heading', { name: /Search strategy/ })
    expect(strategyCopy().industry).toBe(US_DISPLAY)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '客户原文 after completion' } })
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: US_KEYWORDS })
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(strategyCopy().industry).toBe(US_DISPLAY)
    expect(screen.getByRole('textbox')).toHaveProperty('value', '客户原文 after completion')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('keeps a manually entered identical query raw after generating a preset', async () => {
    renderSearch()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(US_DISPLAY) }))
    await generate()
    expect(strategyCopy().industry).toBe(US_DISPLAY)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: US_QUERY } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate search strategy' }))
    await waitFor(() => expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: US_KEYWORDS }))
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: US_KEYWORDS })
    expect(screen.getByRole('textbox')).toHaveProperty('value', US_QUERY)
  })

  it('keeps the original preset request payload after changing presentation locale', async () => {
    renderSearch()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(US_DISPLAY) }))
    await generate()
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start search' }))

    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/search-jobs')
    expect(fetcher.mock.calls[0][1]?.method).toBe('POST')
    /*
      请求体除了原有四项，还带上从查询里拆出来的结构化检索条件：
      行业词、国家、以及决策人角色。角色用的是我们自己的词表值（'procurement'），
      Apollo 的 person_titles / seniorities 由服务端在 icp-provider-mapping 里翻译——
      浏览器不认识供应商的词。有没有角色决定走 Apollo People 还是 Company 端点，
      所以它必须进请求体。这条用例守的是「切语言不改变请求」，那一点没变。
    */
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      query: US_QUERY, limit: 1000, detailLevel: 'discovery',
      buyerType: 'Purchasing / Procurement 美国 Tier1 内饰',
      icp: { industryKeywords: ['美国 Tier1 内饰'], countries: [], role: 'procurement' },
    })
    await screen.findByRole('heading', { name: /Search strategy/ })
  })

  it('clears preset provenance when an identical query comes from history', async () => {
    localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify([{ query: US_QUERY, count: 0, at: '2026-09-09T00:00:00Z' }]))
    renderSearch()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(US_DISPLAY) }))
    await generate()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Search history (1)' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(US_QUERY) }))
    await screen.findByRole('heading', { name: /Search strategy/ })
    expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: US_KEYWORDS })
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: US_KEYWORDS })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('restores a saved history job with a read-only request instead of starting a new search', async () => {
    localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify([{
      query: US_QUERY,
      count: 0,
      jobId: 'saved-search-job',
      at: '2026-09-09T00:00:00Z',
    }]))
    fetcher.mockResolvedValue(new Response(JSON.stringify({
      ok: true,
      job: { id: 'saved-search-job', query: { query: US_QUERY } },
      results: [],
    }), { status: 200 }))
    renderSearch()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Search history (1)' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(US_QUERY) }))

    await screen.findByRole('heading', { name: /Search strategy/ })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toBe('/api/v1/search-jobs/saved-search-job/results')
    expect(fetcher.mock.calls[0][1]?.method).toBe('GET')
  })

  it('requires an explicit new search when saved history results are unavailable', async () => {
    localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify([{
      query: US_QUERY,
      count: 4,
      jobId: 'missing-search-job',
      at: '2026-09-09T00:00:00Z',
    }]))
    fetcher.mockResolvedValue(new Response(JSON.stringify({
      ok: false,
      error: { message: 'Search results are no longer available' },
    }), { status: 404 }))
    renderSearch()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Search history (1)' }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(US_QUERY) }))

    await screen.findByRole('heading', { name: /Search strategy/ })
    expect(screen.getByRole('button', { name: 'Start search' })).toBeTruthy()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][1]?.method).toBe('GET')
  })

  it('keeps a restored server query raw even when it matches a preset', async () => {
    fetcher.mockResolvedValue(new Response(JSON.stringify({
      ok: true, job: { id: 'restored-preset', query: { query: US_QUERY } }, results: [],
    }), { status: 200 }))
    renderSearch('/search?job=restored-preset')
    await screen.findByRole('heading', { name: /Search strategy/ })
    expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: [US_QUERY] })
    fireEvent.click(screen.getByRole('button', { name: 'Chinese' }))
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(strategyCopy()).toEqual({ industry: US_QUERY, keywords: [US_QUERY] })
    expect(screen.getByRole('textbox')).toHaveProperty('value', US_QUERY)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
