import { createStatePoller } from './poll-state.js';
import {
  buildAccountView,
  buildFieldRows,
  buildProgress,
  buildRecentRows,
  filterPresent,
} from './view-model.js';

const elements = {
  pollStatus: document.querySelector('#poll-status'),
  overviewTitle: document.querySelector('#overview-title'),
  jobStatus: document.querySelector('#job-status'),
  currentAction: document.querySelector('#current-action'),
  progress: document.querySelector('#job-progress'),
  progressCount: document.querySelector('#progress-count'),
  progressPercent: document.querySelector('#progress-percent'),
  completedCount: document.querySelector('#completed-count'),
  failedCount: document.querySelector('#failed-count'),
  humanCount: document.querySelector('#human-count'),
  browserTitle: document.querySelector('#browser-title'),
  aiStatus: document.querySelector('#ai-status'),
  accountAvatar: document.querySelector('#account-avatar'),
  accountAvatarFallback: document.querySelector('#account-avatar-fallback'),
  accountName: document.querySelector('#account-name'),
  accountRole: document.querySelector('#account-role'),
  accountCompany: document.querySelector('#account-company'),
  accountLocation: document.querySelector('#account-location'),
  accountObserved: document.querySelector('#account-observed'),
  humanAlert: document.querySelector('#human-alert'),
  fieldList: document.querySelector('#field-list'),
  recentResults: document.querySelector('#recent-results'),
  updatedTime: document.querySelector('#updated-time'),
};

function createNode(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function replace(container, ...children) {
  container.replaceChildren(...children.filter(Boolean));
}

function formatTime(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '时间未知';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(parsed);
}

function renderFields(currentRecord) {
  replace(elements.fieldList, ...buildFieldRows(currentRecord).map((field) => {
    const row = createNode('article', 'field-row');
    const content = createNode('div', 'field-content');
    content.append(
      createNode('span', 'field-name', field.name),
      createNode('strong', field.value ? '' : 'muted', field.value ?? '尚未获取'),
    );
    const meta = createNode('div', 'field-meta');
    meta.append(...filterPresent(
      createNode('span', `field-status field-status--${statusClass(field.status)}`, field.status),
      field.evidence ? createNode('small', '', field.evidence) : null,
    ));
    row.append(content, meta);
    return row;
  }));
}

function renderRecent(results) {
  const rows = buildRecentRows(results);
  if (rows.length === 0) {
    replace(elements.recentResults, createNode('p', 'empty-state', '完成采集后，结果会显示在这里。'));
    return;
  }
  replace(elements.recentResults, ...rows.slice(0, 8).map((result) => {
    const row = createNode('article', 'result-row');
    const content = createNode('div');
    content.append(
      createNode('strong', '', result.name),
      createNode('span', '', result.company),
    );
    row.append(content, createNode('span', 'result-status', result.status));
    return row;
  }));
}

function statusClass(status) {
  return {
    '已获取': 'done',
    '正在获取': 'active',
    '未获取': 'missing',
    '需要人工处理': 'human',
  }[status] ?? 'waiting';
}

function render(state) {
  const { runtime } = state;
  const progress = buildProgress(runtime.job);
  const account = buildAccountView(runtime.account, runtime.browser);
  elements.overviewTitle.textContent = runtime.job.currentName ?? '等待采集任务';
  elements.jobStatus.textContent = runtime.job.status;
  elements.currentAction.textContent = runtime.job.currentAction;
  elements.progress.value = progress.percent;
  elements.progressCount.textContent = `${progress.processed} / ${runtime.job.total}`;
  elements.progressPercent.textContent = `${progress.percent}%`;
  elements.completedCount.textContent = String(runtime.job.completed);
  elements.failedCount.textContent = String(runtime.job.failed);
  elements.humanCount.textContent = String(runtime.job.needsHuman);
  elements.browserTitle.textContent = runtime.browser.status;
  elements.aiStatus.textContent = runtime.browser.aiStatus;
  elements.humanAlert.hidden = !runtime.browser.needsHuman;
  elements.accountName.textContent = account.name;
  elements.accountRole.textContent = account.role;
  setOptionalText(elements.accountCompany, account.company);
  setOptionalText(elements.accountLocation, account.location);
  setOptionalText(
    elements.accountObserved,
    account.observedAt ? `观察于 ${formatTime(account.observedAt)}` : null,
  );
  elements.accountAvatar.hidden = !account.avatarAvailable;
  elements.accountAvatarFallback.hidden = account.avatarAvailable;
  if (account.avatarAvailable) {
    elements.accountAvatar.src = `/api/account/avatar?v=${encodeURIComponent(account.observedAt ?? runtime.updatedAt)}`;
  } else {
    elements.accountAvatar.removeAttribute('src');
  }
  elements.updatedTime.textContent = `更新于 ${formatTime(runtime.updatedAt)}`;
  renderFields(runtime.currentRecord);
  renderRecent(runtime.recentResults);
  setPollStatus('ok', '状态已同步');
}

function setOptionalText(element, value) {
  element.hidden = !value;
  element.textContent = value ?? '';
}

function setPollStatus(kind, text) {
  elements.pollStatus.className = `sync-state sync-state--${kind}`;
  const label = elements.pollStatus.querySelector('.poll-status__text');
  if (label) label.textContent = text;
}

const poller = createStatePoller({
  fetchState: async () => {
    const response = await fetch('/api/state', {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`状态读取失败：${response.status}`);
    return response.json();
  },
  onState: render,
  onError: () => setPollStatus('error', '状态读取失败，正在重试'),
});

window.addEventListener('beforeunload', () => poller.stop(), { once: true });
void poller.start();
