import { describe, expect, it } from "vitest"

import { isDisposableEmail, isEmailSyntaxValid } from "./email-syntax"

describe("isEmailSyntaxValid", () => {
  it.each([
    "morgan.chen@littlerockhvacsupply.example",
    "1254406948@qq.com",
    "first+tag@sub.domain.co.uk",
    "a@b.io",
    "user_name-1@my-company.com",
  ])("accepts a real address: %s", (email) => {
    expect(isEmailSyntaxValid(email)).toBe(true)
  })

  it("rejects the punycode emoji domain that got through in the seventh round", () => {
    // 浏览器把 `rox@69.com👍` 转成了这个；旧正则只要求「有 @、有点、无空格」，全部满足。
    expect(isEmailSyntaxValid("ericminglerox@69.xn--com-3113b")).toBe(false)
  })

  it.each([
    ["没有 @", "morgan.chen"],
    ["两个 @", "a@b@c.com"],
    ["没有顶级域", "user@localhost"],
    ["顶级域只有一位", "user@example.c"],
    ["顶级域含数字", "user@example.c0m"],
    ["域名标签以连字符开头", "user@-example.com"],
    ["本地部分以点结尾", "user.@example.com"],
    ["本地部分有连续点", "us..er@example.com"],
    ["含空格", "user name@example.com"],
    ["空字符串", ""],
    ["只有空白", "   "],
  ])("rejects %s", (_label, email) => {
    expect(isEmailSyntaxValid(email)).toBe(false)
  })

  it("rejects an address longer than the transport allows", () => {
    expect(isEmailSyntaxValid(`${"a".repeat(250)}@example.com`)).toBe(false)
  })

  it("ignores surrounding whitespace and case", () => {
    expect(isEmailSyntaxValid("  Morgan.Chen@Example.COM  ")).toBe(true)
  })
})

describe("isDisposableEmail", () => {
  it("flags a known throwaway domain", () => {
    expect(isDisposableEmail("someone@mailinator.com")).toBe(true)
  })

  it("does not flag a real mailbox", () => {
    // 名单刻意短：漏判一个一次性邮箱，好过把真实客户标成一次性的。
    expect(isDisposableEmail("1254406948@qq.com")).toBe(false)
    expect(isDisposableEmail("buyer@littlerockhvacsupply.example")).toBe(false)
  })

  it("returns false rather than throwing on a malformed value", () => {
    expect(isDisposableEmail("not-an-address")).toBe(false)
  })
})
