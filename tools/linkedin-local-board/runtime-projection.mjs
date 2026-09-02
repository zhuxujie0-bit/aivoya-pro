const OPERATOR_LABELS = Object.freeze({
  'session.assert@1': '确认登录会话', 'page.snapshot@1': '读取当前页面', 'search.apply@1': '应用搜索条件', 'results.read@1': '读取候选联系人', 'results.next-page@1': '读取下一页', 'results.select-next@1': '选择下一位联系人', 'profile.enter-standard@1': '进入人物资料', 'profile.open-section@1': '展开资料区块', 'profile.read-section@1': '读取资料区块', 'profile.open-contact-info@1': '打开联系方式', 'profile.read-contact-info@1': '读取联系方式', 'profile.open-activity@1': '打开近期动态', 'profile.read-activity@1': '读取近期动态', 'company.enter@1': '进入公司资料', 'company.read-overview@1': '读取公司概览', 'evidence.commit@1': '保存联系人记录', 'contact.advance@1': '推进下一位联系人',
});

export function projectRuntimeState({ task, events = [], records = [], currentEvidence = [], browser = defaultBrowser(), account = null, executionMode = 'PREVIEW_READONLY', browserBridge = null }) {
  if (!task || typeof task !== 'object') return emptyProjection({ browser, account, executionMode, browserBridge });
  const committedIds = new Set(events.filter((event) => event?.type === 'CONTACT_COMMITTED').map((event) => event.payload?.recordId).filter((id) => typeof id === 'string'));
  const committed = records.filter((record) => committedIds.has(record?.recordId));
  const hasCommitEvents = events.some((event) => event?.type === 'CONTACT_COMMITTED');
  const counts = { ...task.counts, completed: hasCommitEvents ? committed.length : 0 };
  const currentOperator = task.currentOperator ?? null;
  const status = typeof task.status === 'string' ? task.status : 'IDLE';
  const controlAvailability = {
    startTask: executionMode === 'ELECTRON_CONTROLLED' && status === 'IDLE',
    pauseAndTakeOver: executionMode === 'ELECTRON_CONTROLLED' && status === 'RUNNING' && task.controlOwner === 'AUTOMATION',
    rerunCurrent: executionMode === 'ELECTRON_CONTROLLED' && status === 'PAUSED' && task.controlOwner === 'HUMAN' && Boolean(task.currentContact?.profileUrl),
    endTask: executionMode === 'ELECTRON_CONTROLLED' && status === 'RUNNING' && task.controlOwner === 'AUTOMATION',
  };
  const latestRecord = committed.at(-1) ?? null;
  const currentRecord = latestRecord?.canonicalProfileUrl === task.currentContact?.profileUrl ? latestRecord : null;
  return {
    schemaVersion: 3, taskId: task.taskId, status, controlOwner: task.controlOwner, epoch: task.epoch,
    phase: task.phase, currentOperator, currentOperatorLabel: OPERATOR_LABELS[currentOperator] ?? '等待下一步', counts,
    currentContact: task.currentContact ?? null, currentRecord,
    currentEvidence: currentRecord ? (Array.isArray(currentEvidence) ? currentEvidence : []) : [],
    recentResults: committed.map(projectRecentResult), blockedReason: task.blockedReason ?? null,
    safeNextStep: task.safeNextStep, browser: { ...defaultBrowser(), ...browser }, account,
    executionMode, controlAvailability, ...(browserBridge ? { browserBridge: { ...browserBridge } } : {}),
  };
}

export async function recoverRuntimeProjection({ taskStore, eventStore, taskId, browser, account, executionMode = 'ELECTRON_CONTROLLED' }) {
  try {
    const task = await taskStore.readTask(taskId);
    const events = await eventStore.readVerified(taskId);
    const records = [];
    const evidence = [];
    for (const event of events.filter((item) => item.type === 'CONTACT_COMMITTED')) {
      const record = await taskStore.readRecord?.(event.payload.recordId);
      if (record) records.push(record);
      if (event.payload?.evidenceRefs && taskStore.readEvidence) for (const ref of event.payload.evidenceRefs) evidence.push(await taskStore.readEvidence(ref));
    }
    return projectRuntimeState({ task, events, records, currentEvidence: evidence, browser, account, executionMode });
  } catch (error) {
    return emptyProjection({ browser, account, executionMode, taskId, blockedReason: error?.message ?? 'STORAGE_BLOCKED', status: 'BLOCKED', safeNextStep: 'USER_REVIEW' });
  }
}

function projectRecentResult(record) {
  const identity = record?.identity ?? {};
  const roles = Array.isArray(record?.currentRoles) ? record.currentRoles : [];
  const role = roles.length === 1 ? roles[0] : null;
  return { recordId: record?.recordId ?? null, fullName: identity.fullName ?? null, title: role?.title ?? null, companyName: role?.companyName ?? null, location: identity.location ?? null, linkedinUrl: record?.canonicalProfileUrl ?? null, sourceUrl: record?.canonicalProfileUrl ?? null, observedAt: record?.observedAt ?? null, status: '已获取' };
}
function defaultBrowser() { return { status: '等待登录', currentUrl: null, needsHuman: false }; }
function emptyProjection({ browser = defaultBrowser(), account = null, executionMode, taskId = null, blockedReason = null, status = 'IDLE', safeNextStep = 'START', browserBridge = null }) { return { schemaVersion: 3, taskId, status, controlOwner: 'HUMAN', epoch: 0, phase: 'SEARCH', currentOperator: null, currentOperatorLabel: '等待下一步', counts: { target: 0, discovered: 0, completed: 0, failed: 0, blocked: 0 }, currentContact: null, currentRecord: null, currentEvidence: [], recentResults: [], blockedReason, safeNextStep, browser: { ...defaultBrowser(), ...browser }, account, executionMode, controlAvailability: { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false }, ...(browserBridge ? { browserBridge: { ...browserBridge } } : {}) }; }
