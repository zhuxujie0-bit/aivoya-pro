// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"

import { importTask3LeadsCsv } from "@/lib/search-leads/client"
import { ImportCsvDialog } from "./ImportCsvDialog"

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/lib/search-leads/client", () => ({
  importTask3LeadsCsv: vi.fn(),
  normalizeTask3ApiBaseUrl: (value: string | undefined) => value?.trim().replace(/\/+$/, "") ?? "",
}))

afterEach(() => {
  cleanup()
  localStorage.removeItem('aivoya_locale')
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe("ImportCsvDialog", () => {
  it("uploads the untouched file text, reports server counts, and notifies the parent to refresh", async () => {
    const csv = 'company,email\r\n"Acme, Inc.",buyer@acme.example\r\n'
    vi.mocked(importTask3LeadsCsv).mockResolvedValueOnce({ ok: true, imported: 1, skipped: 1, errors: [] })
    const onImported = vi.fn()
    const onOpenChange = vi.fn()
    render(<ImportCsvDialog open onOpenChange={onOpenChange} onImported={onImported} />)
    expect(screen.getByText(/邮箱/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText("选择 CSV 文件"), {
      target: { files: [new File([csv], "leads.csv", { type: "text/csv" })] },
    })

    await waitFor(() => expect(importTask3LeadsCsv).toHaveBeenCalledWith(csv, { apiBaseUrl: "" }))
    expect(onImported).toHaveBeenCalledWith({ imported: 1, skipped: 1, errors: [] })
    expect(toast.success).toHaveBeenCalledWith("导入 1 家，跳过 1 家")
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it("keeps the dialog open and shows the server error when import fails", async () => {
    vi.mocked(importTask3LeadsCsv).mockResolvedValueOnce({
      ok: false,
      error: { message: "CSV 格式无效" },
    } as Awaited<ReturnType<typeof importTask3LeadsCsv>>)
    const onOpenChange = vi.fn()
    render(<ImportCsvDialog open onOpenChange={onOpenChange} onImported={() => undefined} />)

    fireEvent.change(screen.getByLabelText("选择 CSV 文件"), {
      target: { files: [new File(["bad"], "leads.csv", { type: "text/csv" })] },
    })

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("导入失败", { description: "CSV 格式无效" }))
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it("parses an uploaded .xlsx workbook into CSV and imports it", async () => {
    const XLSX = await import("xlsx")
    const sheet = XLSX.utils.aoa_to_sheet([["company", "email"], ["Acme, Inc.", "buyer@acme.example"]])
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, sheet, "Sheet1")
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as Uint8Array
    vi.mocked(importTask3LeadsCsv).mockResolvedValueOnce({ ok: true, imported: 1, skipped: 0, errors: [] })
    const onImported = vi.fn()
    render(<ImportCsvDialog open onOpenChange={() => undefined} onImported={onImported} />)

    fireEvent.change(screen.getByLabelText("选择 CSV 文件"), {
      target: { files: [new File([bytes], "leads.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    })

    await waitFor(() => expect(importTask3LeadsCsv).toHaveBeenCalledTimes(1))
    const [csvArg] = vi.mocked(importTask3LeadsCsv).mock.calls[0]
    expect(csvArg).toContain("company,email")
    expect(csvArg).toContain("buyer@acme.example")
    expect(onImported).toHaveBeenCalledWith({ imported: 1, skipped: 0, errors: [] })
  })
})

function LocaleControl() {
  const { setLocale } = useLanguage()
  return <button data-testid="locale-en" onClick={() => setLocale('en')}>English</button>
}

it('uses the completion locale for a deferred import and preserves uploaded bytes', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof importTask3LeadsCsv>>>()
  vi.mocked(importTask3LeadsCsv).mockReturnValueOnce(pending.promise)
  const csv = '公司,联系人\n中文公司,中文姓名\n'
  render(<LanguageProvider><LocaleControl /><ImportCsvDialog open onOpenChange={() => undefined} onImported={() => undefined} /></LanguageProvider>)
  fireEvent.change(screen.getByLabelText('选择 CSV 文件'), { target: { files: [new File([csv], '中文.csv', { type: 'text/csv' })] } })
  await waitFor(() => expect(importTask3LeadsCsv).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByTestId('locale-en'))
  expect(screen.getByRole('dialog', { name: 'Import CSV' })).toBeTruthy()
  await act(async () => pending.resolve({ ok: true, imported: 1, skipped: 0, errors: [] }))
  expect(toast.success).toHaveBeenCalledWith('Imported 1; skipped 0')
  expect(importTask3LeadsCsv).toHaveBeenCalledExactlyOnceWith(csv, { apiBaseUrl: '' })
})
