// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
    expect(toast.success).toHaveBeenCalledWith("导入 1 条，跳过 1 条")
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
})
