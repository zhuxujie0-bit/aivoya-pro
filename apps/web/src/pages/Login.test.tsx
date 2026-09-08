// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import Login from "./Login"

vi.mock("playcaptcha", () => ({
  ClawCaptcha: ({ onVerify, assetBase }: { onVerify: () => void; assetBase?: string }) => (
    <button type="button" data-asset-base={assetBase} onClick={onVerify}>完成抓取验证</button>
  ),
}))

beforeEach(() => {
  const values = new Map<string, string>()
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  })
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("production login", () => {
  it("does not blame the password when the login service fails", async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'INTERNAL_ERROR' }), { status: 500 }))
    render(<MemoryRouter><Login /></MemoryRouter>)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('邮箱'), 'owner@example.com')
    await user.type(screen.getByLabelText('密码'), 'correct-password')
    await user.click(screen.getByRole('button', { name: '登 录' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('登录服务暂时不可用'))
    expect(screen.getByRole('alert').textContent).not.toContain('密码错误')
  })

  it("distinguishes a workspace read failure after successful password verification", async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false })))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
    render(<MemoryRouter><Login /></MemoryRouter>)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('邮箱'), 'owner@example.com')
    await user.type(screen.getByLabelText('密码'), 'correct-password')
    await user.click(screen.getByRole('button', { name: '登 录' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('工作区信息暂时不可用'))
  })

  it("opens an honest recovery path using the published support address", async () => {
    render(<MemoryRouter><Login /></MemoryRouter>)
    await userEvent.setup().click(screen.getByRole('button', { name: '忘记密码？' }))
    expect(screen.getByRole('dialog', { name: '找回账号访问权限' })).toBeTruthy()
    expect(screen.getByText('hello@engintel.ai')).toBeTruthy()
  })
  it("exposes stable browser password-manager semantics", () => {
    render(<MemoryRouter><Login /></MemoryRouter>)

    const emailInput = screen.getByLabelText("邮箱") as HTMLInputElement
    const passwordInput = screen.getByLabelText("密码") as HTMLInputElement

    expect(emailInput.form).toBe(passwordInput.form)
    expect(emailInput.form?.getAttribute("autocomplete")).toBe("on")
    expect(emailInput.id).toBe("email")
    expect(emailInput.name).toBe("email")
    expect(emailInput.autocomplete).toBe("username")
    expect(passwordInput.id).toBe("current-password")
    expect(passwordInput.name).toBe("password")
    expect(passwordInput.autocomplete).toBe("current-password")
  })

  it("asks the server, completes a required challenge, then sends the one-time proof with credentials", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({
        challengeRequired: true,
        challengeId: "c".repeat(43),
      }), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ proof: "p".repeat(43) }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: "owner@example.com",
          displayName: "Owner",
          locale: "zh-CN",
        },
        tenant: {
          id: "22222222-2222-4222-8222-222222222222",
          slug: "example",
          name: "Example",
          timezone: "Asia/Shanghai",
          locale: "zh-CN",
          accountManagerName: null,
          accountManagerEmail: null,
        },
        membership: { id: "33333333-3333-4333-8333-333333333333", roles: ["tenant_admin"] },
        permissions: [],
        subscription: null,
        entitlements: [],
        sessionExpiresAt: "2026-09-18T00:00:00.000Z",
      }), { status: 200, headers: { "Content-Type": "application/json" } }))

    render(<MemoryRouter><Login /></MemoryRouter>)

    expect(screen.queryByText("演示模式")).toBeNull()
    expect((screen.getByLabelText("邮箱") as HTMLInputElement).value).toBe("")

    const user = userEvent.setup()
    await user.type(screen.getByLabelText("邮箱"), "owner@example.com")
    await user.type(screen.getByLabelText("密码"), "correct-password")
    await user.click(screen.getByRole("button", { name: "登 录" }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/auth/login-intent")
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      email: "owner@example.com",
      remember: true,
    })
    expect(screen.getByRole("dialog", { name: "请完成人机验证" })).toBeTruthy()

    // 玩具图必须跟随 vite base 解析。ClawCaptcha 默认的绝对路径 '/toys/' 会在
    // 子路径部署下 404，导致验证框弹出但娃娃机里空无一物。
    const captchaButton = screen.getByRole("button", { name: "完成抓取验证" })
    // 断言 prop 存在且由 BASE_URL 推导：删掉这个 prop 会让属性变成 null，用例即失败。
    expect(captchaButton.getAttribute("data-asset-base")).toBe(`${import.meta.env.BASE_URL}toys/`)

    await user.click(captchaButton)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v1/auth/human-verification")
    expect(fetchMock.mock.calls[2]?.[0]).toBe("/api/v1/auth/login")
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({
      email: "owner@example.com",
      password: "correct-password",
      remember: true,
      humanVerificationProof: "p".repeat(43),
    })
    expect(fetchMock.mock.calls[3]?.[0]).toBe("/api/v1/me")
  })

  it("signs in directly when the server recognizes a trusted low-risk browser", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        user: { id: "11111111-1111-4111-8111-111111111111", email: "owner@example.com", displayName: "Owner" },
        membership: { roles: ["tenant_admin"] },
      }), { status: 200, headers: { "Content-Type": "application/json" } }))

    render(<MemoryRouter><Login /></MemoryRouter>)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText("邮箱"), "owner@example.com")
    await user.type(screen.getByLabelText("密码"), "correct-password")
    await user.click(screen.getByRole("button", { name: "登 录" }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    expect(screen.queryByRole("dialog", { name: "请完成人机验证" })).toBeNull()
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/v1/auth/login-intent", "/api/v1/auth/login", "/api/v1/me",
    ])
  })

  it("derives member functions from the real /me permission keys", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ challengeRequired: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        user: {
          id: "11111111-1111-4111-8111-111111111111",
          email: "launch-001@aivoya.syzqai.com",
          displayName: "Aivoya 特邀先享 · LP-001",
        },
        membership: { roles: ["sales"] },
        // 功能集合从真实权限键反解（不再按角色名推测）——这组键覆盖全部业务功能。
        permissions: [
          "tenant.read",
          "lead.read", "lead.manage",
          "job.create", "job.read",
          "campaign.read", "campaign.manage",
          "inbox.read", "inbox.manage",
          "content.read", "content.manage",
          "usage.read",
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } }))

    render(<MemoryRouter><Login /></MemoryRouter>)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText("邮箱"), "launch-001@aivoya.syzqai.com")
    await user.type(screen.getByLabelText("密码"), "correct-password")
    await user.click(screen.getByRole("button", { name: "登 录" }))

    await waitFor(() => {
      expect(JSON.parse(String(window.localStorage.getItem("aivoya.team.session.v1")))).toMatchObject({
        role: "member",
        functions: ["leads", "discovery", "campaigns", "inbox", "analytics"],
      })
    })
  })

  it("lets the user cancel human verification without sending credentials", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({
      challengeRequired: true,
      challengeId: "c".repeat(43),
    }), { status: 200, headers: { "Content-Type": "application/json" } }))
    render(<MemoryRouter><Login /></MemoryRouter>)

    const user = userEvent.setup()
    await user.type(screen.getByLabelText("邮箱"), "owner@example.com")
    await user.type(screen.getByLabelText("密码"), "correct-password")
    await user.click(screen.getByRole("button", { name: "登 录" }))
    await user.click(screen.getByRole("button", { name: "取消验证" }))

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "请完成人机验证" })).toBeNull()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/auth/login-intent")
  })
})
