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
  const postgres = services.postgres
  if (services['hindsight-postgres']) errors.push('legacy hindsight-postgres service must be removed')
  if (postgres && postgres.image !== 'pgvector/pgvector:pg16') errors.push('postgres must use the pgvector image')
  if (postgres && !postgres.volumes?.some((volume) => {
    const target = typeof volume === 'object' ? volume.target : String(volume).split(':').at(-1)
    return target === '/docker-entrypoint-initdb.d'
  })) {
    errors.push('postgres hindsight initialization mount is missing')
  }
  const hindsight = services.hindsight
  if (hindsight) {
    const dependency = hindsight.depends_on?.postgres
    if (!dependency) errors.push('hindsight must depend on postgres')
    const databaseUrl = hindsight.environment?.HINDSIGHT_API_DATABASE_URL
    if (databaseUrl && !String(databaseUrl).includes('@postgres:5432/hindsight')) {
      errors.push('hindsight must use the shared postgres hindsight database')
    }
  }
  if (!services.redis?.command?.join(' ').includes('noeviction')) errors.push('redis noeviction is missing')
  if (!services['minio-init']) errors.push('missing minio-init')
  return errors
}
