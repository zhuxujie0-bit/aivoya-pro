import {
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { updateRuntimeSnapshot } from './runtime-store.mjs';

export function normalizeAccountProfile(raw, observedAt) {
  const profileUrl = normalizeProfileUrl(raw.profileUrl);
  const headline = nullableText(raw.headline);
  const headlineParts = parseHeadline(headline);
  return {
    publicId: new URL(profileUrl).pathname.split('/').filter(Boolean).at(-1),
    fullName: requiredText(raw.fullName, '账号姓名'),
    headline,
    title: nullableText(raw.title) ?? headlineParts.title,
    companyName: nullableText(raw.companyName) ?? headlineParts.companyName,
    location: nullableText(raw.location),
    profileUrl,
    sourceUrl: profileUrl,
    observedAt,
    avatarAvailable: false,
    avatarContentType: null,
  };
}

export async function updateAccountSnapshot(
  dataDir,
  rawProfile,
  avatar,
  now = () => new Date().toISOString(),
) {
  const observedAt = now();
  const account = normalizeAccountProfile(rawProfile, observedAt);
  const avatarBytes = avatar?.bytes;
  const avatarContentType = normalizeImageContentType(avatar?.contentType);
  if (avatarBytes?.byteLength > 0 && avatarContentType) {
    const avatarTemporary = join(dataDir, `.account-avatar.${process.pid}.${randomUUID()}.tmp`);
    try {
      await writeFile(avatarTemporary, avatarBytes, { mode: 0o600 });
      await rename(avatarTemporary, join(dataDir, 'account-avatar.bin'));
      account.avatarAvailable = true;
      account.avatarContentType = avatarContentType;
    } finally {
      await rm(avatarTemporary, { force: true });
    }
  } else {
    await rm(join(dataDir, 'account-avatar.bin'), { force: true });
  }

  await updateRuntimeSnapshot(dataDir, (runtime) => ({
    ...runtime,
    updatedAt: observedAt,
    account,
  }));
  return account;
}

export async function clearAccountSnapshot(
  dataDir,
  now = () => new Date().toISOString(),
) {
  await rm(join(dataDir, 'account-avatar.bin'), { force: true });
  await updateRuntimeSnapshot(dataDir, (runtime) => ({
    ...runtime,
    updatedAt: now(),
    account: null,
  }));
}

export async function downloadPublicAccountAvatar(value, fetchImpl = fetch) {
  if (!value || typeof fetchImpl !== 'function') return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!isAllowedAvatarUrl(url)) return null;
  const response = await fetchImpl(url.href, { redirect: 'error', credentials: 'omit' }).catch(() => null);
  if (!response?.ok) return null;
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(contentType)) return null;
  const declaredSize = Number(response.headers.get('content-length') ?? 0);
  if (declaredSize > 5 * 1024 * 1024) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  return bytes.byteLength > 5 * 1024 * 1024 ? null : { bytes, contentType };
}

function normalizeProfileUrl(value) {
  const url = new URL(requiredText(value, 'LinkedIn 主页'));
  if (url.protocol !== 'https:') throw new TypeError('LinkedIn 主页必须使用 HTTPS');
  if (url.hostname !== 'linkedin.com' && !url.hostname.endsWith('.linkedin.com')) {
    throw new TypeError('LinkedIn 主页域名无效');
  }
  const match = url.pathname.match(/^\/in\/[^/]+/u);
  if (!match) throw new TypeError('LinkedIn 主页路径无效');
  return `https://www.linkedin.com${match[0]}/`;
}

function parseHeadline(headline) {
  if (!headline) return { title: null, companyName: null };
  const match = headline.match(/^(.+?)\s+(?:at|@|·)\s+(.+)$/iu);
  return match
    ? { title: match[1].trim(), companyName: match[2].trim() }
    : { title: null, companyName: null };
}

function requiredText(value, label) {
  const text = nullableText(value);
  if (!text) throw new TypeError(`${label}不能为空`);
  return text;
}

function nullableText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeImageContentType(value) {
  return ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(value)
    ? value
    : null;
}

function isAllowedAvatarUrl(url) {
  return url.protocol === 'https:' && /^(?:[^.]+\.)*licdn\.(?:com|cn)$/u.test(url.hostname);
}
