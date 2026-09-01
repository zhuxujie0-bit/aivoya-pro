const FIELD_DEFINITIONS = [
  ['fullName', '联系人姓名'],
  ['title', '当前职位'],
  ['companyName', '所属公司'],
  ['linkedinUrl', 'LinkedIn 主页'],
  ['sourceUrl', '采集来源'],
  ['collectedAt', '采集时间'],
];

export function buildProgress(job) {
  const processed = job.completed + job.failed + job.needsHuman;
  const percent = job.total === 0
    ? 0
    : Math.min(100, Math.max(0, Math.round((processed / job.total) * 100)));
  return {
    processed,
    pending: Math.max(0, job.total - processed),
    percent,
  };
}

export function buildFieldRows(currentRecord) {
  return FIELD_DEFINITIONS.map(([key, name]) => {
    const evidence = currentRecord?.evidence?.find((item) => item.field === key);
    return {
      name,
      status: currentRecord?.fieldStates?.[key] ?? '等待获取',
      value: currentRecord?.[key] ?? null,
      evidence: evidence?.excerpt ?? null,
    };
  });
}

export function filterPresent(...values) {
  return values.filter((value) => value !== null && value !== undefined);
}

export function buildRecentRows(results) {
  return results.map((result) => ({
    name: result.fullName ?? '未命名联系人',
    company: result.companyName ?? '公司尚未获取',
    status: result.status ?? '状态未知',
  }));
}

export function buildAccountView(account, browser) {
  if (!account) {
    const loggedIn = browser.status === '已登录';
    return {
      name: loggedIn ? '正在读取账号资料' : '尚未登录',
      role: loggedIn ? '等待资料页返回' : '请在右侧登录 LinkedIn',
      company: null,
      location: null,
      observedAt: null,
      avatarAvailable: false,
    };
  }
  return {
    name: account.fullName,
    role: account.title
      ? `资料声明职位：${account.title}`
      : account.headline ?? '职位尚未声明',
    company: account.companyName
      ? `资料声明公司：${account.companyName}`
      : null,
    location: account.location,
    observedAt: account.observedAt,
    avatarAvailable: account.avatarAvailable,
  };
}
