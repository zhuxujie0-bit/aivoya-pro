import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import {
  calculateDesktopLayout,
  isAllowedBoardUrl,
  isAllowedLoginPopupUrl,
  isAllowedLinkedInUrl,
  isLinkedInViewVisible,
  viewFromBoardUrl,
  viewFromHash,
  createDesktopLayoutController,
} from '../desktop-layout.mjs';

test('collector 让本地看板铺满窗口并把 LinkedIn 放入右侧原生槽位', () => {
  assert.deepEqual(calculateDesktopLayout({ width: 1280, height: 768, view: 'collector' }), {
    shell: { x: 0, y: 0, width: 1280, height: 768 },
    board: { x: 0, y: 0, width: 1280, height: 768 },
    linkedin: { x: 476, y: 42, width: 804, height: 664 },
  });
});

test('results 收起 LinkedIn 但保留本地看板完整窗口', () => {
  assert.deepEqual(calculateDesktopLayout({ width: 1280, height: 768, view: 'results' }), {
    shell: { x: 0, y: 0, width: 1280, height: 768 },
    board: { x: 0, y: 0, width: 1280, height: 768 },
    linkedin: { x: 476, y: 42, width: 0, height: 0 },
  });
});

test('较窄窗口保持固定槽位且没有负尺寸', () => {
  assert.deepEqual(calculateDesktopLayout({ width: 1100, height: 700, view: 'collector' }), {
    shell: { x: 0, y: 0, width: 1100, height: 700 },
    board: { x: 0, y: 0, width: 1100, height: 700 },
    linkedin: { x: 476, y: 42, width: 624, height: 596 },
  });
});

test('异常尺寸会被归一化为安全整数', () => {
  const layout = calculateDesktopLayout({ width: 1400.8, height: -1 });
  assert.deepEqual(layout, {
    shell: { x: 0, y: 0, width: 1401, height: 1 },
    board: { x: 0, y: 0, width: 1401, height: 1 },
    linkedin: { x: 476, y: 42, width: 925, height: 0 },
  });
});

test('hash 只有 results 会收起原生 LinkedIn，其余都显示', () => {
  assert.equal(calculateDesktopLayout({ width: 1280, height: 768, view: 'collector' }).linkedin.width > 0, true);
  assert.equal(calculateDesktopLayout({ width: 1280, height: 768, view: 'unknown' }).linkedin.width > 0, true);
  assert.equal(calculateDesktopLayout({ width: 1280, height: 768, view: 'results' }).linkedin.width, 0);
});

test('原生视图可见性由 board hash 决定且未知 hash 回 collector', () => {
  assert.equal(viewFromHash('#results'), 'results');
  assert.equal(viewFromHash('#collector'), 'collector');
  assert.equal(viewFromHash('#login'), 'login');
  assert.equal(viewFromHash('#unexpected'), 'collector');
  assert.equal(viewFromBoardUrl('http://127.0.0.1:3377/#results'), 'results');
  assert.equal(viewFromBoardUrl('http://127.0.0.1:3377/#collector'), 'collector');
  assert.equal(viewFromBoardUrl('not-a-url'), 'collector');
  assert.equal(isLinkedInViewVisible('results'), false);
  assert.equal(isLinkedInViewVisible('collector'), true);
  assert.equal(isLinkedInViewVisible('login'), true);
  assert.equal(isLinkedInViewVisible('unexpected'), true);
});

