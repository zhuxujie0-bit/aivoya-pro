import type { V2ShadowDiagnostics } from "./client"

/** Starts V2 polling without making an already-complete V1 search wait for it. */
export function pollV2ShadowDiagnosticsInBackground(input: {
  waitForDiagnostics: () => Promise<V2ShadowDiagnostics | undefined>
  shouldApply: () => boolean
  onDiagnostics: (diagnostics: V2ShadowDiagnostics) => void
}): void {
  void input.waitForDiagnostics().then((diagnostics) => {
    if (diagnostics && input.shouldApply()) input.onDiagnostics(diagnostics)
  })
}

export async function waitForV2ShadowDiagnostics(input: {
  getDiagnostics: () => Promise<V2ShadowDiagnostics | undefined>
  delay: (milliseconds: number) => Promise<unknown>
  maxAttempts?: number
}): Promise<V2ShadowDiagnostics | undefined> {
  const maxAttempts = input.maxAttempts ?? 15
  let latest: V2ShadowDiagnostics | undefined
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await input.delay(attempt === 0 ? 400 : 2_000)
    const diagnostics = await input.getDiagnostics()
    if (!diagnostics) continue
    latest = diagnostics
    if (diagnostics.phase === "completed" || diagnostics.phase === "failed") {
      return diagnostics
    }
  }
  return latest
}
