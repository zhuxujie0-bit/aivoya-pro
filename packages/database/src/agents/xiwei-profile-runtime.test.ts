import { createHash, randomUUID } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { toSafeAgentInputSnapshot, computeAgentInputFingerprint } from '@aivoya/contracts'

import {
  XIWEI_EXTRACTION_SNAPSHOT_SCHEMA_VERSION,
  XIWEI_PROFILE_RUNTIME_ERROR_CODES,
  XiweiPostgresReadPorts,
  XiweiProfileRuntime,
  XiweiProfileRuntimeError,
  agentArtifactEvidenceRowToAgentEvidenceRef,
  bindXiweiExtractionReadModel,
  computeXiweiExtractionSnapshotFingerprint,
  createXiweiExtractionSnapshot,
  knowledgeEvidenceRowToAgentEvidenceRef,
  reconstructXiweiSkillInput,
  xiweiArtifactStorageId,
  type XiweiExtractionSnapshotV1,
} from './xiwei-profile-runtime.js'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const PRODUCT_ID = '33333333-3333-4333-8333-333333333333'
const PRODUCT_FILE_ID = '44444444-4444-4444-8444-444444444444'
const PARSE_JOB_ID = '55555555-5555-4555-8555-555555555555'
const VERSION_1 = '88888888-8888-4888-8888-888888888881'
const VERSION_2 = '88888888-8888-4888-8888-888888888882'
const EVIDENCE_1 = 'e1000000-0000-4000-8000-000000000001'
const EVIDENCE_2 = 'e1000000-0000-4000-8000-000000000002'
const RUN_ID = '66666666-6666-4666-8666-666666666666'
const SKILL_RUN_ID = '77777777-7777-4777-8777-777777777777'
const AS_OF = '2026-08-13T09:00:00.000Z'

// The golden portable source text; sha256 must match the file golden case.
const SOURCE_TEXT = 'Aurora 5000 industrial pump datasheet (synthetic fixture).\n'
const SOURCE_SHA256 = '2a948a582bdfe5c7d16b00512b7e8bf2db3af3c374425bc9ec32741d0850105f'

function snapshotFields() {
  return {
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    productFileId: PRODUCT_FILE_ID,
    parseJobId: PARSE_JOB_ID,
    sourceId: PRODUCT_FILE_ID,
    sourceBytes: SOURCE_TEXT,
    capturedAt: '2026-08-02T00:00:00.000Z',
    modelVersion: 'xiwei-extraction-model/1',
    promptVersion: 'xiwei-extraction-prompt/1',
    observations: [
      {
        criterion: 'identity.canonicalName',
        assertionKind: 'VALUE',
        value: 'Aurora 5000',
        reason: 'The datasheet names the product.',
        confidence: 0.95,
        segmentIds: ['seg-name'],
      },
      {
        criterion: 'capabilities.oem',
        assertionKind: 'VALUE',
        value: true,
        reason: 'The datasheet states OEM support.',
        confidence: 0.9,
        segmentIds: ['seg-oem'],
      },
    ],
    segments: [
      { segmentId: 'seg-name', evidenceId: EVIDENCE_1, knowledgeVersionId: VERSION_1 },
      { segmentId: 'seg-oem', evidenceId: EVIDENCE_2, knowledgeVersionId: VERSION_2 },
    ],
    warnings: [] as string[],
  }
}

