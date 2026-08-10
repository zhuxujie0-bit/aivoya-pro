import { describe, expect, it } from "vitest"
import { createProductQualificationProfile } from "@aivoya/buyer-qualification"
import { serializeProductQualificationProfileAssertions } from "@aivoya/database"

import {
  createQualificationV2ProductReadRepository,
  mapProductProfile,
  type QualificationV2ProductReadTransaction,
} from "./qualification-v2-product-read-repository"

describe("Qualification V2 product read repository", () => {
  it("uses a read-only transaction and emits canonical knowledge evidence ids", async () => {
    const statements: string[] = []
    const transaction: QualificationV2ProductReadTransaction = {
      async $executeRawUnsafe(query) { statements.push(query) },
      product: { async findFirst() { return productRow() } },
      knowledgeEntry: { async findMany() { return knowledgeRows() } },
    }
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    const result = await repository.getProductProfile({ tenantId: "tenant-a", productId: "product-a" })

    expect(statements).toEqual(["SET TRANSACTION READ ONLY"])
    expect(result?.profile.canonicalNames).toEqual({ value: ["Servo Motor"], evidenceKeys: ["product:product-a:name"] })
    expect(result?.qualificationProfile.identity.canonicalName).toMatchObject({
      state: "OBSERVED",
      value: "Servo Motor",
    })
    expect(result?.qualificationProfile.identity.canonicalName.evidenceRefs[0])
      .toMatch(/^legacy-scoped:[a-f0-9]{64}$/)
    expect(result?.qualificationProfile.profileFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(result).toMatchObject({
      profileId: null,
      profileSource: "RECONSTRUCTED_READ_MODEL",
      persistenceStatus: "NON_DURABLE",
      effectiveAt: null,
      warnings: ["product_qualification_profile_reconstructed_non_durable"],
    })
    expect(result?.evidence.find(({ canonicalId }) => canonicalId === "ev-canonical")).toMatchObject({
      key: "knowledge-evidence:ev-canonical",
      confidence: 0.92,
    })
  })

  it("does not infer structured qualification claims from unstructured knowledge prose", () => {
    const result = mapProductProfile(productRow(), knowledgeRows())

    expect(result.profile.hsCodes).toBeUndefined()
    expect(result.profile.technicalCapabilities).toBeUndefined()
    expect(result.profile.certifications).toBeUndefined()
    expect(result.profile.profileVersion).toMatch(/^product-v3:knowledge-[a-f0-9]{16}$/)
    expect(result.qualificationProfile.capabilities.certifications.state).toBe("UNKNOWN")
    expect(result.qualificationProfile.identity.hsCodes.state).toBe("UNKNOWN")
    expect(result.qualificationProfile.unstructuredEvidenceRefs).toEqual(["ev-canonical"])
    expect(result.qualificationProfile.capabilities.certifications.evidenceRefs).toEqual([])
  })

  it("produces the same profile fingerprint regardless of knowledge row ordering", () => {
    const first = mapProductProfile(productRow(), knowledgeRows())
    const reordered = mapProductProfile(productRow(), [...knowledgeRows()].reverse())

    expect(reordered.qualificationProfile.profileFingerprint)
      .toBe(first.qualificationProfile.profileFingerprint)
  })

  it("resolves a persisted profile effective at the caller-supplied evaluation timestamp", async () => {
    const persisted = persistedVersionRow("profile/1", "2026-08-01T00:00:00.000Z")
    const transaction = transactionWithProfiles([persisted])
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    const result = await repository.getProductProfile({
      tenantId: "tenant-a", productId: "product-a", effectiveAt: "2026-08-02T00:00:00.000Z",
    })

    expect(result).toMatchObject({
      profileId: persisted.id,
      profileSource: "PERSISTED_VERSION",
      persistenceStatus: "DURABLE",
      effectiveAt: "2026-08-01T00:00:00.000Z",
      warnings: [],
      qualificationProfile: { profileVersion: "profile/1" },
    })
    expect(result?.qualificationProfileEvidence.map(({ canonicalId, key }) => canonicalId ?? key))
      .not.toContain("ev-canonical")
  })

  it("does not substitute a later profile into an earlier historical evaluation", async () => {
    const transaction = transactionWithProfiles([
      persistedVersionRow("profile/2", "2026-08-03T00:00:00.000Z"),
    ])
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    await expect(repository.getProductProfile({
      tenantId: "tenant-a", productId: "product-a", effectiveAt: "2026-08-02T00:00:00.000Z",
    })).rejects.toMatchObject({ code: "PROFILE_NOT_EFFECTIVE_AT_EVALUATION" })
  })

  it("does not use a backdated profile that was created after the evaluation timestamp", async () => {
    const backdated = persistedVersionRow("profile/backdated", "2026-08-01T00:00:00.000Z")
    backdated.createdAt = new Date("2026-08-03T00:00:00.000Z")
    const transaction = transactionWithProfiles([backdated])
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    await expect(repository.getProductProfile({
      tenantId: "tenant-a", productId: "product-a", effectiveAt: "2026-08-02T00:00:00.000Z",
    })).rejects.toMatchObject({ code: "PROFILE_NOT_EFFECTIVE_AT_EVALUATION" })
  })

  it("fails explicitly when a requested persisted version does not exist", async () => {
    const transaction = transactionWithProfiles([
      persistedVersionRow("profile/1", "2026-08-01T00:00:00.000Z"),
    ])
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    await expect(repository.getProductProfile({
      tenantId: "tenant-a", productId: "product-a", profileVersion: "profile/missing",
    })).rejects.toMatchObject({ code: "PROFILE_VERSION_NOT_FOUND" })
  })

  it("does not reconstruct current product state when an explicit historical version is unavailable", async () => {
    const transaction = transactionWithProfiles([])
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    await expect(repository.getProductProfile({
      tenantId: "tenant-a", productId: "product-a", profileVersion: "profile/never-persisted",
    })).rejects.toMatchObject({ code: "PROFILE_VERSION_NOT_FOUND" })
  })

  it("rejects a malformed explicit profile version", async () => {
    const transaction = transactionWithProfiles([])
    const repository = createQualificationV2ProductReadRepository({
      async $transaction(callback) { return callback(transaction) },
    })

    await expect(repository.getProductProfile({
      tenantId: "tenant-a", productId: "product-a", profileVersion: "   ",
    })).rejects.toMatchObject({ code: "PROFILE_VERSION_INVALID" })
  })
})

function transactionWithProfiles(profiles: ReturnType<typeof persistedVersionRow>[]): QualificationV2ProductReadTransaction {
  return {
    async $executeRawUnsafe() {},
    product: { async findFirst() { return productRow() } },
    knowledgeEntry: { async findMany() { return knowledgeRows() } },
    productQualificationProfileVersion: {
      async findFirst({ where }) {
        return profiles.find((profile) =>
          (!where.profileVersion || profile.profileVersion === where.profileVersion)
          && (!where.effectiveAt?.lte || profile.effectiveAt <= where.effectiveAt.lte)
          && (!where.createdAt?.lte || profile.createdAt <= where.createdAt.lte)) ?? null
      },
    },
  }
}

function persistedVersionRow(profileVersion: string, effectiveAt: string) {
  const reconstructed = mapProductProfile(productRow(), knowledgeRows()).qualificationProfile
  const profile = {
    ...reconstructed,
    profileVersion,
    evidenceRefs: [...reconstructed.identity.canonicalName.evidenceRefs],
    unstructuredEvidenceRefs: [],
  }
  const finalized = createProductQualificationProfile(profile)
  return {
    id: `persisted-${profileVersion}`, tenantId: "tenant-a", productId: "product-a",
    versionNumber: Number(profileVersion.split("/").at(-1)) || 1,
    profileVersion, profileFingerprint: finalized.profileFingerprint,
    semanticFingerprint: "b".repeat(64), schemaVersion: "product-qualification-profile/2.2.0",
    effectiveAt: new Date(effectiveAt), createdAt: new Date(effectiveAt),
    evidenceRefs: finalized.evidenceRefs,
    unstructuredEvidenceRefs: finalized.unstructuredEvidenceRefs,
    assertions: serializeProductQualificationProfileAssertions(finalized, [
      { id: finalized.identity.canonicalName.evidenceRefs[0]!, tenantId: "tenant-a", referenceKind: "LEGACY_SCOPED" },
    ]).map((assertion) => ({ ...assertion, evidenceLinks: assertion.evidenceLinks })),
  }
}

function productRow() {
  return { id: "product-a", tenantId: "tenant-a", name: "Servo Motor", description: "IEC compliant motor", version: 3, updatedAt: new Date("2026-07-01T00:00:00.000Z") }
}

function knowledgeRows() {
  return [{
    id: "entry-a",
    dimension: "FACTS",
    currentVersionNumber: 2,
    versions: [{
      id: "version-a",
      title: "Technical facts",
      body: "IEC 60034; HS 8501",
      confidence: 92,
      createdAt: new Date("2026-07-02T00:00:00.000Z"),
      evidence: [{
        id: "ev-canonical",
        tenantId: "tenant-a",
        excerpt: "IEC 60034",
        confidence: 92,
        createdAt: new Date("2026-07-02T00:00:00.000Z"),
        productFileId: "file-a",
      }],
    }],
  }]
}
