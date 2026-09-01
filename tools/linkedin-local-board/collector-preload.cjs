const { contextBridge, ipcRenderer } = require('electron');
const { randomUUID } = require('node:crypto');

const channels = Object.freeze({
  startTask: 'aivoya:linkedin-collector:start-task',
  pauseAndTakeOver: 'aivoya:linkedin-collector:pause-and-take-over',
  rerunCurrent: 'aivoya:linkedin-collector:rerun-current',
  endTask: 'aivoya:linkedin-collector:end-task',
});
const scopes = new Set(['PERSON_BASIC', 'ABOUT', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'CONTACTS', 'ACTIVITIES', 'COMPANY_OVERVIEW']);

function invalid(message) { const error = new TypeError(message); error.code = 'INVALID_INPUT'; throw error; }
function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) invalid(`${label} 必须是普通对象`);
  const actual = Object.keys(value);
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) invalid(`${label} 字段不匹配`);
}
function validateStart(value) {
  exact(value, ['requestNonce', 'search', 'scope', 'targetCount', 'activityLimit'], 'startTask');
  if (typeof value.requestNonce !== 'string' || !value.requestNonce) invalid('requestNonce 无效');
  exact(value.search, ['keyword', 'title', 'location'], 'search');
  if (typeof value.search.keyword !== 'string' || !value.search.keyword.trim() || value.search.keyword !== value.search.keyword.trim()) invalid('search 无效');
  for (const key of ['title', 'location']) if (typeof value.search[key] !== 'string' || value.search[key] !== value.search[key].trim()) invalid('search 无效');
  if (!Array.isArray(value.scope) || !value.scope.length || value.scope.some((item) => !scopes.has(item)) || new Set(value.scope).size !== value.scope.length) invalid('scope 无效');
  if (!Number.isSafeInteger(value.targetCount) || value.targetCount < 1 || value.targetCount > 100) invalid('targetCount 无效');
  if (!Number.isSafeInteger(value.activityLimit) || value.activityLimit < 0 || value.activityLimit > 5) invalid('activityLimit 无效');
  return value;
}
function validateCommand(value) {
  exact(value, ['taskId', 'expectedEpoch'], 'collector command');
  if (typeof value.taskId !== 'string' || !value.taskId || !Number.isSafeInteger(value.expectedEpoch) || value.expectedEpoch < 0) invalid('collector command 无效');
  return value;
}

contextBridge.exposeInMainWorld('aivoyaLinkedInCollector', Object.freeze({
  startTask(input) {
    const payload = { requestNonce: randomUUID(), ...input };
    return ipcRenderer.invoke(channels.startTask, validateStart(payload));
  },
  pauseAndTakeOver(input) { return ipcRenderer.invoke(channels.pauseAndTakeOver, validateCommand(input)); },
  rerunCurrent(input) { return ipcRenderer.invoke(channels.rerunCurrent, validateCommand(input)); },
  endTask(input) { return ipcRenderer.invoke(channels.endTask, validateCommand(input)); },
}));
