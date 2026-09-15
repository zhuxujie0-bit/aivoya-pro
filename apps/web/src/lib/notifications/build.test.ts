import { describe, expect, it } from "vitest"

import { buildNotifications, formatRelativeTime } from "./build"
import type { LiveConversationDto } from "@/lib/email/inbox-client"
import type { CampaignDto } from "@/lib/campaigns/client"

function conv(overrides: Partial<LiveConversationDto>): LiveConversationDto {
  return {
    id: "c1",
    externalThreadId: "t1",
    subject: "s",
    customerName: "Someone",
    customerHandle: "h",
    intent: "询盘",
    language: "en",
    preview: "p",
    unread: 0,
    confidence: 0.9,
    lastMessageAt: "2026-08-31T00:00:00.000Z",
    messages: [],
    ...overrides,
  }
}

function metrics(sent: number): CampaignDto["metrics"] {
  return { sent, openRate: null, replyRate: null, bounceRate: null, replied: 0, bounced: 0, unsubscribed: 0 }
}

function campaign(overrides: Partial<CampaignDto>): CampaignDto {
  return {
    id: "cam1",
    name: "德国座椅系统 Q1",
    channel: "email",
    status: "running",
    statusLabel: "进行中",
    audienceCount: 0,
    reached: 0,
    metrics: metrics(0),
    createdAt: "2026-08-30T00:00:00.000Z",
    ...overrides,
  }
}

describe("buildNotifications", () => {
  it("counts unread inbound messages and titles their conversations as new inquiries", () => {
    const { items, unreadCount } = buildNotifications({
      conversations: [
        conv({ id: "a", unread: 2, customerCompany: "Bayern GmbH", intent: "询盘", lastMessageAt: "2026-08-31T09:00:00.000Z" }),
        conv({ id: "b", unread: 0, customerCompany: "Read Co", lastMessageAt: "2026-08-31T10:00:00.000Z" }),
      ],
      leads: [],
      campaigns: [],
    })
    expect(unreadCount).toBe(2)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: "inquiry", route: "/inbox" })
    expect(items[0].title).toBe("收到来自 Bayern GmbH 的新询盘 · 询盘")
  })

  it("parses lead rows defensively and skips rows without company/createdAt", () => {
    const { items } = buildNotifications({
      conversations: [],
      leads: [
        { id: "l1", createdAt: "2026-08-31T08:00:00.000Z", company: { name: "Stanzwerk AG", country: "德国" } },
        { id: "l2", createdAt: "2026-08-31T07:00:00.000Z", company: { name: "No Country Co" } },
        { id: "l3", company: { name: "Missing Date" } }, // 无 createdAt → 丢弃
        { id: "l4", createdAt: "2026-08-31T06:00:00.000Z" }, // 无 company → 丢弃
        "not-an-object",
      ],
      campaigns: [],
    })
    expect(items.map((i) => i.title)).toEqual([
      "客户库新增 Stanzwerk AG（德国）",
      "客户库新增 No Country Co",
    ])
    expect(items.every((i) => i.kind === "lead" && i.route === "/leads")).toBe(true)
  })

  it("describes campaigns by send state", () => {
    const { items } = buildNotifications({
      conversations: [],
      leads: [],
      campaigns: [
        campaign({ id: "c-sent", name: "已发活动", status: "running", metrics: metrics(32), createdAt: "2026-08-31T05:00:00.000Z" }),
        campaign({ id: "c-draft", name: "草稿活动", status: "draft", createdAt: "2026-08-31T04:00:00.000Z" }),
      ],
    })
    expect(items.map((i) => i.title)).toEqual([
      "开发任务「已发活动」已发送 32 封",
      "开发任务「草稿活动」已创建",
    ])
  })

  it("merges all sources sorted by time desc and caps the total", () => {
    const { items } = buildNotifications({
      conversations: [conv({ id: "q", unread: 1, customerCompany: "Q Co", lastMessageAt: "2026-08-31T12:00:00.000Z" })],
      leads: [{ id: "l", createdAt: "2026-08-31T11:00:00.000Z", company: { name: "L Co", country: "US" } }],
      campaigns: [campaign({ id: "c", name: "C", createdAt: "2026-08-31T10:00:00.000Z", metrics: metrics(1) })],
    })
    expect(items.map((i) => i.kind)).toEqual(["inquiry", "lead", "campaign"])
  })

  it("limits each source so bulk lead imports cannot flood the feed", () => {
    const leads = Array.from({ length: 20 }, (_, i) => ({
      id: `l${i}`,
      createdAt: `2026-08-31T${String(i).padStart(2, "0")}:00:00.000Z`,
      company: { name: `Lead ${i}`, country: "德国" },
    }))
    const { items } = buildNotifications({ conversations: [], leads, campaigns: [] })
    expect(items.filter((i) => i.kind === "lead")).toHaveLength(3)
  })

  it("returns an empty feed with zero unread when there is no data", () => {
    expect(buildNotifications({ conversations: [], leads: [], campaigns: [] })).toEqual({ items: [], unreadCount: 0 })
  })
})

describe("formatRelativeTime", () => {
  const now = Date.parse("2026-08-31T12:00:00.000Z")
  it("formats recent times in Chinese buckets", () => {
    expect(formatRelativeTime("2026-08-31T11:59:30.000Z", now)).toBe("刚刚")
    expect(formatRelativeTime("2026-08-31T11:30:00.000Z", now)).toBe("30 分钟前")
    expect(formatRelativeTime("2026-08-31T09:00:00.000Z", now)).toBe("3 小时前")
    expect(formatRelativeTime("2026-08-29T12:00:00.000Z", now)).toBe("2 天前")
  })
  it("returns empty string for invalid input", () => {
    expect(formatRelativeTime("not-a-date", now)).toBe("")
  })
})
