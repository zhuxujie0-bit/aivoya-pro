import { dispatchCampaignQueueItem, type EmailServerContext } from "./email-api"

/** Drains only durable, explicitly approved items; never creates steps or promotes campaigns. */
export function createCampaignEmailQueueWorker(getContext: () => EmailServerContext, log: (event: string) => void = console.warn) {
  let timer: ReturnType<typeof setInterval> | undefined
  let running: Promise<number> | undefined
  const tick = (): Promise<number> => {
    if (running) return running
    running = (async () => {
      const context = getContext()
      const items = await context.campaignQueue.due(context.now(), 25)
      let sent = 0
      for (const item of items) {
        try { const result = await dispatchCampaignQueueItem(context, item); if (result.ok) sent += result.sent }
        catch { log("Campaign queue item could not be processed; durable reservation retained.") }
      }
      return sent
    })().finally(() => { running = undefined })
    return running
  }
  return {
    tick,
    start() { if (timer) return; timer = setInterval(() => { void tick().catch(() => log("Campaign queue temporarily unavailable.")) }, 15_000); timer.unref?.() },
    async stop() { if (timer) clearInterval(timer); timer = undefined; await running },
  }
}
