import { describe, expect, it } from "vitest"

import { conversationIdentityParts, mapLiveConversation, preserveSelectedConversation } from "./live-data"
import type { LiveConversationDto } from "@/lib/email/inbox-client"
import { getInboxPresentation } from "./inbox-data"

describe("live Unibox data adapter", () => {
  it("maps live incoming and outgoing messages into the existing view model", () => {
    const conversation = mapLiveConversation(dto())

    expect(conversation).toMatchObject({
      conversationId: "conversation-1",
      leadId: "lead-1",
      channel: "email",
      intent: "要资料",
      unread: 1,
      starred: true,
      read: false,
      archived: false,
      language: "English",
      subject: "Catalog request",
      customerHandle: "postmaster@szyqai.com",
      displayName: "Postmaster",
      companyName: "SZYQAI",
      customer: {
        company: "SZYQAI",
        contact: { name: "Postmaster", title: "Administrator" },
      },
      messages: [
        {
          id: "incoming-1",
          from: "customer",
          original: "Please send the catalog.",
          translated: "请发送产品目录。",
          translatedLanguage: "zh-CN",
        },
        {
          id: "outgoing-1",
          from: "me",
          text: "We will send it.",
          attachments: [
            { name: "quote.pdf", size: "3B", mimeType: "application/pdf" },
            { name: "photo.png", size: "2B", mimeType: "image/png" },
          ],
        },
      ],
      draft: {
        paragraphs: ["I can share the catalog."],
        evidence: [{ file: "knowledge-base", type: "record", summary: "A catalog exists.", confidence: 90 }],
      },
    })
  })

  it("uses the company fallback when the contact name is missing", () => {
    const conversation = mapLiveConversation(dto({
      customer: undefined,
      customerCompany: "",
      customerName: null,
      credibilityScore: null,
      maturityScore: null,
      priorityScore: null,
    }))

    // 没有联系人姓名时降级到公司名（这里是邮箱域名），并且不产出任何「未知/未识别」占位：
    // 只有公司邮箱是外贸开发信常态，写「未识别」等于把数据缺口讲成产品缺陷。
    expect(conversation.customer).toMatchObject({
      company: "szyqai.com",
      country: "",
      contact: { name: "szyqai.com", title: "邮箱联系人" },
      scores: { credibility: null, maturity: null, priority: null },
    })
    expect(conversation.displayName).toBe("szyqai.com")
    expect(conversation.dealProbability).toBeNull()
  })

  it.each([null, "", "   ", "待补全联系人"])(
    "treats the contact sentinel %j as missing without discarding the company",
    (customerName) => {
      const conversation = mapLiveConversation(dto({
        customer: undefined,
        customerName,
        customerCompany: "Buyer Manufacturing",
      }))

      expect(conversation).toMatchObject({
        displayName: "Buyer Manufacturing",
        companyName: "Buyer Manufacturing",
        customer: {
          company: "Buyer Manufacturing",
          contact: { name: "Buyer Manufacturing" },
        },
      })
    },
  )

  /**
   * 工作台「最近询盘」曾把有邮箱地址的真实会话渲染成一整片空白，用户问的是
   * 「这是真没有信息，还是加载失败？」——这正是空白最大的代价：它把两种处境画成同一个样子。
   *
   * 根因是那边自己写了一条 `?? ` 链，而这些字段在服务端类型是 string（无值时为空串），
   * `??` 只拦 null/undefined。下面这组用例把降级口径钉在这个共用函数上。
   */
  describe("会话身份的降级口径（工作台与统一回复共用）", () => {
    it("公司名是空串时继续降级，而不是把空串当成名字用掉", () => {
      const parts = conversationIdentityParts(dto({
        customer: undefined,
        customerCompany: "",
        customerName: "",
        customerHandle: "buyer@example.com",
      }))
      // 空串若被当作值，链就在第一项停住——这就是首页那片空白。
      expect(parts.companyName).toBe("example.com")
      expect(parts.handle).toBe("buyer@example.com")
    })

    it("连邮箱地址都是空串时如实返回 null，由界面兜底文案", () => {
      // 服务端 publicLiveConversation 归一化了 customerName/customerCompany，
      // **唯独 customerHandle 是原样透传的**，所以这里必须自己兜住。
      const parts = conversationIdentityParts(dto({
        customer: undefined,
        customerCompany: "",
        customerName: "",
        customerHandle: "",
      }))
      expect(parts).toEqual({ contactName: null, companyName: null, handle: null })
    })

    it("三级全空的会话给出明确兜底，而不是渲染成一行空白", () => {
      const conversation = mapLiveConversation(dto({
        customer: undefined,
        customerCompany: "",
        customerName: "",
        customerHandle: "",
      }))
      // 空白会让人以为是渲染坏了；「未知联系人」至少告诉用户我们确实没这条信息。
      expect(conversation.displayName).not.toBe("")
      expect(getInboxPresentation(conversation)?.displayName).toEqual({ key: "inbox.unknownContact" })
    })

    it("回归：有名字时不会被兜底覆盖", () => {
      const conversation = mapLiveConversation(dto())
      expect(conversation.displayName).toBe("Postmaster")
      expect(getInboxPresentation(conversation)?.displayName).toBeUndefined()
    })
  })

  it("maps only persisted lead scores and calibrated conversion probability", () => {
    const conversation = mapLiveConversation(dto({
      confidence: 0.99,
      credibilityScore: 81,
      maturityScore: null,
      priorityScore: 63,
      conversionProbability: 0.31,
      conversionState: "calibrated",
      customer: {
        company: "SZYQAI",
        country: "China",
        city: "Shenzhen",
        contactName: "Postmaster",
        contactTitle: "Administrator",
        stage: "qualified",
        scores: { credibility: 1, maturity: 2, priority: 3 },
      },
    }))

    expect(conversation.customer?.scores).toEqual({
      credibility: 81,
      maturity: null,
      priority: 63,
    })
    expect(conversation.dealProbability).toBe(31)
  })

  it("maps a qualified CRM lead to verified instead of inquiry", () => {
    const conversation = mapLiveConversation(dto({
      customer: {
        ...dto().customer!,
        stage: "qualified",
      },
      messages: [],
    }))

    expect(conversation.customer?.stage).toBe("已验证")
  })

  it.each(["", "unknown", "replied"]) (
    "does not map an unknown CRM stage %j to replied without an incoming message",
    (stage) => {
      const conversation = mapLiveConversation(dto({
        customer: {
          ...dto().customer!,
          stage,
        },
        messages: [{
          id: "outgoing-only",
          direction: "outgoing",
          text: "Following up.",
          createdAt: "2026-07-29T08:05:00.000Z",
          attachments: [],
        }],
      }))

      expect(conversation.customer?.stage).toBe("新发现")
    },
  )

  it.each(["new", "qualified", "verified", "in_campaign", "unknown"])(
    "prioritizes a real incoming message over the CRM stage %s",
    (stage) => {
    const conversation = mapLiveConversation(dto({
      customer: {
        ...dto().customer!,
        stage,
      },
      messages: [{
        id: "incoming-real",
        direction: "incoming",
        text: "Please send the catalog.",
        createdAt: "2026-07-29T08:00:00.000Z",
        attachments: [],
      }],
    }))

    expect(conversation.customer?.stage).toBe("已回复")
    expect(getInboxPresentation(conversation)?.customerStage?.key).toBe("inbox.stageReplied")
    },
  )

  it.each([
    ["new", "新发现"],
    ["qualified", "已验证"],
    ["verified", "已验证"],
    ["in_campaign", "已触达"],
  ])("keeps the base CRM stage %s when every message is outbound", (stage, expected) => {
    const conversation = mapLiveConversation(dto({
      customer: { ...dto().customer!, stage },
      messages: [{
        id: "outgoing-only",
        direction: "outgoing",
        text: "Following up.",
        createdAt: "2026-07-29T08:05:00.000Z",
        attachments: [],
      }],
    }))

    expect(conversation.customer?.stage).toBe(expected)
    const expectedKey = stage === "in_campaign" ? "inbox.stageContacted"
      : stage === "new" ? "inbox.stageNew" : "inbox.stageVerified"
    expect(getInboxPresentation(conversation)?.customerStage?.key).toBe(expectedKey)
  })

  it("keeps uncalibrated conversion empty instead of reusing classifier confidence", () => {
    const conversation = mapLiveConversation(dto({
      confidence: 0.99,
      conversionProbability: 0.99,
      conversionState: "uncalibrated",
    }))

    expect(conversation.dealProbability).toBeNull()
  })

  it("defensively ignores every poisoned CRM projection on uncertain live mail", () => {
    const conversation = mapLiveConversation(dto({
      salesCategory: "uncertain",
      customerName: "Sender Display",
      customerCompany: "Poisoned Company",
      leadId: "stale-lead",
      aiNote: "Poisoned CRM note",
      credibilityScore: 88,
      maturityScore: 77,
      priorityScore: 66,
      conversionProbability: 0.55,
      conversionState: "calibrated",
      scoreUpdatedAt: "2026-07-31T08:00:00.000Z",
      draft: { paragraphs: ["Poisoned draft"], evidence: [] },
      customer: {
        company: "Poisoned Company",
        country: "Poisoned Country",
        city: "Poisoned City",
        contactName: "Poisoned Contact",
        contactTitle: "Poisoned Title",
        stage: "qualified",
        scores: { credibility: 88, maturity: 77, priority: 66 },
      },
    }))

    expect(conversation.customer).toMatchObject({
      company: "szyqai.com",
      country: "",
      contact: { name: "Sender Display", title: "邮箱联系人" },
      scores: { credibility: null, maturity: null, priority: null },
      stage: "已回复",
    })
    // 国家/城市没探到就留空，由渲染层整段省略，不写「未知」。
    expect(conversation.city).toBe("")
    expect(conversation.aiNote).toBe("")
    expect(conversation.dealProbability).toBeNull()
    expect(conversation.draft.paragraphs).toEqual([])
  })

  it("preserves a selected live conversation or chooses the newest one", () => {
    const first = mapLiveConversation(dto({ id: "first" }))
    const second = mapLiveConversation(dto({ id: "second" }))

    expect(preserveSelectedConversation("second", [first, second])).toBe("second")
    expect(preserveSelectedConversation("missing", [first, second])).toBe("first")
    expect(preserveSelectedConversation(null, [])).toBeNull()
  })
})

