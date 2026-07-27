export function retryDelay(attemptNumber: number, random = Math.random): number {
  const base = 1_000 * 2 ** Math.min(Math.max(attemptNumber - 1, 0), 3)
  return Math.round(base * (0.8 + random() * 0.4))
}
