import { randomUUID } from 'node:crypto';

import { createTaskPlan } from './collector-v3-contract.mjs';

export const COLLECTOR_IPC_CHANNELS = Object.freeze({
  startTask: 'aivoya:linkedin-collector:start-task',
  pauseAndTakeOver: 'aivoya:linkedin-collector:pause-and-take-over',
  rerunCurrent: 'aivoya:linkedin-collector:rerun-current',
  endTask: 'aivoya:linkedin-collector:end-task',
});

const CHANNELS = Object.freeze(Object.values(COLLECTOR_IPC_CHANNELS));
const START_KEYS = new Set(['requestNonce', 'search', 'scope', 'targetCount', 'activityLimit']);
const COMMAND_KEYS = new Set(['taskId', 'expectedEpoch']);
const SCOPE = new Set(['PERSON_BASIC', 'ABOUT', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'CONTACTS', 'ACTIVITIES', 'COMPANY_OVERVIEW']);
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const NONCE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

function error(code, message) {
  const result = new TypeError(message);
  result.code = code;
  return result;
}

function plain(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw error('INVALID_INPUT', `${label} 必须是普通对象`);
}

function exact(value, allowed, label) {
  plain(value, label);
  const keys = Object.keys(value);
  if (keys.length !== allowed.size || keys.some((key) => !allowed.has(key))) throw error('INVALID_INPUT', `${label} 字段不匹配`);
}

function validateStart(value) {
  exact(value, START_KEYS, 'startTask');
  if (typeof value.requestNonce !== 'string' || !NONCE.test(value.requestNonce)) throw error('INVALID_INPUT', 'requestNonce 无效');
  exact(value.search, new Set(['keyword', 'title', 'location']), 'search');
  if (typeof value.search.keyword !== 'string' || value.search.keyword.length < 1 || value.search.keyword.length > 200 || value.search.keyword !== value.search.keyword.trim()) throw error('INVALID_INPUT', 'search.keyword 无效');
  for (const key of ['title', 'location']) {
    if (typeof value.search[key] !== 'string' || value.search[key].length > 120 || value.search[key] !== value.search[key].trim()) throw error('INVALID_INPUT', `search.${key} 无效`);
  }
  if (!Array.isArray(value.scope) || Object.keys(value.scope).length !== value.scope.length || Object.keys(value.scope).some((key, index) => key !== String(index)) || value.scope.length === 0 || value.scope.length > 8
    || value.scope.some((item) => typeof item !== 'string' || !SCOPE.has(item))
    || new Set(value.scope).size !== value.scope.length
    || JSON.stringify([...value.scope].sort()) !== JSON.stringify(value.scope)) throw error('INVALID_INPUT', 'scope 无效');
  if (!Number.isSafeInteger(value.targetCount) || value.targetCount < 1 || value.targetCount > 100) throw error('INVALID_INPUT', 'targetCount 无效');
  if (!Number.isSafeInteger(value.activityLimit) || value.activityLimit < 0 || value.activityLimit > 5) throw error('INVALID_INPUT', 'activityLimit 无效');
  return value;
}

function validateCommand(value) {
  exact(value, COMMAND_KEYS, 'collector command');
  if (typeof value.taskId !== 'string' || !TASK_ID.test(value.taskId)) throw error('INVALID_INPUT', 'taskId 无效');
  if (!Number.isSafeInteger(value.expectedEpoch) || value.expectedEpoch < 0) throw error('INVALID_INPUT', 'expectedEpoch 无效');
  return value;
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

function assertAuthorized(event, trustedOrigin, trustedWebContents) {
  if (!event || event.sender !== trustedWebContents || event.senderFrame !== trustedWebContents.mainFrame) throw error('IPC_UNAUTHORIZED', 'IPC sender 不受信任');
  let origin;
  try { origin = new URL(event.senderFrame.url).origin; } catch { throw error('IPC_UNAUTHORIZED', 'IPC frame URL 无效'); }
  if (origin !== trustedOrigin) throw error('IPC_UNAUTHORIZED', 'IPC frame origin 不受信任');
}

export function registerCollectorIpc({ ipcMain, controller, trustedOrigin, trustedWebContents }) {
  if (!ipcMain || typeof ipcMain.handle !== 'function' || typeof ipcMain.removeHandler !== 'function') throw new TypeError('ipcMain 无效');
  if (!controller || typeof controller.startTask !== 'function' || typeof controller.pauseAndTakeOver !== 'function'
    || typeof controller.rerunCurrent !== 'function' || typeof controller.cancelTask !== 'function') throw new TypeError('controller 无效');
  if (typeof trustedOrigin !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+$/u.test(trustedOrigin)) throw new TypeError('trustedOrigin 无效');
  if (!trustedWebContents || !trustedWebContents.mainFrame) throw new TypeError('trustedWebContents 无效');

  const requests = new Map();
  const guard = (handler) => async (event, value) => {
    assertAuthorized(event, trustedOrigin, trustedWebContents);
    return handler(value);
  };
  const start = guard(async (value) => {
    validateStart(value);
    const fingerprint = stable(value);
    const previous = requests.get(value.requestNonce);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw error('REQUEST_NONCE_REPLAY', 'requestNonce 已用于其它任务');
      return previous.promise;
    }
    const taskId = randomUUID();
    const planInput = { taskId, search: value.search, scope: value.scope, targetCount: value.targetCount, activityLimit: value.activityLimit };
    const promise = Promise.resolve().then(() => controller.startTask(createTaskPlan(planInput)));
    requests.set(value.requestNonce, { fingerprint, promise });
    while (requests.size > 100) requests.delete(requests.keys().next().value);
    return promise;
  });
  const command = (method) => guard(async (value) => controller[method](validateCommand(value)));
  ipcMain.handle(COLLECTOR_IPC_CHANNELS.startTask, start);
  ipcMain.handle(COLLECTOR_IPC_CHANNELS.pauseAndTakeOver, command('pauseAndTakeOver'));
  ipcMain.handle(COLLECTOR_IPC_CHANNELS.rerunCurrent, command('rerunCurrent'));
  ipcMain.handle(COLLECTOR_IPC_CHANNELS.endTask, command('cancelTask'));

  return function dispose() {
    for (const channel of CHANNELS) ipcMain.removeHandler(channel);
    requests.clear();
  };
}

export { validateCommand, validateStart };
