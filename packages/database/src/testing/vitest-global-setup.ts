import { generateRandomHostPort, startPostgres16Fixture } from './postgres16-fixture.js'

export default async function setup({ provide }: { provide: (key: 'aivoyaPostgres16Fixture', value: unknown) => void }): Promise<() => Promise<void>> {
  process.env.TESTCONTAINERS_RYUK_PORT ??= String(await generateRandomHostPort())
  const fixture = await startPostgres16Fixture()
  provide('aivoyaPostgres16Fixture', { port: fixture.port, urls: fixture.urls })
  return async () => {
    await fixture.stop()
  }
}
