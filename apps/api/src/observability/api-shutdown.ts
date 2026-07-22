import {
  flushErrorReporter,
  type ErrorReporter,
  type ProcessErrorBoundary,
} from '@aivoya/observability'

export interface ApiApplication {
  close(): Promise<void>
}

export async function shutdownApi(
  app: ApiApplication,
  reporter: ErrorReporter,
  terminal: ProcessErrorBoundary,
  exit: (code: number) => void,
): Promise<void> {
  try {
    await app.close()
  } catch (error) {
    await terminal.handle(error, { code: 'API_SHUTDOWN_FAILURE' })
    return
  }
  await flushErrorReporter(reporter, 2_000)
  exit(0)
}