function extractionReadback() {
  return {
    tenantId: TENANT_ID,
    productId: PRODUCT_ID,
    productFileId: PRODUCT_FILE_ID,
    parseJobId: PARSE_JOB_ID,
    sourceFileSha256: SOURCE_SHA256,
    versions: [
      {
        id: VERSION_1,
        entryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
        dimension: 'FACTS' as const,
        title: 'Product name',
        body: 'The datasheet names the product Aurora 5000.',
        confidence: 95,
        origin: 'AI_EXTRACTED' as const,
        createdAt: new Date('2026-08-02T00:00:00.000Z'),
        evidence: [
          {
            id: EVIDENCE_1,
            productFileId: PRODUCT_FILE_ID,
            locator: { type: 'PAGE' as const, pageNumber: 1 },
            excerpt: 'The datasheet names the product Aurora 5000.',
            excerptSha256: createHash('sha256').update('The datasheet names the product Aurora 5000.').digest('hex'),
            confidence: 95,
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
          },
        ],
      },
      {
        id: VERSION_2,
        entryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
        dimension: 'FACTS' as const,
        title: 'OEM support',
        body: 'The datasheet states that OEM service is supported.',
        confidence: 90,
        origin: 'AI_EXTRACTED' as const,
        createdAt: new Date('2026-08-02T00:00:00.000Z'),
        evidence: [
          {
            id: EVIDENCE_2,
            productFileId: PRODUCT_FILE_ID,
            locator: { type: 'PAGE' as const, pageNumber: 2 },
            excerpt: 'The datasheet states that OEM service is supported.',
            excerptSha256: createHash('sha256').update('The datasheet states that OEM service is supported.').digest('hex'),
            confidence: 90,
            createdAt: new Date('2026-08-01T00:00:00.000Z'),
          },
        ],
      },
    ],
  }
}

function extractionScope() {
  return { tenantId: TENANT_ID, productId: PRODUCT_ID, productFileId: PRODUCT_FILE_ID, parseJobId: PARSE_JOB_ID }
}

function expectRuntimeError(fn: () => unknown, code: string) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(XiweiProfileRuntimeError)
    expect((error as XiweiProfileRuntimeError).code).toBe(code)
    return
  }
  throw new Error(`expected XiweiProfileRuntimeError ${code}`)
}

describe('xiwei extraction snapshot', () => {
  it('computes the golden source sha256 and a deterministic fingerprint', () => {
    const snapshot = createXiweiExtractionSnapshot(snapshotFields())
    expect(snapshot.schemaVersion).toBe(XIWEI_EXTRACTION_SNAPSHOT_SCHEMA_VERSION)
    expect(snapshot.sourceFileSha256).toBe(SOURCE_SHA256)
    expect(snapshot.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(computeXiweiExtractionSnapshotFingerprint(snapshot)).toBe(snapshot.fingerprint)
    expect(createXiweiExtractionSnapshot(snapshotFields()).fingerprint).toBe(snapshot.fingerprint)
  })

  it('keeps the fingerprint stable across object key insertion order', () => {
    const fields = snapshotFields()
    const reorderDeep = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reorderDeep)
      if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
            .map(([key, entry]) => [key, reorderDeep(entry)]),
        )
      }
      return value
    }
    const reordered = reorderDeep(fields) as typeof fields
    expect(createXiweiExtractionSnapshot(reordered).fingerprint).toBe(createXiweiExtractionSnapshot(fields).fingerprint)
  })

  it('treats observation segmentIds as set-like under the canonical ordering', () => {
    const fields = snapshotFields()
    const multi = {
      ...fields,
      observations: [
        { ...fields.observations[0]!, segmentIds: ['seg-b', 'seg-a', 'seg-c'] },
      ],
    }
    const shuffled = {
      ...fields,
      observations: [
        { ...fields.observations[0]!, segmentIds: ['seg-c', 'seg-a', 'seg-b'] },
      ],
    }
    expect(createXiweiExtractionSnapshot(shuffled).fingerprint)
      .toBe(createXiweiExtractionSnapshot(multi).fingerprint)
  })

  it('treats warnings as set-like but keeps observation/segment list order significant', () => {
    const fields = snapshotFields()
    const withWarnings = { ...fields, warnings: ['b warning', 'a warning'] }
    const shuffledWarnings = { ...fields, warnings: ['a warning', 'b warning'] }
    expect(createXiweiExtractionSnapshot(shuffledWarnings).fingerprint)
      .toBe(createXiweiExtractionSnapshot(withWarnings).fingerprint)

    const reversedObservations = { ...fields, observations: [...fields.observations].reverse() }
    expect(createXiweiExtractionSnapshot(reversedObservations).fingerprint)
      .not.toBe(createXiweiExtractionSnapshot(fields).fingerprint)
    const reversedSegments = { ...fields, segments: [...fields.segments].reverse() }
    expect(createXiweiExtractionSnapshot(reversedSegments).fingerprint)
      .not.toBe(createXiweiExtractionSnapshot(fields).fingerprint)
  })

  it('binds source bytes through sourceFileSha256 while ignoring the stored fingerprint field', () => {
    const snapshot = createXiweiExtractionSnapshot(snapshotFields())
    const forged: XiweiExtractionSnapshotV1 = { ...snapshot, fingerprint: 'f'.repeat(64) }
    expect(computeXiweiExtractionSnapshotFingerprint(forged)).toBe(snapshot.fingerprint)
    const changedBytes = createXiweiExtractionSnapshot({ ...snapshotFields(), sourceBytes: 'changed bytes' })
    expect(changedBytes.sourceFileSha256).not.toBe(snapshot.sourceFileSha256)
    expect(changedBytes.fingerprint).not.toBe(snapshot.fingerprint)
  })
})

