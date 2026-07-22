export async function runWorkerStartupBoundary(
  startup: () => Promise<void>,
  reportFailure: (error: unknown) => Promise<void> | void,
): Promise<void> {
  try {
    await startup()
  } catch (error) {
    try { await reportFailure(error) } catch { /* best effort */ }
  }
}
