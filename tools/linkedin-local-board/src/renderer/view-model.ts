export interface ProgressInput {
  readonly total: number
  readonly completed: number
  readonly failed: number
  readonly needsHuman: number
}

export interface ProgressView {
  readonly processed: number
  readonly pending: number
  readonly percent: number
  readonly needsHuman: number
}

export interface AccountView {
  readonly name: string
  readonly role: string
  readonly company: string | null
  readonly location: string | null
  readonly observedAt: string | null
  readonly avatarAvailable: boolean
}

export interface FieldView {
  readonly key: FieldKey
  readonly name: string
  readonly value: string | null
  readonly valueLabel: string
  readonly status: string
  readonly evidence: string | null
}

export interface RecentResultView {
  readonly recordId: string
  readonly name: string
  readonly title: string
  readonly company: string
  readonly linkedinUrl: string | null
  readonly sourceUrl: string | null
  readonly collectedAt: string | null
  readonly status: string
}

export type FieldKey = 'fullName' | 'title' | 'companyName' | 'linkedinUrl' | 'sourceUrl' | 'collectedAt'

const FIELD_DEFINITIONS: ReadonlyArray<readonly [FieldKey, string]> = [
  ['fullName', '联系人姓名'],
  ['title', '当前职位'],
  ['companyName', '所属公司'],
  ['linkedinUrl', 'LinkedIn 主页'],
  ['sourceUrl', '采集来源'],
  ['collectedAt', '采集时间'],
]

export function buildProgress(job: ProgressInput): ProgressView {
  const completed = nonNegative(job.completed)
  const failed = nonNegative(job.failed)
  const needsHuman = nonNegative(job.needsHuman)
  const total = nonNegative(job.total)
  const processed = completed + failed
  const percent = total === 0 ? 0 : Math.min(100, Math.max(0, Math.round((processed / total) * 100)))
  return { processed, pending: Math.max(0, total - processed), percent, needsHuman }
}

export function buildAccountView(
  account: Record<string, unknown> | null,
  browser: Record<string, unknown>,
): AccountView {
  const loggedIn = browser.status === '已登录'
  if (!account || !loggedIn) {
    return {
      name: loggedIn ? '正在读取账号资料' : '尚未登录',
      role: loggedIn ? '等待资料页返回' : '请在右侧登录 LinkedIn',
      company: null,
      location: null,
      observedAt: null,
      avatarAvailable: false,
    }
  }
  return {
    name: stringValue(account.fullName) ?? '账号资料未返回',
    role: stringValue(account.title)
      ? `资料声明职位：${stringValue(account.title)}`
      : stringValue(account.headline) ?? '职位尚未声明',
    company: stringValue(account.companyName) ? `资料声明公司：${stringValue(account.companyName)}` : null,
    location: stringValue(account.location),
    observedAt: stringValue(account.observedAt),
    avatarAvailable: account.avatarAvailable === true,
  }
}

export function buildFieldRows(currentRecord: Record<string, unknown> | null, currentEvidence: readonly unknown[] = []): FieldView[] {
  const record = normalizeRecord(currentRecord)
  const states = isRecord(record?.fieldStates) ? record.fieldStates : null
  const evidence = currentEvidence.length > 0 ? currentEvidence : (Array.isArray(currentRecord?.evidence) ? currentRecord.evidence : [])
  return FIELD_DEFINITIONS.map(([key, name]) => {
    const value = stringValue(record?.[key])
    const matchingEvidence = evidence.find((item) => isRecord(item) && item.field === key)
    return {
      key,
      name,
      value,
      valueLabel: value ?? '尚未获取',
      status: stringValue(states?.[key]) ?? '等待获取',
      evidence: isRecord(matchingEvidence) ? stringValue(matchingEvidence.excerpt) : null,
    }
  })
}

function normalizeRecord(record: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!record) return null
  if (!isRecord(record.identity)) return record
  const roles = Array.isArray(record.currentRoles) ? record.currentRoles.filter(isRecord) : []
  const role = roles.length === 1 ? roles[0] : null
  return {
    fullName: record.identity.fullName ?? null,
    title: role?.title ?? null,
    companyName: role?.companyName ?? null,
    linkedinUrl: record.canonicalProfileUrl ?? null,
    sourceUrl: record.canonicalProfileUrl ?? null,
    collectedAt: record.observedAt ?? null,
    fieldStates: roles.length > 1 ? { title: '未知', companyName: '未知' } : record.fieldStates,
    evidence: record.evidence,
  }
}

export function buildRecentRows(results: readonly Record<string, unknown>[]): RecentResultView[] {
  return results.map((result, index) => ({
    recordId: stringValue(result.recordId) ?? `record-${index}`,
    name: stringValue(result.fullName) ?? '未命名联系人',
    title: stringValue(result.title) ?? '职位尚未获取',
    company: stringValue(result.companyName) ?? '公司尚未获取',
    linkedinUrl: stringValue(result.linkedinUrl),
    sourceUrl: stringValue(result.sourceUrl),
    collectedAt: stringValue(result.collectedAt),
    status: stringValue(result.status) ?? '状态未知',
  }))
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0
}