describe('knowledgeEvidenceRowToAgentEvidenceRef', () => {
  it('converts stored integer confidence with division by 100 only', () => {
    const base = {
      id: EVIDENCE_1,
      tenantId: TENANT_ID,
      productFileId: PRODUCT_FILE_ID,
      excerpt: 'claim',
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
    }
    expect(knowledgeEvidenceRowToAgentEvidenceRef({ ...base, confidence: 95 }).confidence).toBe(0.95)
    expect(knowledgeEvidenceRowToAgentEvidenceRef({ ...base, confidence: 0 }).confidence).toBe(0)
    expect(knowledgeEvidenceRowToAgentEvidenceRef({ ...base, confidence: 100 }).confidence).toBe(1)
    expect(knowledgeEvidenceRowToAgentEvidenceRef({ ...base, confidence: 90 })).toEqual({
      id: EVIDENCE_1,
      tenantId: TENANT_ID,
      referenceKind: 'knowledge_evidence',
      sourceType: 'tenant_document',
      sourceId: PRODUCT_FILE_ID,
      claim: 'claim',
      capturedAt: '2026-08-01T00:00:00.000Z',
      confidence: 0.9,
    })
  })
})

describe('agentArtifactEvidenceRowToAgentEvidenceRef', () => {
  const base = {
    tenantId: TENANT_ID,
    evidenceId: EVIDENCE_1,
    referenceKind: 'knowledge_evidence',
    sourceType: 'tenant_document',
    sourceId: PRODUCT_FILE_ID,
    claim: 'claim',
    capturedAt: new Date('2026-08-01T00:00:00.000Z'),
    observedAt: null,
    expiresAt: null,
    confidence: 0.9,
    critical: false,
  }

  it('omits false critical and null optionals so refs round-trip byte-identically', () => {
    expect(agentArtifactEvidenceRowToAgentEvidenceRef(base)).toEqual({
      id: EVIDENCE_1,
      tenantId: TENANT_ID,
      referenceKind: 'knowledge_evidence',
      sourceType: 'tenant_document',
      sourceId: PRODUCT_FILE_ID,
      claim: 'claim',
      capturedAt: '2026-08-01T00:00:00.000Z',
      confidence: 0.9,
    })
  })

  it('preserves true critical and present instants', () => {
    expect(agentArtifactEvidenceRowToAgentEvidenceRef({
      ...base,
      critical: true,
      observedAt: new Date('2026-08-01T00:00:00.000Z'),
      expiresAt: new Date('2027-08-01T00:00:00.000Z'),
    })).toMatchObject({
      critical: true,
      observedAt: '2026-08-01T00:00:00.000Z',
      expiresAt: '2027-08-01T00:00:00.000Z',
    })
  })
})

