// @vitest-environment jsdom
import { LanguageProvider, useLanguage } from '@/i18n/LanguageProvider'
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { toast } from "sonner"

import { ManualCustomerDialog } from "./ManualCustomerDialog"
import { createManualCustomer } from "@/lib/search-leads/client"

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/search-leads/client", () => ({
  createManualCustomer: vi.fn(),
  normalizeTask3ApiBaseUrl: (value: string | undefined) => value?.trim().replace(/\/+$/, "") ?? "",
}))

afterEach(() => {
  cleanup()
  localStorage.removeItem('aivoya_locale')
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe("ManualCustomerDialog", () => {
  it("renders the approved company and primary-contact fields", () => {
    render(<ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} />)

    expect(screen.getByRole("dialog", { name: "添加客户" })).toBeTruthy()
    expect(screen.getByText("公司信息")).toBeTruthy()
    expect(screen.getByText("主要联系人")).toBeTruthy()
    for (const label of [
      "公司名称", "公司网站", "行业 / 分类", "国家", "省 / 州", "城市", "详细地址", "公司电话",
      "联系人姓名", "职位", "邮箱", "联系电话", "LinkedIn 链接",
    ]) expect(screen.getByLabelText(new RegExp(`^${label}`))).toBeTruthy()
    expect(screen.getByLabelText(/^公司名称/).getAttribute("aria-required")).toBe("true")
    expect(screen.getByLabelText(/^联系人姓名/).getAttribute("aria-required")).toBe("true")
  })

  it("keeps the form open and preserves entered values when required fields are missing", async () => {
    const create = vi.mocked(createManualCustomer)
    render(<ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} />)

    fireEvent.change(screen.getByLabelText(/^公司名称/), { target: { value: "Northwind" } })
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    expect(create).not.toHaveBeenCalled()
    expect((screen.getByLabelText(/^公司名称/) as HTMLInputElement).value).toBe("Northwind")
    expect(screen.getByText("联系人姓名为必填项")).toBeTruthy()
    const contact = screen.getByLabelText(/^联系人姓名/)
    expect(contact.getAttribute("aria-describedby")).toBe("manual-customer-contact-fullName-error")
    expect(document.getElementById("manual-customer-contact-fullName-error")?.textContent).toBe("联系人姓名为必填项")
  })

  it("uses the configured normalized API base URL for a manual save", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.aivoya.test///")
    const create = vi.mocked(createManualCustomer)
    create.mockResolvedValueOnce({ ok: true, lead: savedLead(), duplicate: false })
    render(<ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} />)

    fillRequiredFields()
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
      company: expect.objectContaining({ name: "Northwind" }),
      contact: expect.objectContaining({ fullName: "Jan Becker" }),
    }), { apiBaseUrl: "https://api.aivoya.test" }))
  })

  it("uses server-style whitespace normalization only to validate without changing the submitted form", async () => {
    const create = vi.mocked(createManualCustomer)
    create.mockResolvedValueOnce({ ok: true, lead: savedLead(), duplicate: false })
    render(<ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} />)
    const companyName = `Northwind${" ".repeat(200)}Systems`
    const contactName = `Jan${" ".repeat(200)}Becker`

    fireEvent.change(screen.getByLabelText(/^公司名称/), { target: { value: companyName } })
    fireEvent.change(screen.getByLabelText(/^联系人姓名/), { target: { value: contactName } })
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
      company: expect.objectContaining({ name: companyName }),
      contact: expect.objectContaining({ fullName: contactName }),
    }), expect.any(Object)))
  })

  it("blocks malformed client URLs and emails before calling the API", () => {
    const create = vi.mocked(createManualCustomer)
    render(<ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} />)

    fillRequiredFields()
    fireEvent.change(screen.getByLabelText(/^公司网站/), { target: { value: "javascript:alert(1)" } })
    fireEvent.change(screen.getByLabelText(/^邮箱/), { target: { value: "jan@invalid" } })
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    expect(create).not.toHaveBeenCalled()
    expect(screen.getByText("请输入有效的 http 或 https 链接")).toBeTruthy()
    expect(screen.getByText("请输入有效的商务邮箱")).toBeTruthy()
  })

  it("accepts a bare company domain and submits its normalized HTTPS URL", async () => {
    const create = vi.mocked(createManualCustomer)
    create.mockResolvedValueOnce({ ok: true, lead: savedLead(), duplicate: false })
    render(<ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} />)

    fillRequiredFields()
    fireEvent.change(screen.getByLabelText(/^公司网站/), { target: { value: "www.northwind.example/catalog" } })
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
      company: expect.objectContaining({ website: "https://www.northwind.example/catalog" }),
    }), expect.any(Object)))
  })

  it("submits once, saves a new customer, and resets after it closes", async () => {
    const create = vi.mocked(createManualCustomer)
    const deferred = deferredResponse()
    create.mockReturnValueOnce(deferred.promise)
    const onOpenChange = vi.fn()
    const onSaved = vi.fn()
    render(<ManualCustomerDialog open onOpenChange={onOpenChange} onSaved={onSaved} />)

    fillRequiredFields()
    const save = screen.getByRole("button", { name: "保存客户" }) as HTMLButtonElement
    fireEvent.click(save)
    fireEvent.click(save)

    expect(create).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "保存中…" })).toBeTruthy()
    expect((screen.getByRole("button", { name: "保存中…" }) as HTMLButtonElement).disabled).toBe(true)

    deferred.resolve({ ok: true, lead: savedLead(), duplicate: false })

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ lead: savedLead(), duplicate: false }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(toast.success).toHaveBeenCalledWith("客户已添加")
  })

  it("keeps the entered form open after a server failure", async () => {
    const create = vi.mocked(createManualCustomer)
    create.mockResolvedValueOnce({
      ok: false,
      error: { message: "保存失败" },
    } as Awaited<ReturnType<typeof createManualCustomer>>)
    const onOpenChange = vi.fn()
    render(<ManualCustomerDialog open onOpenChange={onOpenChange} onSaved={() => undefined} />)

    fillRequiredFields()
    fireEvent.change(screen.getByLabelText(/^邮箱/), { target: { value: "jan@example.com" } })
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    await waitFor(() => expect(screen.getByText("保存失败")).toBeTruthy())
    expect((screen.getByLabelText(/^邮箱/) as HTMLInputElement).value).toBe("jan@example.com")
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })

  it("reports a duplicate update and resets the form for the next customer", async () => {
    const create = vi.mocked(createManualCustomer)
    create.mockResolvedValueOnce({ ok: true, lead: savedLead(), duplicate: true })
    const onSaved = vi.fn()
    render(<DialogHarness onSaved={onSaved} />)

    fillRequiredFields()
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ lead: savedLead(), duplicate: true }))
    expect(toast.success).toHaveBeenCalledWith("已更新现有客户")
    fireEvent.click(screen.getByRole("button", { name: "重新打开" }))
    expect((screen.getByLabelText(/^公司名称/) as HTMLInputElement).value).toBe("")
    expect((screen.getByLabelText(/^联系人姓名/) as HTMLInputElement).value).toBe("")
  })

  it("does not update or toast after it unmounts while saving", async () => {
    const create = vi.mocked(createManualCustomer)
    const deferred = deferredResponse()
    create.mockReturnValueOnce(deferred.promise)
    const onOpenChange = vi.fn()
    const onSaved = vi.fn()
    const view = render(<ManualCustomerDialog open onOpenChange={onOpenChange} onSaved={onSaved} />)

    fillRequiredFields()
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))
    view.unmount()
    deferred.resolve({ ok: true, lead: savedLead(), duplicate: true })

    await Promise.resolve()
    await Promise.resolve()
    expect(onSaved).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("ignores a resolved save after closing, then allows a later retry", async () => {
    const create = vi.mocked(createManualCustomer)
    const deferred = deferredResponse()
    create.mockReturnValueOnce(deferred.promise)
    const onSaved = vi.fn()
    render(<DialogHarness onSaved={onSaved} />)

    fillRequiredFields()
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    deferred.resolve({ ok: true, lead: savedLead(), duplicate: false })

    await Promise.resolve()
    await Promise.resolve()
    expect(onSaved).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "重新打开" }))
    expect((screen.getByRole("button", { name: "保存客户" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("does not surface a rejected save after the dialog itself closes and reopens", async () => {
    const create = vi.mocked(createManualCustomer)
    const deferred = deferredResponse()
    create.mockReturnValueOnce(deferred.promise)
    render(<DialogHarness onSaved={() => undefined} />)

    fillRequiredFields()
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))
    fireEvent.click(screen.getByRole("button", { name: "Close" }))
    deferred.reject(new Error("过期保存失败"))
    await Promise.resolve()
    await Promise.resolve()

    fireEvent.click(screen.getByRole("button", { name: "重新打开" }))
    expect(screen.queryByRole("alert")).toBeNull()
    expect((screen.getByRole("button", { name: "保存客户" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("invalidates a request when the controlled open prop closes externally", async () => {
    const create = vi.mocked(createManualCustomer)
    const deferred = deferredResponse()
    create.mockReturnValueOnce(deferred.promise)
    const onOpenChange = vi.fn()
    const view = render(<ManualCustomerDialog open onOpenChange={onOpenChange} onSaved={() => undefined} />)

    fillRequiredFields()
    fireEvent.click(screen.getByRole("button", { name: "保存客户" }))
    view.rerender(<ManualCustomerDialog open={false} onOpenChange={onOpenChange} onSaved={() => undefined} />)
    deferred.reject(new Error("外部关闭后的过期错误"))
    await Promise.resolve()
    await Promise.resolve()
    view.rerender(<ManualCustomerDialog open onOpenChange={onOpenChange} onSaved={() => undefined} />)

    expect(screen.queryByRole("alert")).toBeNull()
    expect((screen.getByRole("button", { name: "保存客户" }) as HTMLButtonElement).disabled).toBe(false)
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})

function DialogHarness({ onSaved }: { onSaved: (input: { lead: unknown; duplicate: boolean }) => void }) {
  const [open, setOpen] = useState(true)
  return <>
    <button type="button" onClick={() => setOpen(true)}>重新打开</button>
    <ManualCustomerDialog open={open} onOpenChange={setOpen} onSaved={onSaved} />
  </>
}

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText(/^公司名称/), { target: { value: "Northwind" } })
  fireEvent.change(screen.getByLabelText(/^联系人姓名/), { target: { value: "Jan Becker" } })
}

function savedLead() {
  return { id: "manual-1", company: { name: "Northwind" }, contact: { fullName: "Jan Becker" }, evidence: [] }
}

function deferredResponse() {
  let resolve!: (value: { ok: true; lead: ReturnType<typeof savedLead>; duplicate: boolean }) => void
  let reject!: (error: Error) => void
  const promise = new Promise<{ ok: true; lead: ReturnType<typeof savedLead>; duplicate: boolean }>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return {
    promise,
    resolve: (value: { ok: true; lead: ReturnType<typeof savedLead>; duplicate: boolean }) => resolve(value),
    reject: (error: Error) => reject(error),
  }
}

function LocaleControl() {
  const { setLocale } = useLanguage()
  return <button data-testid="locale-en" onClick={() => setLocale('en')}>English</button>
}

it('uses the completion locale for a deferred customer save without resubmission', async () => {
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof createManualCustomer>>>()
  vi.mocked(createManualCustomer).mockReturnValueOnce(pending.promise)
  render(<LanguageProvider><LocaleControl /><ManualCustomerDialog open onOpenChange={() => undefined} onSaved={() => undefined} /></LanguageProvider>)
  fillRequiredFields()
  fireEvent.click(screen.getByRole('button', { name: '保存客户' }))
  fireEvent.click(screen.getByTestId('locale-en'))
  expect((screen.getByDisplayValue('Jan Becker') as HTMLInputElement).value).toBe('Jan Becker')
  await act(async () => pending.resolve({ ok: true, lead: savedLead(), duplicate: false }))
  expect(toast.success).toHaveBeenCalledWith('Customer added')
  expect(createManualCustomer).toHaveBeenCalledOnce()
})
