const { contextBridge, ipcRenderer } = require('electron');

const channels = Object.freeze({
  startTask: 'aivoya:linkedin-collector:start-task',
  pauseAndTakeOver: 'aivoya:linkedin-collector:pause-and-take-over',
  rerunCurrent: 'aivoya:linkedin-collector:rerun-current',
  endTask: 'aivoya:linkedin-collector:end-task',
});
const browserBridgeChannels = Object.freeze({
  beginLogin: 'aivoya:linkedin-browser-bridge:begin-login',
  focusBrowser: 'aivoya:linkedin-browser-bridge:focus-browser',
});
const scopes = new Set(['PERSON_BASIC', 'ABOUT', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'CONTACTS', 'ACTIVITIES', 'COMPANY_OVERVIEW']);
const NONCE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

function invalid(message) { const error = new TypeError(message); error.code = 'INVALID_INPUT'; throw error; }
function exact(value, keys, label) {
  const prototype = value && typeof value === 'object' && !Array.isArray(value) ? Object.getPrototypeOf(value) : null;
  if (!value || typeof value !== 'object' || Array.isArray(value) || (prototype !== null && prototype.constructor?.name !== 'Object')) invalid(`${label} 必须是普通对象`);
  const actual = Object.keys(value);
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) invalid(`${label} 字段不匹配`);
}
function dense(value, label) {
  if (!Array.isArray(value) || Object.keys(value).length !== value.length || Object.keys(value).some((key, index) => key !== String(index))) invalid(`${label} 必须是连续数组`);
}
function validateStart(value) {
  exact(value, ['requestNonce', 'search', 'scope', 'targetCount', 'activityLimit'], 'startTask');
  if (typeof value.requestNonce !== 'string' || !NONCE.test(value.requestNonce)) invalid('requestNonce 无效');
  exact(value.search, ['keyword', 'title', 'location'], 'search');
  if (typeof value.search.keyword !== 'string' || value.search.keyword.length < 1 || value.search.keyword.length > 200 || value.search.keyword !== value.search.keyword.trim()) invalid('search 无效');
  for (const key of ['title', 'location']) if (typeof value.search[key] !== 'string' || value.search[key].length > 120 || value.search[key] !== value.search[key].trim()) invalid('search 无效');
  dense(value.scope, 'scope');
  if (!value.scope.length || value.scope.length > 8 || value.scope.some((item) => !scopes.has(item)) || new Set(value.scope).size !== value.scope.length || JSON.stringify([...value.scope].sort()) !== JSON.stringify(value.scope)) invalid('scope 无效');
  if (!Number.isSafeInteger(value.targetCount) || value.targetCount < 1 || value.targetCount > 100) invalid('targetCount 无效');
  if (!Number.isSafeInteger(value.activityLimit) || value.activityLimit < 0 || value.activityLimit > 5) invalid('activityLimit 无效');
  return value;
}
function validateCommand(value) {
  exact(value, ['taskId', 'expectedEpoch'], 'collector command');
  if (typeof value.taskId !== 'string' || !TASK_ID.test(value.taskId) || !Number.isSafeInteger(value.expectedEpoch) || value.expectedEpoch < 0) invalid('collector command 无效');
  return value;
}

contextBridge.exposeInMainWorld('aivoyaLinkedInCollector', Object.freeze({
  startTask(input) {
    return ipcRenderer.invoke(channels.startTask, validateStart(input));
  },
  pauseAndTakeOver(input) { return ipcRenderer.invoke(channels.pauseAndTakeOver, validateCommand(input)); },
  rerunCurrent(input) { return ipcRenderer.invoke(channels.rerunCurrent, validateCommand(input)); },
  endTask(input) { return ipcRenderer.invoke(channels.endTask, validateCommand(input)); },
}));

contextBridge.exposeInMainWorld('aivoyaLinkedInBrowserBridge', Object.freeze({
  beginLogin() { return ipcRenderer.invoke(browserBridgeChannels.beginLogin); },
  focusBrowser() { return ipcRenderer.invoke(browserBridgeChannels.focusBrowser); },
}));
