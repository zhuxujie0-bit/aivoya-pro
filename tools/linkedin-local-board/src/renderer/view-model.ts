export interface ProgressInput {
  readonly total: number
  readonly completed: number
  readonly failed: number
  readonly needsHuman: number
  readonly visitedProfiles?: number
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
  /**
   * 页面上观察到的头像地址。仅浏览器扩展载体会有值——面板就在 linkedin.com 页面内，
   * 这张图页面自己已经加载过，直接复用不产生额外请求。
   * 桌面客户端的账号快照里没有这个字段（本地 server 下载字节后已剥离 CDN 地址）。
   */
  readonly avatarUrl: string | null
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

/** 页面观察结果为 UNKNOWN 时的浏览器状态文案，与「尚未登录」严格区分。 */
export const INDETERMINATE_BROWSER_STATUS = '登录状态待确认'

export interface WorkbenchView {
  readonly bridge: Record<string, unknown>
  readonly bridgeMode: boolean
  readonly bridgeAuthenticated: boolean
  readonly account: AccountView
  readonly browser: Record<string, unknown>
  readonly counts: Record<string, unknown>
  readonly total: number
  readonly progress: ProgressView
  readonly fields: FieldView[]
  readonly recent: RecentResultView[]
  readonly status: string
  readonly statusLabel: string
  readonly phaseLabel: string
  readonly operator: string
  readonly controlled: boolean
  readonly availability: Record<string, unknown>
  readonly taskId: string | null
  readonly epoch: number
  readonly needsHuman: boolean
  readonly contactName: string
  readonly blockedReason: string | null
  readonly nextStepLabel: string
}

const STATUS_LABELS: Record<string, string> = {
  IDLE: '等待开始', RUNNING: '正在采集', PAUSED: '已暂停', BLOCKED: '需要人工处理', COMPLETED: '已完成', CANCELLED: '已取消',
}
const PHASE_LABELS: Record<string, string> = {
  SEARCH: '搜索条件', RESULTS: '读取候选', PROFILE_ENTRY: '进入人物资料', PROFILE_SECTION: '读取人物资料', COMPANY: '读取公司资料', COMMIT: '保存联系人', ADVANCE: '准备下一位',
}
const NEXT_STEP_LABELS: Record<string, string> = {
  START: '填写条件并开始', CONTINUE: '继续采集', PROFILE: '读取当前人物', RESULTS: '返回候选列表', RERUN_CURRENT: '从当前人物主页重新执行', USER_REVIEW: '请检查右侧页面后人工处理', RESULTS_CONTEXT: '查看采集结果',
}

/**
 * 把 runtime 快照收敛成面板与工作区共用的派生视图。
 * `hasController` 由载体传入：桌面客户端看 collector API 是否注入，浏览器扩展看后台控制器是否就绪。
 */
export function buildWorkbenchView(
  runtime: Record<string, unknown>,
  { hasController = false }: { readonly hasController?: boolean } = {},
): WorkbenchView {
  const task = isRecord(runtime.task) ? runtime.task : (isRecord(runtime.job) ? runtime.job : {})
  const browser = isRecord(runtime.browser) ? runtime.browser : {}
  const executionMode = stringValue(runtime.executionMode) ?? 'PREVIEW_READONLY'
  const bridge = isRecord(runtime.browserBridge) ? runtime.browserBridge : {}
  const counts = isRecord(runtime.counts) ? runtime.counts : task
  const total = numberValue(counts.target ?? counts.total)
  const progress = buildProgress({
    total,
    completed: numberValue(counts.completed),
    failed: numberValue(counts.failed),
    needsHuman: numberValue(counts.blocked ?? counts.needsHuman),
    visitedProfiles: typeof counts.visitedProfiles === 'number' ? counts.visitedProfiles : undefined,
  })
  const status = stringValue(runtime.status ?? task.status) ?? 'IDLE'
  const currentContact = isRecord(runtime.currentContact) ? runtime.currentContact : null
  const taskId = stringValue(runtime.taskId ?? task.taskId)
  return {
    bridge,
    bridgeMode: executionMode === 'BROWSER_BRIDGE',
    bridgeAuthenticated: stringValue(bridge.status) === 'AUTHENTICATED',
    account: buildAccountView(isRecord(runtime.account) ? runtime.account : null, browser),
    browser,
    counts,
    total,
    progress,
    fields: buildFieldRows(
      isRecord(runtime.currentRecord) ? runtime.currentRecord : null,
      Array.isArray(runtime.currentEvidence) ? runtime.currentEvidence : [],
    ),
    recent: buildRecentRows(Array.isArray(runtime.recentResults) ? runtime.recentResults.filter(isRecord) : []),
    status,
    statusLabel: STATUS_LABELS[status] ?? status,
    phaseLabel: PHASE_LABELS[stringValue(runtime.phase ?? task.phase) ?? ''] ?? '等待开始',
    operator: stringValue(runtime.currentOperatorLabel) ?? '等待下一步',
    controlled: executionMode === 'ELECTRON_CONTROLLED' && hasController,
    availability: isRecord(runtime.controlAvailability) ? runtime.controlAvailability : {},
    taskId,
    epoch: numberValue(runtime.epoch ?? task.epoch),
    needsHuman: status === 'BLOCKED' || browser.needsHuman === true || progress.needsHuman > 0,
    contactName: taskId ? (currentContact && stringValue(currentContact.fullName)) ?? '当前联系人' : '等待开始',
    blockedReason: stringValue(runtime.blockedReason ?? task.blockedReason),
    nextStepLabel: NEXT_STEP_LABELS[stringValue(runtime.safeNextStep ?? task.safeNextStep) ?? ''] ?? '请人工确认',
  }
}

export function bridgeStatusLabel(status: string): string {
  return ({
    UNPAIRED: '尚未连接', PAIRING: '正在配对', WAITING_FOR_LOGIN: '等待你登录',
    SECURITY_CHECK: '等待你完成安全验证', UNKNOWN: '页面状态待确认',
  } as Record<string, string>)[status] ?? '等待连接'
}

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
  const visited = nonNegative(job.visitedProfiles ?? 0)
  // 取两者较大值，而不是「有 visited 就只用 visited」：visitedProfiles 显式为 0
  // 而 completed 已经有数时（上游漏记），会显示「已获取 3 位 · 共处理 0 位 · 0%」，
  // 分子比分母大且比例为零，界面自相矛盾。分母至少要能装下分子。
  const processed = Math.max(visited, completed + failed)
  const percent = processed === 0 ? 0 : Math.min(100, Math.max(0, Math.round((completed / processed) * 100)))
  return { processed, pending: Math.max(0, total - completed), percent, needsHuman }
}

export function buildAccountView(
  account: Record<string, unknown> | null,
  browser: Record<string, unknown>,
): AccountView {
  const loggedIn = browser.status === '已登录'
  // UNKNOWN 是「无法判定」，不得压成「未登录」这种否定结论。
  const indeterminate = browser.status === INDETERMINATE_BROWSER_STATUS
  if (!account || !loggedIn) {
    return {
      name: loggedIn ? '正在读取账号资料' : (indeterminate ? '登录状态待确认' : '尚未登录'),
      role: loggedIn
        ? '等待资料页返回'
        : (indeterminate ? '当前页面无法判定，请打开领英首页或个人主页' : '请在右侧登录 LinkedIn'),
      company: null,
      location: null,
      observedAt: null,
      avatarAvailable: false,
      avatarUrl: null,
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
    avatarUrl: linkedInAvatarUrl(account.avatarUrl),
  }
}

/** 只接受 LinkedIn 自家 CDN 的 https 地址，其余一律丢弃。 */
function linkedInAvatarUrl(value: unknown): string | null {
  const raw = stringValue(value)
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:') return null
    return /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(url.hostname) ? url.href : null
  } catch { return null }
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

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}
