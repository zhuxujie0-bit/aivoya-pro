import type { DatabaseSync } from 'node:sqlite'

export interface DesktopMigration {
  readonly version: number
  readonly sql: string
}

export const desktopMigrations: readonly DesktopMigration[] = [{
  version: 1,
  sql: `
    CREATE TABLE conversations (
      id TEXT PRIMARY KEY,
      task_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX messages_conversation_created_idx ON messages(conversation_id, created_at);

    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      draft_json TEXT NOT NULL,
      plan_json TEXT,
      status TEXT NOT NULL CHECK (status IN (
        'draft', 'ready', 'queued', 'running', 'paused', 'needs_user',
        'user_controlled', 'completed', 'failed', 'cancelled'
      )),
      checkpoint_json TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX tasks_status_updated_idx ON tasks(status, updated_at DESC);

    CREATE TABLE search_tasks (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL,
      surface TEXT NOT NULL,
      query TEXT NOT NULL,
      status TEXT NOT NULL,
      result_limit INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      UNIQUE(task_id, ordinal)
    ) STRICT;
    CREATE TABLE checkpoints (
      task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE images (
      local_asset_id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      upload_id TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      app_path TEXT,
      created_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE candidates (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX candidates_task_updated_idx ON candidates(task_id, updated_at DESC);
    CREATE TABLE candidate_contacts (
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      normalized_value TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY(candidate_id, kind, normalized_value)
    ) STRICT;
    CREATE TABLE candidate_sources (
      source_id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      source_url TEXT NOT NULL,
      payload_json TEXT NOT NULL
    ) STRICT;
    CREATE INDEX candidate_sources_candidate_idx ON candidate_sources(candidate_id);
    CREATE TABLE candidate_evidence (
      id INTEGER PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      field TEXT NOT NULL,
      source_url TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX candidate_evidence_candidate_idx ON candidate_evidence(candidate_id, id);
    CREATE TABLE duplicate_decisions (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      candidate_ids_json TEXT NOT NULL,
      decision TEXT NOT NULL,
      decided_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE user_edits (
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      field TEXT NOT NULL,
      value_json TEXT NOT NULL,
      edited_at TEXT NOT NULL,
      PRIMARY KEY(candidate_id, field)
    ) STRICT;
    CREATE TABLE import_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      client_batch_id TEXT NOT NULL UNIQUE,
      server_batch_id TEXT,
      status TEXT NOT NULL,
      preview_json TEXT,
      result_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
  `,
}, {
  version: 2,
  sql: `
    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;
  `,
}, {
  version: 3,
  sql: `
    CREATE TABLE import_marks (
      candidate_id TEXT PRIMARY KEY,
      lead_id TEXT,
      disposition TEXT NOT NULL,
      marked_at TEXT NOT NULL
    ) STRICT;
  `,
}] as const

export function applyDesktopMigrations(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    ) STRICT;
  `)
  const appliedRows = database.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>
  const applied = new Set(appliedRows.map(({ version }) => version))
  for (const migration of desktopMigrations) {
    if (applied.has(migration.version)) continue
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(migration.sql)
      database.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)')
        .run(migration.version, new Date().toISOString())
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }
}
