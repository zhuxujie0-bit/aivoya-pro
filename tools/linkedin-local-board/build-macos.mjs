import {
  copyFile,
  mkdtemp,
  mkdir,
  readdir,
  rm,
  stat,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const toolDir = import.meta.dirname;
const repoRoot = resolve(toolDir, '..', '..');
const signingDir = join(toolDir, 'macos-signing');
const projectPath = join(signingDir, 'AivoyaLinkedInSigningHost.xcodeproj');
const derivedData = await mkdtemp(join(tmpdir(), 'aivoya-linkedin-signing-'));
const profileDestination = join(toolDir, 'release', 'AivoyaLinkedInDev.provisionprofile');
const electronOutput = join(
  homedir(),
  'Library',
  'Caches',
  'Aivoya LinkedIn 采集',
  'build',
);

try {
  run('/opt/homebrew/bin/xcodegen', [
    'generate',
    '--spec',
    join(signingDir, 'project.yml'),
  ]);
  run('/usr/bin/xattr', ['-cr', signingDir]);
  run('/usr/bin/xcodebuild', [
    '-project',
    projectPath,
    '-scheme',
    'AivoyaLinkedInSigningHost',
    '-configuration',
    'Debug',
    '-derivedDataPath',
    derivedData,
    '-allowProvisioningUpdates',
    'DEVELOPMENT_TEAM=KSVAY65C4W',
    'CODE_SIGN_STYLE=Automatic',
    'build',
  ], { COPYFILE_DISABLE: '1' });

  const profile = await findNewestMatchingProfile();
  await mkdir(join(toolDir, 'release'), { recursive: true });
  await copyFile(profile, profileDestination);
  run(join(repoRoot, 'node_modules', '.bin', 'electron-builder'), [
    '--projectDir',
    toolDir,
    '--config',
    'electron-builder.yml',
    '--mac',
    'dir',
    '--arm64',
    `--config.directories.output=${electronOutput}`,
  ], { COPYFILE_DISABLE: '1' });
} finally {
  await rm(derivedData, { recursive: true, force: true });
}

async function findNewestMatchingProfile() {
  const directory = join(
    homedir(),
    'Library',
    'Developer',
    'Xcode',
    'UserData',
    'Provisioning Profiles',
  );
  const candidates = [];
  for (const filename of await readdir(directory)) {
    if (!filename.endsWith('.provisionprofile')) continue;
    const pathname = join(directory, filename);
    const decoded = spawnSync('/usr/bin/security', ['cms', '-D', '-i', pathname], {
      encoding: 'utf8',
    });
    if (decoded.status !== 0) continue;
    if (!decoded.stdout.includes('com.aivoya.linkedincollector.personal')) continue;
    candidates.push({ pathname, modifiedAt: (await stat(pathname)).mtimeMs });
  }
  candidates.sort((left, right) => right.modifiedAt - left.modifiedAt);
  if (!candidates[0]) {
    throw new Error('没有找到 Aivoya LinkedIn 的 macOS 开发 Profile。');
  }
  return candidates[0].pathname;
}

function run(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    throw new Error(`${command} 执行失败，退出码 ${result.status ?? '未知'}。`);
  }
}