function dto(overrides: Partial<LiveConversationDto> = {}): LiveConversationDto {
  return {
    id: "conversation-1",
    externalThreadId: "thread-1",
    subject: "Catalog request",
    customerName: "Postmaster",
    customerCompany: "SZYQAI",
    customerHandle: "postmaster@szyqai.com",
    intent: "要资料",
    language: "English",
    preview: "Please send the catalog.",
    unread: 1,
    starred: true,
    read: false,
    archived: false,
    aiNote: "Catalog requested.",
    confidence: 0.9,
    salesCategory: "qualified_prospect",
    salesClassificationConfidence: 0.88,
    leadId: "lead-1",
    credibilityScore: 80,
    maturityScore: 70,
    priorityScore: 90,
    conversionProbability: null,
    conversionState: "uncalibrated",
    scoreUpdatedAt: "2026-07-29T08:30:00.000Z",
    lastMessageAt: "2026-07-29T09:00:00.000Z",
    draft: {
      paragraphs: ["I can share the catalog."],
      evidence: [{ claim: "A catalog exists.", confidence: 0.9, providerId: "knowledge-base" }],
    },
    messages: [
      {
        id: "incoming-1",
        direction: "incoming",
        text: "Please send the catalog.",
        translatedText: "请发送产品目录。",
        translatedLanguage: "zh-CN",
        translatedAt: "2026-09-03T09:00:00.000Z",
        createdAt: "2026-07-29T08:00:00.000Z",
        attachments: [],
      },
      {
        id: "outgoing-1",
        direction: "outgoing",
        text: "We will send it.",
        createdAt: "2026-07-29T08:05:00.000Z",
        attachments: [
          { name: "quote.pdf", mimeType: "application/pdf", size: 3 },
          { name: "photo.png", mimeType: "image/png", size: 2 },
        ],
      },
    ],
    customer: {
      company: "SZYQAI",
      country: "China",
      city: "Shenzhen",
      contactName: "Postmaster",
      contactTitle: "Administrator",
      stage: "qualified",
      scores: { credibility: 80, maturity: 70, priority: 90 },
    },
    ...overrides,
  }
}
