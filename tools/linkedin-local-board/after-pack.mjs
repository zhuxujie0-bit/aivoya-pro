import { spawnSync } from 'node:child_process';

export default async function removeMacFileProviderMetadata(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const result = spawnSync('/usr/bin/xattr', ['-cr', context.appOutDir], {
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error('无法清理 macOS 构建产物的扩展属性。');
  }
}
