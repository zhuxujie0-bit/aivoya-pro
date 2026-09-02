import assert from 'node:assert/strict';
import test from 'node:test';

import { projectRuntimeState } from '../runtime-projection.mjs';

const task = {
  schemaVersion: 3, taskId: 'projection-001', plan: { targetCount: 2 }, planHash: 'a'.repeat(64), search: {}, scope: ['PERSON_BASIC'], status: 'RUNNING', controlOwner: 'AUTOMATION', epoch: 3, phase: 'PROFILE_ENTRY', candidateQueue: [], currentContact: { profileUrl: 'https://www.linkedin.com/in/alice/' }, currentOperator: 'profile.enter-standard@1', checkpoint: { page: 1, candidateCursor: 1 }, counts: { target: 2, discovered: 2, completed: 1, failed: 0, blocked: 0 }, blockedReason: null, safeNextStep: 'CONTINUE',
};

test('runtime projection exposes product labels, controls and evidence without trusting snapshot', () => {
  const result = projectRuntimeState({ task, events: [{ type: 'CONTACT_COMMITTED', payload: { recordId: 'record-1' } }], records: [{ recordId: 'record-1', identity: { fullName: 'Alice' }, canonicalProfileUrl: task.currentContact.profileUrl, observedAt: '2026-09-02T02:00:00.000Z' }], browser: { status: '已登录', currentUrl: 'https://www.linkedin.com/feed/', needsHuman: false }, account: null, executionMode: 'ELECTRON_CONTROLLED' });
  assert.deepEqual(result, {
    schemaVersion: 3, taskId: 'projection-001', status: 'RUNNING', controlOwner: 'AUTOMATION', epoch: 3,
    phase: 'PROFILE_ENTRY', currentOperator: 'profile.enter-standard@1', currentOperatorLabel: '进入人物资料', counts: task.counts,
    currentContact: task.currentContact, currentRecord: result.currentRecord, currentEvidence: [], recentResults: result.recentResults,
    blockedReason: null, safeNextStep: 'CONTINUE', browser: task ? result.browser : null, account: null,
    executionMode: 'ELECTRON_CONTROLLED', controlAvailability: { startTask: false, pauseAndTakeOver: true, rerunCurrent: false, endTask: true },
  });
  assert.equal(result.currentRecord.recordId, 'record-1');
});

test('恢复时只使用事件和记录，旧 runtime snapshot 不会制造进度', () => {
  const result = projectRuntimeState({ task: { ...task, status: 'PAUSED', controlOwner: 'HUMAN', counts: { ...task.counts, completed: 0 } }, events: [], records: [], snapshot: { status: 'COMPLETED', counts: { completed: 99 } }, browser: { status: '等待登录', currentUrl: null, needsHuman: false }, account: null, executionMode: 'PREVIEW_READONLY' });
  assert.equal(result.status, 'PAUSED');
  assert.equal(result.counts.completed, 0);
  assert.equal(result.executionMode, 'PREVIEW_READONLY');
  assert.equal(result.controlAvailability.pauseAndTakeOver, false);
});

test('切换到下一位联系人时，当前 draft 不复用上一位已提交记录或证据', () => {
  const result = projectRuntimeState({ task: { ...task, currentContact: { profileUrl: 'https://www.linkedin.com/in/next/' }, counts: { ...task.counts, completed: 1 } }, events: [{ type: 'CONTACT_COMMITTED', payload: { recordId: 'record-1' } }], records: [{ recordId: 'record-1', canonicalProfileUrl: task.currentContact.profileUrl }], browser: { status: '已登录', currentUrl: null, needsHuman: false }, account: null, executionMode: 'ELECTRON_CONTROLLED' });
  assert.equal(result.currentRecord, null);
  assert.deepEqual(result.currentEvidence, []);
});

test('系统浏览器模式投影配对状态并保持采集控制关闭', () => {
  const browserBridge = { status: 'WAITING_FOR_LOGIN', paired: true, profileUrl: null, observedAt: '2026-09-02T09:20:00.000Z', pairingExpiresAt: null };
  const result = projectRuntimeState({ task: null, browser: { status: '等待登录', currentUrl: null, needsHuman: false }, account: null, executionMode: 'BROWSER_BRIDGE', browserBridge });
  assert.deepEqual(result.browserBridge, browserBridge);
  assert.deepEqual(result.controlAvailability, { startTask: false, pauseAndTakeOver: false, rerunCurrent: false, endTask: false });
  assert.equal(result.taskId, null);
});
