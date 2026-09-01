import { operatorResult, readPageData, recordOperatorEvent } from './page-operators.mjs';

export async function sessionAssert(ctx = {}) {
  const startRefs = await recordOperatorEvent(ctx, 'session.assert@1', 'STARTED');
  try {
    const result = await sessionAssertImpl(ctx);
    const finishRefs = await recordOperatorEvent(ctx, 'session.assert@1', result.status, result.evidenceRefs);
    return operatorResult({ ...result, evidenceRefs: [...result.evidenceRefs, ...startRefs, ...finishRefs] });
  } catch (error) {
    await recordOperatorEvent(ctx, 'session.assert@1', 'BLOCKED');
    throw error;
  }
}
async function sessionAssertImpl(ctx = {}) {
  let page;
  try { page = await readPageData(ctx); } catch (error) {
    return operatorResult({ status: 'BLOCKED', page: null, observations: [], evidenceRefs: [], blockedReason: error.code ?? 'PAGE_UNAVAILABLE' });
  }
  const path = new URL(page.url).pathname.toLocaleLowerCase('en-US');
  const visible = `${page.title}\n${page.text}`.toLocaleLowerCase('en-US');
  let gate = null;
  if (path.startsWith('/login') || path.startsWith('/signup') || path.startsWith('/authwall') || path.includes('/uas/login') || visible.includes('sign in to linkedin') || visible.includes('登录 linkedin')) gate = ['NEEDS_USER', 'LOGIN_REQUIRED'];
  else if (path.includes('/checkpoint/')) gate = ['NEEDS_USER', 'CHECKPOINT_REQUIRED'];
  else if (path.includes('/challenge/') || visible.includes('captcha') || visible.includes('security verification') || visible.includes('验证码') || visible.includes('安全验证')) gate = ['NEEDS_USER', path.includes('/challenge/') ? 'CHALLENGE_REQUIRED' : 'CAPTCHA_REQUIRED'];
  else if (visible.includes('too many requests') || visible.includes('rate limit') || visible.includes('访问频率') || visible.includes('请求过多') || visible.includes('weekly invitation limit')) gate = ['BLOCKED', 'RATE_LIMITED'];
  else if (page.pageType === 'UNKNOWN') gate = ['BLOCKED', 'UNKNOWN_PAGE'];
  if (gate) return operatorResult({ status: gate[0], page: pageForSession(page), observations: [gate[1]], evidenceRefs: [`session-${page.contentHash.slice(0, 16)}`], blockedReason: gate[1] });
  return operatorResult({ status: 'OK', page: pageForSession(page), observations: ['SESSION_CONFIRMED'], evidenceRefs: [`session-${page.contentHash.slice(0, 16)}`], blockedReason: null });
}

function pageForSession(page) { return { pageType: page.pageType, anchorKey: 'SESSION_GATE', currentUrl: page.url, contentHash: page.contentHash }; }