describe('bindXiweiExtractionReadModel', () => {
  it('builds the extraction fixture and evidence closure from bound sources', () => {
    const snapshot = createXiweiExtractionSnapshot(snapshotFields())
    const bound = bindXiweiExtractionReadModel({
      scope: extractionScope(),
      asOf: AS_OF,
      snapshot,
      readback: extractionReadback(),
    })
    expect(bound.fixture).toEqual({
      adapterId: 'xiwei.extraction/1',
      modelVersion: 'xiwei-extraction-model/1',
      promptVersion: 'xiwei-extraction-prompt/1',
      capturedAt: '2026-08-02T00:00:00.000Z',
      sourceId: PRODUCT_FILE_ID,
      observations: snapshot.observations,
      segments: snapshot.segments,
      warnings: [],
    })
    expect([...bound.evidenceRefs.keys()].sort()).toEqual([EVIDENCE_1, EVIDENCE_2].sort())
    expect(bound.evidenceRefs.get(EVIDENCE_1)).toEqual({
      id: EVIDENCE_1,
      tenantId: TENANT_ID,
      referenceKind: 'knowledge_evidence',
      sourceType: 'tenant_document',
      sourceId: PRODUCT_FILE_ID,
      claim: 'The datasheet names the product Aurora 5000.',
      capturedAt: '2026-08-01T00:00:00.000Z',
      confidence: 0.95,
    })
  })

  it('rejects a fingerprint mismatch', () => {
    const snapshot = { ...createXiweiExtractionSnapshot(snapshotFields()), fingerprint: 'f'.repeat(64) }
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_SNAPSHOT_INVALID')
  })

  it('rejects a sourceFileSha256 mismatch', () => {
    const snapshot = { ...createXiweiExtractionSnapshot(snapshotFields()), sourceFileSha256: 'e'.repeat(64) }
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_SNAPSHOT_INVALID')
  })

  it('rejects a wrong schema version', () => {
    const snapshot = { ...createXiweiExtractionSnapshot(snapshotFields()), schemaVersion: 'xiwei-extraction-snapshot/0' }
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_SNAPSHOT_INVALID')
  })

  it.each([
    ['tenantId', '99999999-9999-4999-8999-999999999999'],
    ['productId', '99999999-9999-4999-8999-999999999999'],
    ['productFileId', '99999999-9999-4999-8999-999999999999'],
    ['parseJobId', '99999999-9999-4999-8999-999999999999'],
  ])('rejects a snapshot scope mismatch on %s', (field, value) => {
    const snapshot = createXiweiExtractionSnapshot({ ...snapshotFields(), [field]: value })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_BINDING_MISMATCH')
  })

  it('rejects a readback scope mismatch', () => {
    const snapshot = createXiweiExtractionSnapshot(snapshotFields())
    const readback = { ...extractionReadback(), productId: '99999999-9999-4999-8999-999999999999' }
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback,
    }), 'POSTGRES_XIWEI_BINDING_MISMATCH')
  })

  it('rejects a readback ProductFile digest that disagrees with the snapshot', () => {
    const snapshot = createXiweiExtractionSnapshot(snapshotFields())
    const readback = { ...extractionReadback(), sourceFileSha256: 'f'.repeat(64) }
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback,
    }), 'POSTGRES_XIWEI_BINDING_MISMATCH')
  })

  it('rejects self-consistent snapshot bytes/hash that disagree with ProductFile', () => {
    const snapshot = createXiweiExtractionSnapshot({
      ...snapshotFields(),
      sourceBytes: `${SOURCE_TEXT}tampered`,
    })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_BINDING_MISMATCH')
  })

  it('rejects a sourceId that is not the product file UUID', () => {
    const snapshot = createXiweiExtractionSnapshot({
      ...snapshotFields(),
      sourceId: '99999999-9999-4999-8999-999999999999',
    })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_BINDING_MISMATCH')
  })

  it('rejects a capturedAt later than the run asOf', () => {
    const snapshot = createXiweiExtractionSnapshot({ ...snapshotFields(), capturedAt: '2026-08-14T00:00:00.000Z' })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_SNAPSHOT_INVALID')
  })

  it.each([
    ['a date-only value', '2026-08-02'],
    ['an offset timezone', '2026-08-02T00:00:00.000+08:00'],
    ['missing fractional seconds', '2026-08-02T00:00:00Z'],
    ['extra fractional precision', '2026-08-02T00:00:00.0000Z'],
    ['an impossible date', '2026-02-30T00:00:00.000Z'],
    ['an impossible time', '2026-08-02T25:00:00.000Z'],
    ['a non-date string', 'not-a-date'],
    ['an empty string', ''],
  ])('rejects capturedAt with %s', (_label, capturedAt) => {
    const snapshot = createXiweiExtractionSnapshot({ ...snapshotFields(), capturedAt })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_SNAPSHOT_INVALID')
  })

  it('accepts only the exact RFC3339 UTC-millisecond form for capturedAt', () => {
    const snapshot = createXiweiExtractionSnapshot({ ...snapshotFields(), capturedAt: '2026-08-02T00:00:00.000Z' })
    const bound = bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    })
    expect(bound.fixture.capturedAt).toBe('2026-08-02T00:00:00.000Z')
    // The valid value keeps its canonical string and fingerprint behavior.
    expect(computeXiweiExtractionSnapshotFingerprint(snapshot)).toBe(snapshot.fingerprint)
  })

  it('rejects a segment whose evidence is absent from the knowledge readback', () => {
    const snapshot = createXiweiExtractionSnapshot({
      ...snapshotFields(),
      segments: [{ segmentId: 'seg-x', evidenceId: 'e1000000-0000-4000-8000-000000000099', knowledgeVersionId: VERSION_1 }],
    })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_EVIDENCE_NOT_FOUND')
  })

  it('rejects a segment whose knowledge version is absent from the readback', () => {
    const snapshot = createXiweiExtractionSnapshot({
      ...snapshotFields(),
      segments: [{ segmentId: 'seg-x', evidenceId: EVIDENCE_1, knowledgeVersionId: '88888888-8888-4888-8888-888888888899' }],
    })
    expectRuntimeError(() => bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    }), 'POSTGRES_XIWEI_BINDING_MISMATCH')
  })
})

