export type WorkerRedisFixture = Readonly<{
  url: string
  stop(): Promise<unknown>
}>

export function startConfiguredWorkerRedisFixture(options: Readonly<{
  environment: NodeJS.ProcessEnv
  startContainer(): Promise<WorkerRedisFixture>
}>): Promise<WorkerRedisFixture> {
  const externalUrl = options.environment.AIVOYA_TEST_REDIS_URL?.trim()
  if (externalUrl) {
    return Promise.resolve({ url: externalUrl, stop: async () => undefined })
  }
  return options.startContainer()
}
