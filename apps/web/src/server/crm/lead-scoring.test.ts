import { describe, expect, it } from "vitest"

import {
  computeLeadScores,
  LEAD_SCORING_RULE_VERSION,
} from "./lead-scoring"

describe("deterministic hybrid lead scoring", () => {
  it("computes credibility, maturity, and exact versioned priority arithmetic", () => {
    const result = computeLeadScores({
      identity: {
        emailVerification: "verified",
        companyVerification: "verified",
        verifiedDomain: true,
        exactContactMatch: true,
        priorLinkage: true,
        conflictingIdentity: false,
        profileCompleteness: 0.8,
        evidenceReferences: ["identity-evidence"],
      },
      evidence: [
        { id: "provider-evidence-1", confidence: 0.9 },
        { id: "provider-evidence-2", confidence: 0.7 },
      ],
      semanticSignals: [
        {
          name: "pricing_request",
          polarity: "positive",
          strength: 0.8,
          confidence: 1,
          reason: "Requests a quote.",
          messageIds: ["message-1"],
          evidenceIds: ["provider-evidence-1"],
        },
        {
          name: "timeline",
          polarity: "positive",
          strength: 0.5,
          confidence: 0.8,
          reason: "Mentions a delivery month.",
          messageIds: ["message-1"],
          evidenceIds: [],
        },
        {
          name: "objection",
          polarity: "negative",
          strength: 0.5,
          confidence: 0.6,
          reason: "Raises a certification concern.",
          messageIds: ["message-2"],
          evidenceIds: [],
        },
      ],
      behavioral: {
        replyProgression: 80,
        engagementDepth: 60,
      },
      priorityFactors: {
        icpFit: 80,
        urgency: 90,
        engagement: 70,
        compliancePenalty: 5,
      },
    })

    // credibility = 25 + 20 + 15 + 10 + 10 + 8 + mean(.9,.7)*10 = 96
    // maturity = 15*.8*1 + 15*.5*.8 - 10*.5*.6 + 80*.15 + 60*.10 = 33
    // priority = .35*96 + .40*33 + .10*80 + .10*90 + .05*70 - 5 = 62.3
    expect(result).toEqual({
      credibility: 96,
      maturity: 33,
      priority: 62.3,
      conversion: { state: "uncalibrated", value: null },
      semanticProvenance: {
        state: "succeeded",
        fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
      ruleVersion: LEAD_SCORING_RULE_VERSION,
      reasons: [
        "Verified email identity",
        "Verified company identity",
        "Verified company domain",
        "Exact contact match",
        "Prior conversation or campaign linkage",
        "Requests a quote.",
        "Mentions a delivery month.",
        "Raises a certification concern.",
      ],
      warnings: [],
      evidenceReferences: {
        messageIds: ["message-1", "message-2"],
        evidenceIds: [
          "identity-evidence",
          "provider-evidence-1",
          "provider-evidence-2",
        ],
      },
    })
  })

  it("keeps AI-unsupported maturity and dependent priority pending while publishing credibility", () => {
    const result = computeLeadScores({
      identity: {
        emailVerification: "verified",
        companyVerification: "unknown",
      },
      evidence: [],
      semanticSignals: null,
      priorityFactors: {
        icpFit: 90,
        urgency: 80,
        engagement: 50,
        compliancePenalty: 0,
      },
    })

    expect(result).toMatchObject({
      credibility: 25,
      maturity: null,
      priority: null,
      conversion: { state: "uncalibrated", value: null },
      warnings: [
        "semantic_analysis_unavailable",
        "maturity_pending",
        "priority_pending_maturity",
        "priority_pending_semantic_analysis",
      ],
    })
  })

  it("keeps priority pending after AI failure even when behavioral maturity and all factors are supported", () => {
    const result = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: null,
      behavioral: {
        replyProgression: 100,
        engagementDepth: 50,
      },
      priorityFactors: {
        icpFit: 80,
        urgency: 70,
        engagement: 60,
        compliancePenalty: 0,
      },
    })

    expect(result.credibility).toBe(10)
    expect(result.maturity).toBe(20)
    expect(result.priority).toBeNull()
    expect(result.warnings).toEqual([
      "semantic_analysis_unavailable",
      "priority_pending_semantic_analysis",
    ])
  })

  it("allows priority after a successful empty semantic analysis", () => {
    const result = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: [],
      behavioral: { replyProgression: 100 },
      priorityFactors: {
        icpFit: 80,
        urgency: 70,
        engagement: 60,
        compliancePenalty: 0,
      },
    })

    expect(result.maturity).toBe(15)
    expect(result.priority).toBe(27.5)
    expect(result.warnings).toEqual([])
  })

  it("leaves wholly unsupported dimensions pending rather than coercing them to zero", () => {
    const result = computeLeadScores({})

    expect(result).toMatchObject({
      credibility: null,
      maturity: null,
      priority: null,
      warnings: [
        "credibility_pending",
        "maturity_pending",
        "priority_pending_credibility",
        "priority_pending_maturity",
        "priority_pending_semantic_analysis",
        "priority_pending_icp_fit",
        "priority_pending_urgency",
        "priority_pending_engagement",
        "priority_pending_compliance_penalty",
      ],
    })
  })

  it("clamps deterministic dimensions to 0–100", () => {
    const result = computeLeadScores({
      identity: {
        emailVerification: "undeliverable",
        companyVerification: "unverified",
        conflictingIdentity: true,
      },
      semanticSignals: [
        {
          name: "deferral",
          polarity: "negative",
          strength: 1,
          confidence: 1,
          reason: "No project is planned.",
          messageIds: ["message-negative"],
          evidenceIds: [],
        },
      ],
      priorityFactors: {
        icpFit: 0,
        urgency: 0,
        engagement: 0,
        compliancePenalty: 100,
      },
    })

    expect(result.credibility).toBe(0)
    expect(result.maturity).toBe(0)
    expect(result.priority).toBe(0)
  })

  it("treats invalid numeric inputs as missing data instead of score zero", () => {
    const result = computeLeadScores({
      identity: { profileCompleteness: Number.NaN },
      evidence: [{ id: "bad-confidence", confidence: 2 }],
      behavioral: { engagementDepth: -1 },
      priorityFactors: {
        icpFit: Number.POSITIVE_INFINITY,
        urgency: 50,
        engagement: 50,
        compliancePenalty: 0,
      },
    })

    expect(result.credibility).toBeNull()
    expect(result.maturity).toBeNull()
    expect(result.priority).toBeNull()
    expect(result.warnings).toEqual(expect.arrayContaining([
      "invalid_profile_completeness",
      "invalid_evidence_confidence",
      "invalid_behavioral_engagement_depth",
      "priority_pending_icp_fit",
    ]))
  })

  it.each([
    ["unknown name", { name: "invented_signal" }],
    ["unknown polarity", { polarity: "neutral" }],
    ["non-finite strength", { strength: Number.NaN }],
    ["out-of-range strength", { strength: 1.01 }],
    ["non-finite confidence", { confidence: Number.POSITIVE_INFINITY }],
    ["out-of-range confidence", { confidence: -0.01 }],
    ["missing citations", { messageIds: [], evidenceIds: [] }],
    ["blank message citation", { messageIds: [" "] }],
    ["duplicate evidence citation", { evidenceIds: ["evidence-1", "evidence-1"] }],
    ["an extra score property", { finalScore: 100 }],
  ])("rejects a runtime semantic signal with %s without producing NaN", (_case, mutation) => {
    const semanticSignals = [{
      name: "pricing_request",
      polarity: "positive",
      strength: 1,
      confidence: 1,
      reason: "Requests a quote.",
      messageIds: ["message-1"],
      evidenceIds: ["evidence-1"],
      ...mutation,
    }] as unknown as Parameters<typeof computeLeadScores>[0]["semanticSignals"]

    const result = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals,
      priorityFactors: {
        icpFit: 80,
        urgency: 70,
        engagement: 60,
        compliancePenalty: 0,
      },
    })

    expect(result.maturity).toBeNull()
    expect(result.priority).toBeNull()
    expect(Number.isNaN(result.maturity)).toBe(false)
    expect(Number.isNaN(result.priority)).toBe(false)
    expect(result.reasons).toEqual(["Exact contact match"])
    expect(result.semanticProvenance).toEqual({
      state: "invalid",
      fingerprint: null,
    })
    expect(result.evidenceReferences).toEqual({
      messageIds: [],
      evidenceIds: [],
    })
    expect(result.warnings).toEqual(expect.arrayContaining([
      "invalid_semantic_signals",
      "maturity_pending",
      "priority_pending_maturity",
      "priority_pending_semantic_analysis",
    ]))
  })

  it("fingerprints validated semantic payloads and distinguishes empty success from unavailable", () => {
    const pricingInput = {
      identity: { exactContactMatch: true as const },
      semanticSignals: [{
        name: "pricing_request" as const,
        polarity: "positive" as const,
        strength: 1,
        confidence: 1,
        reason: "Requests a quote.",
        messageIds: ["message-fingerprint"],
        evidenceIds: ["evidence-fingerprint"],
      }],
    }
    const pricing = computeLeadScores(pricingInput)
    const pricingRetry = computeLeadScores(pricingInput)
    const emptySuccess = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: [],
    })
    const unavailable = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: null,
    })

    expect(pricing.semanticProvenance).toEqual({
      state: "succeeded",
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(pricingRetry.semanticProvenance).toEqual(pricing.semanticProvenance)
    expect(emptySuccess.semanticProvenance).toEqual({
      state: "succeeded",
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(unavailable.semanticProvenance).toEqual({
      state: "unavailable",
      fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    })
    expect(emptySuccess.semanticProvenance.fingerprint)
      .not.toBe(pricing.semanticProvenance.fingerprint)
    expect(unavailable.semanticProvenance.fingerprint)
      .not.toBe(emptySuccess.semanticProvenance.fingerprint)
  })

  it.each([
    ["non-array input", {}],
    ["more than twenty signals", Array.from({ length: 21 }, (_, index) => ({
      name: "pricing_request",
      polarity: "positive",
      strength: 1,
      confidence: 1,
      reason: `Requests quote ${index}.`,
      messageIds: [`message-${index}`],
      evidenceIds: [],
    }))],
  ])("rejects %s at the pure semantic boundary", (_case, semanticSignals) => {
    const result = computeLeadScores({
      identity: { exactContactMatch: true },
      semanticSignals: semanticSignals as Parameters<typeof computeLeadScores>[0]["semanticSignals"],
      priorityFactors: {
        icpFit: 80,
        urgency: 70,
        engagement: 60,
        compliancePenalty: 0,
      },
    })

    expect(result.maturity).toBeNull()
    expect(result.priority).toBeNull()
    expect(result.warnings).toEqual(expect.arrayContaining([
      "invalid_semantic_signals",
      "priority_pending_semantic_analysis",
    ]))
  })
})