describe('reconstructXiweiSkillInput', () => {
  const storedSnapshot = {
    context: {
      tenantId: TENANT_ID,
      actorId: '22222222-2222-4222-8222-222222222222',
      agentId: 'xiwei',
      productProfileVersion: 'profile/1',
      productProfileFingerprint: '2cb0568b29fb41b10d899ce5acef6ce978f203dd4357834f26f09ed7054116d0',
      asOf: AS_OF,
    },
    data: {
      operation: 'build-product-profile',
      productId: PRODUCT_ID,
      evidenceBundle: {
        artifactId: 'xiwei-evidence-bundle-build-1',
        artifactType: 'product_evidence_bundle',
        schemaVersion: 'xiwei-product-evidence-bundle/1',
        version: 'bundle/1',
        fingerprint: 'd51d36f3c0ffc0ea4d61d959c316844a53f3556c07a17a32d102639f5f6df036',
        producer: {
          artifactRowId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          agentRunId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          agentSkillRunId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          contentFingerprint: 'd51d36f3c0ffc0ea4d61d959c316844a53f3556c07a17a32d102639f5f6df036',
        },
      },
      targetProfileVersion: 'profile/2',
      effectiveAt: '2026-08-13T10:00:00.000Z',
      reviewPolicy: 'AUTO_COMMIT_IF_UNAMBIGUOUS',
    },
    evidenceRefs: [],
  }

  it('rebinds run identity and preserves the stored snapshot fingerprint', () => {
    const input = reconstructXiweiSkillInput(storedSnapshot, { agentRunId: RUN_ID, skillRunId: SKILL_RUN_ID })
    expect(input.context.agentRunId).toBe(RUN_ID)
    expect(input.context.skillRunId).toBe(SKILL_RUN_ID)
    expect(input.context.tenantId).toBe(TENANT_ID)
    expect(input.data).toEqual(storedSnapshot.data)
    // The rebound plaintext idempotency key never reaches the snapshot: the
    // safe snapshot of the reconstructed input must equal the stored one.
    expect(JSON.stringify(toSafeAgentInputSnapshot(input))).toBe(JSON.stringify(storedSnapshot))
    expect(computeAgentInputFingerprint(toSafeAgentInputSnapshot(input)))
      .toBe(computeAgentInputFingerprint(storedSnapshot))
  })

  it('rejects a malformed stored snapshot', () => {
    expectRuntimeError(() => reconstructXiweiSkillInput({ context: null }, { agentRunId: RUN_ID, skillRunId: SKILL_RUN_ID }),
      'POSTGRES_XIWEI_INPUT_INVALID')
  })
})

