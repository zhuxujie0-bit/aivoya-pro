import { createStatePoller } from './poll-state.js';
import { buildTaskDetails, deriveTaskStats, milestoneSummary } from './view-model.js';

const elements = {
  pollStatus: document.querySelector('#poll-status'),
  snapshotTime: document.querySelector('#snapshot-time'),
  truthBanner: document.querySelector('#truth-banner'),
  truthTitle: document.querySelector('#truth-title'),
  projectUpdated: document.querySelector('#project-updated'),
  milestones: document.querySelector('#milestone-list'),
  connections: document.querySelector('#connection-list'),
  stats: document.querySelector('#task-stats'),
  tasks: document.querySelector('#task-list'),
  detail: document.querySelector('#task-detail'),
  events: document.querySelector('#event-list'),
};

let selectedTaskId = null;
let latestState = null;

const statusLabels = {
  COMPLETE: '已完成',
  IN_PROGRESS: '进行中',
  NOT_STARTED: '未开始',
  READY: '就绪',
  LIVE_DISABLED: '真实采集未启用',
  NONE: '无外部连接',
  COMPLETED: '已完成',
  RUNNING: '运行中',
  QUEUED: '排队中',
  BLOCKED: '已阻断',
  FAILED: '失败',
};

const statCards = [
  ['total', '总任务'],
  ['completed', '已完成'],
  ['running', '运行中'],
  ['queued', '排队中'],
  ['blocked', '已阻断'],
  ['failed', '失败'],
];

function node(tag, className, text) {
  const value = document.createElement(tag);
  if (className) value.className = className;
  if (text !== undefined) value.textContent = text;
  return value;
}

function replace(container, ...children) {
  container.replaceChildren(...children.filter(Boolean));
}

function badge(status) {
  return node('span', `status status--${String(status).toLowerCase().replaceAll('_', '-')}`, statusLabels[status] ?? status);
}

function formatTime(value) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(parsed);
}

function renderTruth(state) {
  const { runtime, truth } = state;
  elements.truthBanner.classList.toggle('truth-banner--safe', runtime.liveAccess === 'LIVE_DISABLED');
  elements.truthTitle.textContent = `${runtime.sourceMode} · ${runtime.liveAccess}`;
  const message = node('p', '', `${truth.networkBoundary} ${truth.unknownMeaning}；${truth.presentMeaning}。`);
  elements.truthTitle.nextElementSibling?.replaceWith(message);
  elements.snapshotTime.textContent = `快照 ${formatTime(runtime.generatedAt)}`;
}

function renderMilestones(project) {
  const summary = milestoneSummary(project);
  elements.projectUpdated.textContent = `${summary.complete}/${summary.total} 项完成 · 更新 ${formatTime(project.updatedAt)}`;
  const fragment = document.createDocumentFragment();
  project.milestones.forEach((milestone, index) => {
    const card = node('article', 'milestone');
    const top = node('div', 'milestone__top');
    const number = node('span', 'milestone__number', String(index + 1).padStart(2, '0'));
    const title = node('h3', '', milestone.title);
    top.append(number, title, badge(milestone.status));
    const track = node('div', 'progress-track');
    const bar = node('span', 'progress-bar');
    bar.style.width = `${milestone.progress}%`;
    track.append(bar);
    card.append(top, node('p', 'milestone__note', milestone.note), track);
    fragment.append(card);
  });
  replace(elements.milestones, fragment);
}

function renderConnections(connections) {
  replace(elements.connections, ...connections.map((connection) => {
    const row = node('article', 'connection');
    const heading = node('div', 'connection__heading');
    heading.append(node('strong', '', connection.label), badge(connection.status));
    row.append(heading, node('p', '', connection.detail));
    return row;
  }));
}

function renderStats(tasks) {
  const stats = deriveTaskStats(tasks);
  replace(elements.stats, ...statCards.map(([key, label]) => {
    const card = node('div', `stat stat--${key}`);
    card.append(node('strong', '', String(stats[key])), node('span', '', label));
    return card;
  }));
}

