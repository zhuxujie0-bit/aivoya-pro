import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { applyDesktopMigrations } from './migrations.js'

export interface DesktopDatabase {
  readonly raw: DatabaseSync
  transaction<T>(operation: () => T): T
  close(): void
}

export function openDesktopDatabase(path: string): DesktopDatabase {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const raw = new DatabaseSync(path)
  raw.exec('PRAGMA foreign_keys=ON')
  raw.exec('PRAGMA busy_timeout=5000')
  raw.exec('PRAGMA journal_mode=WAL')
  applyDesktopMigrations(raw)

  return {
    raw,
    transaction: <T>(operation: () => T): T => {
      raw.exec('BEGIN IMMEDIATE')
      try {
        const result = operation()
        raw.exec('COMMIT')
        return result
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    },
    close: () => raw.close(),
  }
}
