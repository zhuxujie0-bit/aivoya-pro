export const POLL_INTERVAL_MS = 1000;

export function createStatePoller({
  fetchState,
  onState,
  onError,
  schedule = globalThis.setTimeout,
  cancel = globalThis.clearTimeout,
  intervalMs = POLL_INTERVAL_MS,
}) {
  let active = false;
  let timer = null;

  async function pollOnce() {
    if (!active) return;
    try {
      onState(await fetchState());
    } catch (error) {
      onError(error);
    } finally {
      if (active) {
        timer = schedule(pollOnce, intervalMs);
      }
    }
  }

  return {
    async start() {
      if (active) return;
      active = true;
      await pollOnce();
    },
    stop() {
      active = false;
      if (timer !== null) {
        cancel(timer);
        timer = null;
      }
    },
  };
}