test('layout controller 通过真实事件更新 bounds 并复用同一 LinkedIn view', () => {
  const window = new EventEmitter();
  window.getContentSize = () => [1280, 768];
  const boardView = new FakeView('http://127.0.0.1:3377/#collector');
  const linkedinView = new FakeView('https://www.linkedin.com/');
  const controller = createDesktopLayoutController({ window, boardView, linkedinView });

  assert.deepEqual(boardView.bounds, { x: 0, y: 0, width: 1280, height: 768 });
  assert.deepEqual(linkedinView.bounds, { x: 476, y: 42, width: 804, height: 664 });
  assert.equal(linkedinView.visible, true);

  boardView.url = 'http://127.0.0.1:3377/#results';
  boardView.webContents.emit('did-navigate-in-page', {}, boardView.url);
  assert.deepEqual(linkedinView.bounds, { x: 476, y: 42, width: 0, height: 0 });
  assert.equal(linkedinView.visible, false);

  boardView.url = 'http://127.0.0.1:3377/#collector';
  boardView.webContents.emit('did-navigate-in-page', {}, boardView.url);
  assert.equal(linkedinView.visible, true);
  assert.deepEqual(linkedinView.bounds, { x: 476, y: 42, width: 804, height: 664 });

  boardView.url = 'http://127.0.0.1:3377/#results';
  boardView.webContents.emit('did-finish-load');
  assert.equal(linkedinView.visible, false);
  window.getContentSize = () => [1100.6, 700.4];
  window.emit('resize');
  assert.deepEqual(boardView.bounds, { x: 0, y: 0, width: 1101, height: 700 });
  assert.deepEqual(linkedinView.bounds, { x: 476, y: 42, width: 0, height: 0 });
  assert.ok(Object.values(linkedinView.bounds).every((value) => Number.isInteger(value) && value >= 0));

  controller.dispose();
  boardView.url = 'http://127.0.0.1:3377/#collector';
  boardView.webContents.emit('did-navigate-in-page', {}, boardView.url);
  assert.equal(linkedinView.visible, false);
});

class FakeView {
  constructor(url) {
    this.url = url;
    this.webContents = new EventEmitter();
    this.webContents.getURL = () => this.url;
    this.bounds = null;
    this.visible = null;
  }

  setBounds(bounds) {
    this.bounds = { ...bounds };
  }

  setVisible(visible) {
    this.visible = visible;
  }
}

test('内嵌视图只允许安全的 LinkedIn 页面地址', () => {
  assert.equal(isAllowedLinkedInUrl('https://www.linkedin.com/'), true);
  assert.equal(isAllowedLinkedInUrl('https://cn.linkedin.com/in/example'), true);
  assert.equal(isAllowedLinkedInUrl('https://linkedin.com.evil.example/'), false);
  assert.equal(isAllowedLinkedInUrl('http://www.linkedin.com/'), false);
  assert.equal(isAllowedLinkedInUrl('javascript:alert(1)'), false);
});

test('中文监控栏不能跳出本地只读服务', () => {
  assert.equal(isAllowedBoardUrl('http://127.0.0.1:3377/'), true);
  assert.equal(isAllowedBoardUrl('http://127.0.0.1:3377/api/state'), true);
  assert.equal(isAllowedBoardUrl('http://localhost:3377/'), false);
  assert.equal(isAllowedBoardUrl('https://127.0.0.1:3377/'), false);
  assert.equal(isAllowedBoardUrl('http://127.0.0.1:3378/'), false);
});

test('登录弹窗只允许 LinkedIn 和 Google 身份页面', () => {
  assert.equal(isAllowedLoginPopupUrl('about:blank'), true);
  assert.equal(isAllowedLoginPopupUrl('https://accounts.google.com/o/oauth2/v2/auth'), true);
  assert.equal(isAllowedLoginPopupUrl('https://www.linkedin.com/checkpoint/lg/login-submit'), true);
  assert.equal(isAllowedLoginPopupUrl('https://mail.google.com/'), false);
  assert.equal(isAllowedLoginPopupUrl('https://accounts.google.com.evil.example/'), false);
  assert.equal(isAllowedLoginPopupUrl('https://appleid.apple.com/auth/authorize'), true);
  assert.equal(isAllowedLoginPopupUrl('https://id.apple.com/auth/authorize'), false);
  assert.equal(isAllowedLoginPopupUrl('javascript:alert(1)'), false);
});
