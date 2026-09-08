export async function runReviewActionsWithConcurrency<T>(
  values: readonly T[],
  limit: number,
  task: (value: T) => Promise<boolean>,
): Promise<boolean[]> {
  const results = Array<boolean>(values.length).fill(false)
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor
      cursor += 1
      try { results[index] = await task(values[index]!) } catch { results[index] = false }
    }
  }))
  return results
}
