const FIELD_NAMES = [
  '联系人姓名',
  '当前职位',
  '所属公司',
  'LinkedIn 主页',
  '采集来源',
  '采集时间',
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
  const provided = new Map((currentRecord?.fields ?? []).map((field) => [field.name, field]));
  return FIELD_NAMES.map((name) => provided.get(name) ?? {
    name,
    status: '等待获取',
    value: null,
    evidence: null,
  });
}

