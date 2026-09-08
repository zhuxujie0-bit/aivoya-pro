import { describe, expect, it } from "vitest"

import {
  task3DisplayResultsToDossiers,
  task3DisplayResultsToCustomers,
  task3DisplayResultsToProfiles,
  task3DisplayResultsToSearchStrategy,
  task3DisplayResultToLeadInput,
  task3SearchResultToDisplayResult,
  v2ShadowResultToTask3DisplayResult,
} from "./task3-real-data-workflow"

describe("Task 3 real-data search workflow adapter", () => {
  it("converts a flat V2 company into a list and drawer-compatible display row", () => {
    const row = v2ShadowResultToTask3DisplayResult({
      id: "local-resolved-company:provi",
      name: "Provi",
      domain: "provi.com",
      identityConfidence: 0.55,
      country: "United States",
      state: "Illinois",
      city: "Chicago",
      contacts: [],
    })

    expect(row).toMatchObject({
      id: "local-resolved-company:provi",
      company: "Provi",
      domain: "provi.com",
      contact: "待补全联系人",
      title: "采购 / 负责人",
      credibility: 55,
      maturity: 55,
      priority: 55,
      buyingLikelihood: "待确认",
      country: "United States",
      state: "Illinois",
      city: "Chicago",
    })
    expect(task3DisplayResultsToCustomers([row])[0]).toMatchObject({
      id: "local-resolved-company:provi",
      company: "Provi",
      countryIso: "US",
    })
    expect(task3DisplayResultsToProfiles([row])[row.id]).toMatchObject({
      website: "provi.com",
      contacts: expect.arrayContaining([
        expect.objectContaining({ name: "待补全联系人" }),
      ]),
    })
  })

  it("preserves sub-unit V2 confidence before converting it to a display percentage", () => {
    const row = v2ShadowResultToTask3DisplayResult({
      id: "v2-confidence-89",
      name: "Confidence Supply",
      identityConfidence: 0.89,
      contacts: [],
    })

    expect(row).toMatchObject({ credibility: 89, maturity: 89, priority: 89, buyingLikelihood: "待确认" })
  })

  it("keeps missing and zero company scores out of the high-match bucket", () => {
    const missing = task3SearchResultToDisplayResult({ id: "missing-score", company: { name: "Unknown Co" }, scores: {}, contact: {}, intelligence: {} })
    const zero = task3SearchResultToDisplayResult({ id: "zero-score", company: { name: "Zero Co" }, scores: { credibility: 90, priority: 0 }, contact: {}, intelligence: {} })

    expect(missing.companyMatchScore).toBeNull()
    expect(zero.companyMatchScore).toBe(0)
    expect(task3DisplayResultsToProfiles([missing, zero])).toMatchObject({
      "missing-score": { companyMatchScore: null, contacts: [] },
      "zero-score": { companyMatchScore: 0, contacts: [] },
    })
  })

  it("maps a legacy result identically when optional shadow diagnostics are present", () => {
    // This fails if the public display boundary starts consuming a shadow-only
    // field, which would change the existing result list, drawer, or map data.
    const legacyResult = {
      id: "legacy-shadow-compatible-result",
      company: {
        name: "Little Rock HVAC Supply", domain: "littlerockhvacsupply.example", website: "https://littlerockhvacsupply.example", phone: "+1 501-555-0100",
        country: "United States", city: "Little Rock", state: "Arkansas", category: "HVAC distributor",
      },
      contact: { fullName: "Morgan Chen", title: "Procurement Manager", email: "morgan.chen@littlerockhvacsupply.example", linkedinUrl: "https://www.linkedin.com/in/morgan-chen-procurement" },
      scores: { credibility: 90, maturity: 82, priority: 86, reasons: ["官网/域名已找到", "已找到采购相关联系人邮箱"] },
      intelligence: {
        fitSummary: "Little Rock HVAC Supply 匹配 HVAC distributors。", buyingLikelihood: "高", whyMatches: ["贸易记录匹配", "官网已确认"], evidenceSummary: ["公开企业资料已确认。"], whoToContact: "Morgan Chen · Procurement Manager", outreachAngle: "用样品、MOQ 和稳定供货切入。",
        drafts: { email: "", linkedin: "", whatsapp: "" }, dataSources: ["importyeti", "outscraper", "apollo"],
      },
    }
    const shadowDiagnostics = { runId: "shadow-run-1", providerOutcomes: [{ providerId: "apollo", status: "completed" }], comparison: { scoreDelta: 9, reasons: ["shadow-only"] } }

    const baseline = task3SearchResultToDisplayResult(legacyResult)
    const shadowed = task3SearchResultToDisplayResult({ ...legacyResult, diagnostics: shadowDiagnostics })

    expect(shadowed).toEqual(baseline)
    expect(shadowed).toMatchObject({
      credibility: 90, maturity: 82, priority: 86, reasons: ["官网/域名已找到", "已找到采购相关联系人邮箱"],
      country: "United States", city: "Little Rock", state: "Arkansas", location: "Little Rock, Arkansas, United States",
      contact: "Morgan Chen", title: "Procurement Manager", email: "morgan.chen@littlerockhvacsupply.example",
      linkedinUrl: "https://www.linkedin.com/in/morgan-chen-procurement", phone: "+1 501-555-0100",
    })
  })

  it("normalizes a Task 3 search result for display and lead creation", () => {
    const row = task3SearchResultToDisplayResult({
      id: "result-1",
      company: {
        name: "Little Rock HVAC Supply",
        importYetiSlug: "little-rock-hvac-supply",
        domain: "littlerockhvacsupply.example",
        website: "https://littlerockhvacsupply.example",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
      },
      contact: {
        fullName: "Morgan Chen",
        title: "Procurement Manager",
        email: "morgan.chen@littlerockhvacsupply.example",
        phone: "+1 501 555 0199",
        linkedinUrl: "https://www.linkedin.com/in/morgan-chen-procurement",
      },
      scores: {
        credibility: 90,
        maturity: 82,
        priority: 86,
        reasons: ["官网/域名已找到", "已找到采购相关联系人邮箱"],
      },
      intelligence: {
        fitSummary: "Little Rock HVAC Supply 匹配 HVAC distributors。",
        buyingLikelihood: "高",
        whyMatches: ["贸易记录匹配", "官网已确认"],
        evidenceSummary: ["ImportYeti trade data matched the buyer.", "Apollo found a procurement contact."],
        whoToContact: "Morgan Chen · Procurement Manager",
        outreachAngle: "用样品、MOQ 和稳定供货切入。",
        drafts: {
          email: "主题：给 Little Rock HVAC Supply 的供应商备选方案\nMorgan 您好，可以先发产品目录和交期给您参考吗？",
          linkedin: "Morgan，您好。方便连接后发您一份简短产品资料吗？",
          whatsapp: "Morgan，您好。需要我先发一份简短资料吗？",
        },
        dataSources: ["importyeti", "outscraper", "apollo"],
      },
    })

    expect(row).toMatchObject({
      id: "result-1",
      company: "Little Rock HVAC Supply",
      importYetiSlug: "little-rock-hvac-supply",
      website: "https://littlerockhvacsupply.example",
      contact: "Morgan Chen",
      title: "Procurement Manager",
      email: "morgan.chen@littlerockhvacsupply.example",
      phone: "+1 501 555 0199",
      linkedinUrl: "https://www.linkedin.com/in/morgan-chen-procurement",
      location: "Little Rock, Arkansas, United States",
      priority: 86,
      fitSummary: "Little Rock HVAC Supply 匹配 HVAC distributors。",
      buyingLikelihood: "高",
      whoToContact: "Morgan Chen · Procurement Manager",
      outreachAngle: "用样品、MOQ 和稳定供货切入。",
      drafts: {
        email: "主题：给 Little Rock HVAC Supply 的供应商备选方案\nMorgan 您好，可以先发产品目录和交期给您参考吗？",
        linkedin: "Morgan，您好。方便连接后发您一份简短产品资料吗？",
        whatsapp: "Morgan，您好。需要我先发一份简短资料吗？",
      },
      dataSources: ["importyeti", "outscraper", "apollo"],
    })
    expect(task3DisplayResultToLeadInput(row)).toEqual({
      company: "Little Rock HVAC Supply",
      website: "https://littlerockhvacsupply.example",
      importYetiSlug: "little-rock-hvac-supply",
      contact: "Morgan Chen",
      email: "morgan.chen@littlerockhvacsupply.example",
      title: "Procurement Manager",
      country: "United States",
      city: "Little Rock",
      state: "Arkansas",
      source: "task3-search",
    })
  })

  it("converts Task 3 linked results into the main search result cards", () => {
    const row = task3SearchResultToDisplayResult({
      id: "result-1",
      company: {
        name: "Little Rock HVAC Supply",
        domain: "littlerockhvacsupply.example",
        website: "https://littlerockhvacsupply.example",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
        category: "HVAC distributor",
      },
      contact: {
        fullName: "Morgan Chen",
        title: "Procurement Manager",
        email: "morgan.chen@littlerockhvacsupply.example",
        phone: "+1 501 555 0199",
        linkedinUrl: "https://www.linkedin.com/in/morgan-chen-procurement",
      },
      scores: {
        credibility: 90,
        maturity: 82,
        priority: 86,
        reasons: ["官网/域名已找到", "已找到采购相关联系人邮箱"],
      },
      intelligence: {
        fitSummary: "Little Rock HVAC Supply 匹配 HVAC distributors。",
        buyingLikelihood: "高",
        whyMatches: ["贸易记录匹配", "官网已确认"],
        evidenceSummary: ["ImportYeti buyer discovery", "Outscraper business verification"],
        whoToContact: "Morgan Chen · Procurement Manager",
        outreachAngle: "用样品、MOQ 和稳定供货切入。",
        drafts: {
          email: "主题：给 Little Rock HVAC Supply 的供应商备选方案\nMorgan 您好，可以先发产品目录和交期给您参考吗？",
          linkedin: "Morgan，您好。方便连接后发您一份简短产品资料吗？",
          whatsapp: "Morgan，您好。需要我先发一份简短资料吗？",
        },
        dataSources: ["importyeti", "outscraper", "apollo", "openai"],
      },
    })

    expect(task3DisplayResultsToCustomers([row])).toEqual([
      expect.objectContaining({
        id: "result-1",
        company: "Little Rock HVAC Supply",
        country: "美国",
        contact: {
          name: "Morgan Chen",
          title: "Morgan Chen · Procurement Manager",
        },
        scores: { credibility: 86, maturity: 90, priority: 86 },
      }),
    ])
    const profiles = task3DisplayResultsToProfiles([row])
    expect(profiles["result-1"]).toMatchObject({
      website: "littlerockhvacsupply.example",
      intro: "Little Rock HVAC Supply 匹配 HVAC distributors。",
      entryPoint: "用样品、MOQ 和稳定供货切入。",
      channelAdvice: expect.stringContaining("Email"),
    })
    expect(profiles["result-1"].contacts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: "Morgan Chen",
        value: "morgan.chen@littlerockhvacsupply.example",
        verified: false,
      }),
      expect.objectContaining({
        name: "Morgan Chen",
        channel: "linkedin",
        value: "https://www.linkedin.com/in/morgan-chen-procurement",
        verified: true,
      }),
    ]))
    expect(task3DisplayResultsToSearchStrategy({
      query: "HVAC distributors in Little Rock Arkansas",
      results: [row],
    })).toMatchObject({
      industry: "HVAC distributors in Little Rock Arkansas",
      role: "Procurement Manager",
      region: "United States · Arkansas · Little Rock",
      resultIds: ["result-1"],
    })
  })

  it("converts Task 3 linked results into detail drawer dossiers with outreach drafts", () => {
    const row = task3SearchResultToDisplayResult({
      id: "result-dossier",
      company: {
        name: "Little Rock HVAC Supply",
        domain: "littlerockhvacsupply.example",
        website: "https://littlerockhvacsupply.example",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
      },
      contact: {
        fullName: "Morgan Chen",
        title: "Procurement Manager",
        email: "morgan.chen@littlerockhvacsupply.example",
      },
      scores: {
        credibility: 90,
        maturity: 82,
        priority: 86,
        reasons: ["官网/域名已找到", "已找到采购相关联系人邮箱"],
      },
      intelligence: {
        fitSummary: "Little Rock HVAC Supply 是美国本地 HVAC 供应商候选。",
        buyingLikelihood: "高",
        whyMatches: ["官网资料匹配 HVAC 供应商", "采购联系人已找到"],
        evidenceSummary: ["Outscraper verified company profile.", "Apollo found a procurement contact."],
        whoToContact: "Morgan Chen · Procurement Manager",
        outreachAngle: "用空调配件、交期和样品目录切入采购负责人。",
        drafts: {
          email: "主题：HVAC 供应商备选\nMorgan 您好，可以先发产品目录和交期给您参考吗？",
          linkedin: "Morgan，您好。方便连接后发您一份简短产品资料吗？",
          whatsapp: "Morgan，您好。需要我先发一份 HVAC 资料吗？",
        },
        dataSources: ["outscraper", "apollo", "openai"],
      },
    })

    const dossier = task3DisplayResultsToDossiers([row])["result-dossier"]

    expect(dossier).toMatchObject({
      buyerName: "Little Rock HVAC Supply",
      sourceBadge: "真实数据闭环",
      opportunityScore: 86,
      confidenceLabel: "采购可能性高",
      outreachAngle: "用空调配件、交期和样品目录切入采购负责人。",
      apolloFilters: {
        titles: expect.arrayContaining(["Procurement Manager", "Purchasing Manager"]),
      },
      outreachDrafts: {
        email: "主题：HVAC 供应商备选\nMorgan 您好，可以先发产品目录和交期给您参考吗？",
        linkedin: "Morgan，您好。方便连接后发您一份简短产品资料吗？",
        whatsapp: "Morgan，您好。需要我先发一份 HVAC 资料吗？",
      },
    })
    expect(dossier.evidence).toEqual(expect.arrayContaining([
      "企业资料已匹配：公司位置、业务类别或公开联系方式符合搜索条件，触达前建议人工复核。",
      "联系人线索已补全：已找到采购/负责人相关角色，触达前建议再次确认其职责。",
    ]))
    expect(dossier.exportMarkdown).toContain("主题：HVAC 供应商备选")
    expect(dossier.exportMarkdown).not.toContain("Apollo")
    expect(dossier.exportMarkdown).not.toContain("Outscraper")
  })

  it("keeps raw provider snippets out of the main result-card reason chips", () => {
    const row = task3SearchResultToDisplayResult({
      id: "result-raw",
      company: {
        name: "Little Rock HVAC Supply",
        domain: "littlerockhvacsupply.example",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
      },
      scores: {
        credibility: 53,
        maturity: 50,
        priority: 53,
        reasons: ["Product descriptions match Treadmill Scac Gfsh Laxan Gfsmanagement.", "29201 observed shipments in the last 12 months."],
      },
      intelligence: {
        fitSummary: "Little Rock HVAC Supply 是美国本地 HVAC 供应商候选，适合先做官网和联系人确认。",
        buyingLikelihood: "中",
        whyMatches: ["Product descriptions match Treadmill Scac Gfsh Laxan Gfsmanagement."],
        evidenceSummary: ["29201 observed shipments in the last 12 months."],
        whoToContact: "",
        outreachAngle: "先用空调配件、交期和样品目录切入采购负责人。",
        drafts: {
          email: "",
          linkedin: "",
          whatsapp: "",
        },
        dataSources: ["importyeti"],
      },
    })

    const profile = task3DisplayResultsToProfiles([row])["result-raw"]

    expect(profile.reasons.join(" ")).not.toContain("Treadmill Scac")
    expect(profile.reasons.join(" ")).not.toContain("29201 observed")
    expect(profile.reasons).toEqual([
      "公司匹配：Little Rock HVAC Supply 是美国本地 HVAC 供应商候选",
      "联系人待补全：暂未返回可用采购联系人",
      "下一步：先用空调配件、交期和样品目录切入采购负责人",
    ])
  })

  it("uses Chinese fallback for generated summaries and outreach drafts", () => {
    const row = task3SearchResultToDisplayResult({
      id: "result-english",
      company: {
        name: "Middleton Heat & Air",
        country: "United States",
        city: "Little Rock",
        state: "Arkansas",
      },
      contact: {
        fullName: "Drew McCurry",
        title: "Vice President of Commercial Operations",
      },
      intelligence: {
        fitSummary: "Middleton is a relevant HVAC contractor.",
        buyingLikelihood: "高",
        whyMatches: ["Contact appears relevant."],
        evidenceSummary: ["Apollo found a decision maker."],
        whoToContact: "Drew McCurry",
        outreachAngle: "Introduce high-quality HVAC products.",
        drafts: {
          email: "Subject: HVAC supplier option\nHi Drew, can I send catalog?",
          linkedin: "Hi Drew, open to connecting?",
          whatsapp: "Hi Drew, can I send HVAC catalog?",
        },
        dataSources: ["apollo", "openai"],
      },
    })

    expect(row.fitSummary).toContain("真实数据闭环")
    expect(row.whyMatches[0]).toContain("业务匹配")
    expect(row.outreachAngle).toContain("建议用产品目录")
    expect(row.drafts.email).toContain("主题：给 Middleton Heat & Air 的供应商备选方案")
    expect(row.drafts.linkedin).toContain("方便连接后发您一份简短产品资料吗")
    expect(row.drafts.whatsapp).toContain("需要我先发一份简短资料吗")
    expect(row.evidenceSummary[0]).toContain("联系人线索")
    expect(row.evidenceSummary[0]).not.toContain("Apollo")
    expect(row.evidenceSummary[0]).not.toContain("decision maker")
  })
})
