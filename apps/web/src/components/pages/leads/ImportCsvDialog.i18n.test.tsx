// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LanguageProvider } from '@/i18n/LanguageProvider'
import { LanguageToggle } from '@/i18n/LanguageToggle'
import {
  createInMemorySearchLeadsRepository,
  createSearchLeadsServerContext,
  handleSearchLeadsApiRequest,
} from '@/server/search-leads-api'
import { ImportCsvDialog } from './ImportCsvDialog'

const templates = {
  zh: {
    header: '公司,官网,国家,国家ISO,角色,联系人,职位,邮箱,来源',
    example: 'Nordwind Automotive GmbH,nordwind.example,德国,DE,座椅系统制造商,Jan Becker,采购经理,jan@nordwind.example,导入',
    filename: 'aivoya-客户导入模板.csv',
    download: '下载模板',
    country: '德国',
    title: '采购经理',
    source: '导入',
  },
  en: {
    header: 'Company,Website,Country,Country ISO,Role,Contact,Title,Email,Source',
    example: 'Nordwind Automotive GmbH,nordwind.example,Germany,DE,Seating system manufacturer,Jan Becker,Procurement Manager,jan@nordwind.example,Import',
    filename: 'aivoya-customer-import-template.csv',
    download: 'Download template',
    country: 'Germany',
    title: 'Procurement Manager',
    source: 'Import',
  },
}

afterEach(() => {
  cleanup()
  localStorage.removeItem('aivoya_locale')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function readBlob(blob: Blob): Promise<string> {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = reject
    reader.readAsArrayBuffer(blob)
  })
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(buffer)
}

describe('Import CSV template languages', () => {
  it.each(['zh', 'en'] as const)('displays and downloads the %s template that the actual importer accepts', async (locale) => {
    localStorage.setItem('aivoya_locale', locale)
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:template-test')
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL
      static revokeObjectURL = vi.fn()
    })
    let filename = ''
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download
    })
    render(<LanguageProvider><ImportCsvDialog open onOpenChange={() => undefined} onImported={() => undefined} /></LanguageProvider>)
    const expected = templates[locale]
    expect(screen.getByText(expected.header)).toBeTruthy()
    expect(screen.getByText(expected.example)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: expected.download }))
    const csv = await readBlob(createObjectURL.mock.calls[0][0])
    expect(csv).toBe(`\uFEFF${expected.header}\n${expected.example}\n`)
    expect(filename).toBe(expected.filename)

    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ repository })
    const response = await handleSearchLeadsApiRequest(new Request('https://aivoya.test/api/v1/leads/imports', {
      method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv,
    }), context)
    expect(await response.json()).toEqual({ ok: true, imported: 1, skipped: 0, errors: [] })
    const leads = await handleSearchLeadsApiRequest(new Request('https://aivoya.test/api/v1/leads'), context)
    expect(await leads.json()).toMatchObject({ leads: [{
      company: { name: 'Nordwind Automotive GmbH', website: 'https://nordwind.example', country: expected.country },
      contact: { fullName: 'Jan Becker', title: expected.title, email: 'jan@nordwind.example' },
      evidence: [{ providerId: expected.source }],
    }] })
  })

  it('updates the template while the dialog remains open', () => {
    render(<LanguageProvider>
      <LanguageToggle />
      <ImportCsvDialog open onOpenChange={() => undefined} onImported={() => undefined} />
    </LanguageProvider>)
    expect(screen.getByText(templates.zh.example)).toBeTruthy()
    fireEvent.click(screen.getByText('EN'))
    expect(screen.getByText(templates.en.header)).toBeTruthy()
    expect(screen.getByText(templates.en.example)).toBeTruthy()
    fireEvent.click(screen.getByText('中文'))
    expect(screen.getByText(templates.zh.header)).toBeTruthy()
    expect(screen.getByText(templates.zh.example)).toBeTruthy()
  })

  it('uploads Chinese user data unchanged in English, including values identical to the built-in example', async () => {
    localStorage.setItem('aivoya_locale', 'en')
    vi.stubEnv('VITE_API_BASE_URL', '')
    const csv = `${templates.zh.header}\r\n${templates.zh.example}\r\n`
    let uploaded = ''
    const repository = createInMemorySearchLeadsRepository()
    const context = createSearchLeadsServerContext({ repository })
    vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
      uploaded = String(init.body)
      return handleSearchLeadsApiRequest(new Request(`https://aivoya.test${input}`, init), context)
    })
    const onImported = vi.fn()
    render(<LanguageProvider><ImportCsvDialog open onOpenChange={() => undefined} onImported={onImported} /></LanguageProvider>)
    fireEvent.change(screen.getByLabelText('Choose CSV file'), {
      target: { files: [new File([csv], 'user-leads.csv', { type: 'text/csv' })] },
    })
    await waitFor(() => expect(onImported).toHaveBeenCalledWith({ imported: 1, skipped: 0, errors: [] }))
    expect(uploaded).toBe(csv)
    const leads = await handleSearchLeadsApiRequest(new Request('https://aivoya.test/api/v1/leads'), context)
    expect(await leads.json()).toMatchObject({ leads: [{
      company: { name: 'Nordwind Automotive GmbH', country: '德国' },
      contact: { fullName: 'Jan Becker', title: '采购经理', email: 'jan@nordwind.example' },
      evidence: [{ providerId: '导入' }],
    }] })
  })
})