describe('xiweiArtifactStorageId', () => {
  it('keeps the accepted 69b719f legacy namespace golden UUID stable for replay lookup', () => {
    expect(xiweiArtifactStorageId(
      TENANT_ID,
      RUN_ID,
      'xiwei-evidence-bundle-build-1',
      'bundle/1',
    )).toBe('bc9b4011-2682-44cd-8945-f0cb42a15d62')
  })

  it('is deterministic, uuid-shaped, and sensitive to every part', () => {
    const id = xiweiArtifactStorageId(TENANT_ID, RUN_ID, 'xiwei-evidence-bundle-build-1', 'bundle/1')
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(xiweiArtifactStorageId(TENANT_ID, RUN_ID, 'xiwei-evidence-bundle-build-1', 'bundle/1')).toBe(id)
    expect(xiweiArtifactStorageId(TENANT_ID, RUN_ID, 'xiwei-evidence-bundle-build-1', 'bundle/2')).not.toBe(id)
    expect(xiweiArtifactStorageId(TENANT_ID, RUN_ID, 'other-key', 'bundle/1')).not.toBe(id)
  })

  it('never collides on ambiguous part boundaries', () => {
    expect(xiweiArtifactStorageId(TENANT_ID, RUN_ID, 'ab', 'c'))
      .not.toBe(xiweiArtifactStorageId(TENANT_ID, RUN_ID, 'a', 'bc'))
    expect(xiweiArtifactStorageId(TENANT_ID, 'ab', 'c', 'd'))
      .not.toBe(xiweiArtifactStorageId(TENANT_ID, 'a', 'bc', 'd'))
  })
})

