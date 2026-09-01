import {
  access,
  cp,
  mkdir,
  rename,
  rm,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const appName = 'Aivoya LinkedIn 采集.app';
const source = join(
  homedir(),
  'Library',
  'Caches',
  'Aivoya LinkedIn 采集',
  'build',
  'mac-arm64',
  appName,
);
const applicationsDir = join(homedir(), 'Applications');
const destination = join(applicationsDir, appName);
const staging = join(applicationsDir, `.${appName}.installing`);

await access(source);
await mkdir(applicationsDir, { recursive: true });
await rm(staging, { recursive: true, force: true });
await cp(source, staging, {
  recursive: true,
  force: true,
  verbatimSymlinks: true,
});

try {
  await access(destination);
  const timestamp = new Date().toISOString().replaceAll(/[:.]/gu, '-');
  await rename(destination, join(applicationsDir, `${appName}.backup-${timestamp}`));
} catch {
  // 首次安装没有旧版本。
}

await rename(staging, destination);
process.stdout.write(`已安装：${destination}\n`);
const opener = spawn('/usr/bin/open', [destination], {
  detached: true,
  stdio: 'ignore',
});
opener.unref();
