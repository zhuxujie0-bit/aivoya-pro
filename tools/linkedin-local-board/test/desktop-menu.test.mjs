import assert from 'node:assert/strict';
import test from 'node:test';

import { createApplicationMenuTemplate } from '../desktop-menu.mjs';

test('应用菜单恢复 macOS 标准复制粘贴角色', () => {
  const onClearSession = () => {};
  const template = createApplicationMenuTemplate({ onClearSession });
  const edit = template.find(({ label }) => label === '编辑');
  const roles = edit.submenu.filter(({ role }) => role).map(({ role }) => role);

  assert.deepEqual(roles, [
    'undo',
    'redo',
    'cut',
    'copy',
    'paste',
    'pasteAndMatchStyle',
    'selectAll',
  ]);
  const session = template.find(({ label }) => label === '会话');
  assert.equal(session.submenu[0].click, onClearSession);
});
