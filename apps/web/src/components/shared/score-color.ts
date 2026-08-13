/** 评分着色（design.md §7.3：≥80 pine-600 / 60-79 amber-500 / <60 sand-400） */
export function scoreColor(v: number): string {
  if (v >= 80) return '#265947'
  if (v >= 60) return '#D98E2B'
  return '#B5AC99'
}
