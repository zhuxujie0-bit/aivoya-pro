function fmtRemain(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function buildProgressCounterCopy(input: {
  liveMode: boolean
  found: number
  deduped: number
  remainSeconds: number
}): { primary: string; secondary: string } {
  if (input.liveMode) {
    return {
      primary: '正在处理真实搜索',
      secondary: '结果返回后显示数量',
    }
  }
  return {
    primary: `已发现 ${input.found} · 已去重 ${input.deduped}`,
    secondary: `预计剩余 ${fmtRemain(input.remainSeconds)}`,
  }
}
