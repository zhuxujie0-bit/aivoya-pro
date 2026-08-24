import { createServer, type Server } from 'node:http'

export async function startFakeSurfaceServer(): Promise<{ origin: string; close(): Promise<void> }> {
  const server: Server = createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8')
    if (request.url === '/captcha') response.end('<title>Verification</title><p>Verify you are human</p>')
    else if (request.url === '/timeout') return
    else response.end('<title>Fabricated Results</title><a href="/company">Fabricated Stamping GmbH</a>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('FAKE_SURFACE_BIND_FAILED')
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  }
}
