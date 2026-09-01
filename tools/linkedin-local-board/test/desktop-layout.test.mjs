import assert from 'node:assert/strict';
import test from 'node:test';

import {
  calculateDesktopLayout,
  isAllowedBoardUrl,
  isAllowedLoginPopupUrl,
  isAllowedLinkedInUrl,
} from '../desktop-layout.mjs';

test('常规窗口为中文监控栏保留约三成八宽度', () => {
  assert.deepEqual(calculateDesktopLayout({ width: 1400, height: 900 }), {
    board: { x: 0, y: 0, width: 532, height: 900 },
    linkedin: { x: 533, y: 0, width: 867, height: 900 },
  });
});

test('较窄窗口仍保留可操作的监控栏且没有负尺寸', () => {
  assert.deepEqual(calculateDesktopLayout({ width: 800, height: 600 }), {
    board: { x: 0, y: 0, width: 340, height: 600 },
    linkedin: { x: 341, y: 0, width: 459, height: 600 },
  });
});

test('异常尺寸会被归一化为安全整数', () => {
  const layout = calculateDesktopLayout({ width: 1400.8, height: -1 });
  assert.deepEqual(layout, {
    board: { x: 0, y: 0, width: 532, height: 1 },
    linkedin: { x: 533, y: 0, width: 868, height: 1 },
  });
});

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
  assert.equal(isAllowedLoginPopupUrl('javascript:alert(1)'), false);
});