describe('XiweiPostgresReadPorts', () => {
  function ports() {
    const snapshot = createXiweiExtractionSnapshot(snapshotFields())
    const bound = bindXiweiExtractionReadModel({
      scope: extractionScope(), asOf: AS_OF, snapshot, readback: extractionReadback(),
    })
    return new XiweiPostgresReadPorts({
      extraction: {
        parseJobId: PARSE_JOB_ID,
        snapshot,
        fixture: bound.fixture,
        evidenceRefs: bound.evidenceRefs,
      },
      bundles: new Map([['xiwei-evidence-bundle-build-1', {
        fixture: { adapterId: 'xiwei.evidence-bundle-store/1', bundle: { bundleVersion: 'bundle/1' } },
        evidenceRefs: [knowledgeEvidenceRowToAgentEvidenceRef({
          id: EVIDENCE_2, tenantId: TENANT_ID, productFileId: PRODUCT_FILE_ID,
          excerpt: 'bundle claim', confidence: 88, createdAt: new Date('2026-08-03T00:00:00.000Z'),
        })],
      }]]),
      predecessor: {
        profileVersionId: '99999999-9999-4999-8999-999999999991',
        fixture: { adapterId: 'xiwei.profile-store/1', profileVersionId: '99999999-9999-4999-8999-999999999991' },
        evidenceRefs: [],
      },
    })
  }

  it('dispatches provider fixture reads by declared identity only', async () => {
    const subject = ports()
    await expect(subject.readProviderFixture(PARSE_JOB_ID)).resolves.toMatchObject({ adapterId: 'xiwei.extraction/1' })
    await expect(subject.readProviderFixture('xiwei-evidence-bundle-build-1'))
      .resolves.toMatchObject({ adapterId: 'xiwei.evidence-bundle-store/1' })
    await expect(subject.readProviderFixture('99999999-9999-4999-8999-999999999991'))
      .resolves.toMatchObject({ adapterId: 'xiwei.profile-store/1' })
    await expect(subject.readProviderFixture('xiwei.extraction/1')).rejects.toMatchObject({
      code: 'POSTGRES_XIWEI_FIXTURE_NOT_FOUND',
    })
    await expect(subject.readProviderFixture(EVIDENCE_1)).rejects.toMatchObject({
      code: 'POSTGRES_XIWEI_FIXTURE_NOT_FOUND',
    })
  })

  it('resolves evidence across extraction, bundle, and predecessor closures', async () => {
    const subject = ports()
    await expect(subject.readEvidence(EVIDENCE_1)).resolves.toMatchObject({ claim: 'The datasheet names the product Aurora 5000.' })
    await expect(subject.readEvidence(EVIDENCE_2)).resolves.toMatchObject({ claim: 'The datasheet states that OEM service is supported.' })
    await expect(subject.readEvidence('e1000000-0000-4000-8000-000000000099'))
      .rejects.toMatchObject({ code: 'POSTGRES_XIWEI_EVIDENCE_NOT_FOUND' })
  })

  it('serves the exact source bytes for the bound source id only', async () => {
    const subject = ports()
    const bytes = await subject.readSource(PRODUCT_FILE_ID)
    expect(Buffer.from(bytes).toString('utf8')).toBe(SOURCE_TEXT)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(SOURCE_SHA256)
    await expect(subject.readSource(PARSE_JOB_ID)).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_FIXTURE_NOT_FOUND' })
  })

  it('never serves generic artifact reads', async () => {
    const subject = ports()
    await expect(subject.readArtifact({
      artifactId: 'xiwei-evidence-bundle-build-1',
      artifactType: 'product_evidence_bundle',
      schemaVersion: 'xiwei-product-evidence-bundle/1',
      version: 'bundle/1',
      fingerprint: 'd51d36f3c0ffc0ea4d61d959c316844a53f3556c07a17a32d102639f5f6df036',
      contentFingerprint: 'd51d36f3c0ffc0ea4d61d959c316844a53f3556c07a17a32d102639f5f6df036',
      tenantId: TENANT_ID,
    })).rejects.toMatchObject({ code: 'POSTGRES_XIWEI_ARTIFACT_READ_UNSUPPORTED' })
  })

  it('returns reference-free clones on every read', async () => {
    const subject = ports()
    const first = await subject.readProviderFixture(PARSE_JOB_ID) as { observations: unknown[] }
    first.observations.length = 0
    const second = await subject.readProviderFixture(PARSE_JOB_ID) as { observations: unknown[] }
    expect(second.observations.length).toBe(2)
  })
})

describe('xiwei profile runtime error codes', () => {
  it('never matches the module safe-failure pattern, so integrity errors abort instead of becoming business receipts', () => {
    const moduleSafeFailurePattern = /^XIWEI_[A-Z0-9_]+/
    for (const code of XIWEI_PROFILE_RUNTIME_ERROR_CODES) {
      expect(code).not.toMatch(moduleSafeFailurePattern)
    }
    const error = new XiweiProfileRuntimeError('POSTGRES_XIWEI_BINDING_MISMATCH', 'detail')
    expect(error.message).not.toMatch(moduleSafeFailurePattern)
  })
})

describe('claimed attempt binding', () => {
  it('does not treat the processor job attempt as the persisted Skill attempt', async () => {
    let transactionOpened = false
    const prisma = {
      $transaction: () => {
        transactionOpened = true
        throw new Error('transaction-opened')
      },
    }
    const runtime = new XiweiProfileRuntime({
      prisma: prisma as never,
      snapshots: { readExtractionSnapshot: async () => null },
    })
    await expect(runtime.executeClaimedRun({
      claim: { jobId: randomUUID(), generation: 1, attemptNumber: 1 },
      agentRunId: RUN_ID,
      skillRunId: SKILL_RUN_ID,
      attempt: 99,
      startedAt: '2026-08-13T09:30:00.000Z',
      completedAt: '2026-08-13T09:30:01.000Z',
    })).rejects.toThrow('transaction-opened')
    expect(transactionOpened).toBe(true)
  })
})