function renderTasks(tasks) {
  if (!tasks.length) {
    replace(elements.tasks, node('p', 'empty-state', '当前快照没有任务。空列表不代表验证失败。'));
    return;
  }
  if (!tasks.some((task) => task.id === selectedTaskId)) selectedTaskId = tasks[0].id;

  const table = node('table', 'task-table');
  const head = node('thead');
  const headerRow = node('tr');
  ['编号', '任务', '目标', '阶段', '状态', '任职声明'].forEach((label) => headerRow.append(node('th', '', label)));
  head.append(headerRow);
  const body = node('tbody');
  tasks.forEach((task) => {
    const row = node('tr', task.id === selectedTaskId ? 'selected' : '');
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `查看 ${task.title} 的证据`);
    const select = () => {
      selectedTaskId = task.id;
      renderTasks(tasks);
      renderDetails(latestState.runtime.tasks, latestState.runtime.evidence);
    };
    row.addEventListener('click', select);
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        select();
      }
    });
    [
      node('code', '', task.id),
      node('strong', '', task.title),
      node('span', '', task.target),
      node('span', '', task.stage),
      badge(task.status),
      node('span', task.employmentClaim?.state === 'UNKNOWN' ? 'claim claim--unknown' : 'claim', task.employmentClaim?.display ?? '—'),
    ].forEach((content) => {
      const cell = node('td');
      cell.append(content);
      row.append(cell);
    });
    body.append(row);
  });
  table.append(head, body);
  replace(elements.tasks, table);
}

function renderDetails(tasks, evidence) {
  const details = buildTaskDetails(selectedTaskId, tasks, evidence);
  if (!details.task) {
    replace(elements.detail, node('p', 'empty-state', '选择任务后显示证据。'));
    return;
  }
  const task = details.task;
  const header = node('div', 'detail-head');
  const titleBlock = node('div');
  titleBlock.append(node('span', 'eyebrow', task.id), node('h3', '', task.title));
  header.append(titleBlock, badge(task.status));

  const summary = node('div', 'detail-summary');
  summary.append(
    labelledValue('目标', task.target),
    labelledValue('当前阶段', task.stage),
    labelledValue('证据结论', task.result.confidence),
    labelledValue('任职语义', task.employmentClaim?.display ?? '未提供'),
  );

  const explanation = node('p', 'detail-explanation', task.result.summary);
  const evidenceTitle = node('h4', '', `证据引用（${details.evidence.length}）`);
  const evidenceList = node('div', 'evidence-list');
  if (!details.evidence.length) {
    evidenceList.append(node('p', 'empty-state', '该任务没有证据引用。'));
  } else {
    details.evidence.forEach((item) => {
      const card = node('article', 'evidence-card');
      const top = node('div', 'evidence-card__top');
      top.append(node('span', 'evidence-kind', item.kind), node('code', '', item.id));
      card.append(top, node('p', '', item.summary), node('small', '', item.reference));
      evidenceList.append(card);
    });
  }
  replace(elements.detail, header, summary, explanation, evidenceTitle, evidenceList);
}

function labelledValue(label, value) {
  const block = node('div', 'labelled-value');
  block.append(node('span', '', label), node('strong', '', value));
  return block;
}

function renderEvents(events) {
  replace(elements.events, ...events.map((event) => {
    const item = node('li', `event event--${event.level.toLowerCase()}`);
    item.append(node('time', '', formatTime(event.at)), node('span', 'event__level', event.level), node('p', '', event.message));
    return item;
  }));
}

function render(state) {
  latestState = state;
  renderTruth(state);
  renderMilestones(state.project);
  renderConnections(state.runtime.connections);
  renderStats(state.runtime.tasks);
  renderTasks(state.runtime.tasks);
  renderDetails(state.runtime.tasks, state.runtime.evidence);
  renderEvents(state.runtime.events);
  setPollStatus('ok', '本地快照已同步');
}

function setPollStatus(kind, text) {
  elements.pollStatus.className = `poll-status poll-status--${kind}`;
  const label = elements.pollStatus.querySelector('.poll-status__text');
  if (label) label.textContent = text;
}

const poller = createStatePoller({
  fetchState: async () => {
    const response = await fetch('/api/state', { cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`STATE_HTTP_${response.status}`);
    return response.json();
  },
  onState: render,
  onError: () => setPollStatus('error', '快照读取失败，仍会继续重试'),
});

window.addEventListener('beforeunload', () => poller.stop(), { once: true });
void poller.start();
