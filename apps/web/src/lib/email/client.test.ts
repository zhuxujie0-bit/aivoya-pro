import { describe, expect, it } from "vitest"
import { testChannelAccount } from "./client"

describe("email client", () => {
  it("returns a usable error when the email API request is interrupted", async () => {
    const result = await testChannelAccount({
      providerId: "alibaba-mail",
      email: "sales@example.com",
      authSecret: "app-password",
    }, {
      fetch: async () => {
        throw new TypeError("Failed to fetch")
      },
    })

    expect(result).toEqual({
      ok: false,
      error: {
        message: "无法连接邮件服务，请确认服务正在运行后重试。",
      },
    })
  })
})
