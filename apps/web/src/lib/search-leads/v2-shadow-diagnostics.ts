import type { V2ShadowDiagnostics } from "./client"

// The local V2 worker can run for 120 seconds. Keep the browser poll alive
// beyond that deadline so a completed diagnostic is not silently missed.
export const V2_SHADOW_DEFAULT_MAX_ATTEMPTS = 75

/** A completed V2 response is the background expansion of the initial V1 page. */
export function shouldSurfaceExpandedV2Results(diagnostics: V2ShadowDiagnostics): boolean {
  return diagnostics.phase !== "failed" && (diagnostics.results?.length ?? 0) > 0
}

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
  onDiagnostics?: (diagnostics: V2ShadowDiagnostics) => void
}): Promise<V2ShadowDiagnostics | undefined> {
  const maxAttempts = input.maxAttempts ?? V2_SHADOW_DEFAULT_MAX_ATTEMPTS
  let latest: V2ShadowDiagnostics | undefined
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await input.delay(attempt === 0 ? 400 : 2_000)
    const diagnostics = await input.getDiagnostics()
    if (!diagnostics) continue
    latest = diagnostics
    input.onDiagnostics?.(diagnostics)
    if (diagnostics.phase === "completed" || diagnostics.phase === "failed") {
      return diagnostics
    }
  }
  return latest
}
