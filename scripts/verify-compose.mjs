export function verifyCompose(compose) {
  const errors = []
  const services = compose.services ?? {}
  for (const name of ['postgres', 'redis', 'minio', 'mailpit']) {
    const service = services[name]
    if (!service) { errors.push(`missing ${name}`); continue }
    if (!service.healthcheck) errors.push(`${name} has no healthcheck`)
    for (const port of service.ports ?? []) {
      const hostIp = typeof port === 'object' ? port.host_ip : String(port).split(':')[0]
      if (hostIp !== '127.0.0.1') errors.push(`${name} port is not loopback-only`)
    }
  }
  if (!services.redis?.command?.join(' ').includes('noeviction')) errors.push('redis noeviction is missing')
  if (!services['minio-init']) errors.push('missing minio-init')
  return errors
}
