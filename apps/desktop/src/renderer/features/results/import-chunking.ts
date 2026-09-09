// 生产 API 前面的 nginx 把请求体卡在 1MB（实测：400KB → 401 到达鉴权层，
// 2MB → 413 Payload Too Large）。本地 API 没有这层，所以本地导入正常、生产失败。
// 按**条数**分批不安全：富化后单条候选带的证据最多 200 条，体积差好几倍，
// 25 条可能 200KB 也可能超 1MB。改成按序列化字节数分批。
// 实测 nginx 在 900KB 仍放行，所以体积不是唯一考量：批次越小，单批失败时
// 丢掉的线索越少，也更容易定位是哪条数据让服务端 502。
const IMPORT_CHUNK_BYTES = 300_000
const IMPORT_CHUNK_MAX_ITEMS = 12

export function chunkPayloads<T>(payloads: readonly T[]): T[][] {
  const chunks: T[][] = []
  let current: T[] = []
  let currentBytes = 0
  for (const payload of payloads) {
    const bytes = JSON.stringify(payload).length
    const wouldOverflow = current.length > 0
      && (currentBytes + bytes > IMPORT_CHUNK_BYTES || current.length >= IMPORT_CHUNK_MAX_ITEMS)
    if (wouldOverflow) {
      chunks.push(current)
      current = []
      currentBytes = 0
    }
    // 单条就超上限时也得自成一批——宁可这一条失败，也不能拖垮整批。
    current.push(payload)
    currentBytes += bytes
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}
