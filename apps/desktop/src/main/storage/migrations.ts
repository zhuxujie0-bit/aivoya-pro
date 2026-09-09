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
}, {
  version: 4,
  sql: `
    ALTER TABLE tasks ADD COLUMN queue_seq INTEGER;
    CREATE INDEX tasks_queue_order_idx ON tasks(status, queue_seq);
    WITH ordered AS (
      SELECT id, ROW_NUMBER() OVER (ORDER BY created_at, id) AS position
      FROM tasks
      WHERE status IN ('queued', 'running', 'paused', 'needs_user', 'user_controlled')
    )
    UPDATE tasks
    SET queue_seq = (SELECT position FROM ordered WHERE ordered.id = tasks.id)
    WHERE id IN (SELECT id FROM ordered);
  `,
}, {
  // 本地库此前没有任何身份维度：换个云端账号登录就能看到上一个账号采集的全部线索。
  // 归属列用 '' 而不是 NULL 表示「未认领」——STRICT 表的复合主键列隐式 NOT NULL，
  // 留 NULL 会让下面 import_marks 的 INSERT…SELECT 直接抛错、迁移回滚、应用每次启动都失败；
  // 而且 '' 让所有查询都能写成 `owner_user_id = ?`，不必在每处再分叉一个 IS NULL 分支。
  // 存量行的实际归属由运行时的 claimUnownedLocalData 在首次登录时认领，不在迁移里回填。
  version: 5,
  sql: `
    ALTER TABLE tasks      ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE candidates ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT '';

    CREATE INDEX tasks_owner_status_updated_idx ON tasks(owner_user_id, status, updated_at DESC);
    CREATE INDEX tasks_owner_queue_order_idx    ON tasks(owner_user_id, status, queue_seq);
    CREATE INDEX candidates_owner_updated_idx   ON candidates(owner_user_id, updated_at DESC);

    -- import_marks 的主键必须变成复合键：旧的单列 candidate_id 会让 B 账号的
    -- ON CONFLICT 直接覆盖掉 A 账号对同一候选的导入标记。SQLite 改不了主键，只能重建。
    -- 重建只对这张表安全——它是全库唯一没有外键的表（见 import-mark-repository.ts 的注释），
    -- DROP 时不会触发任何级联。绝不能用同样手法重建 tasks/candidates：
    -- PRAGMA foreign_keys 在事务内会被静默忽略，DROP 会无声删空四张子表且不报错。
    CREATE TABLE import_marks_v5 (
      owner_user_id TEXT NOT NULL,
      candidate_id  TEXT NOT NULL,
      lead_id       TEXT,
      disposition   TEXT NOT NULL,
      marked_at     TEXT NOT NULL,
      PRIMARY KEY(owner_user_id, candidate_id)
    ) STRICT;
    INSERT INTO import_marks_v5(owner_user_id, candidate_id, lead_id, disposition, marked_at)
      SELECT '', candidate_id, lead_id, disposition, marked_at FROM import_marks;
    DROP TABLE import_marks;
    ALTER TABLE import_marks_v5 RENAME TO import_marks;
  `,
}, {
  // 领英决策人：对已带 LinkedIn 公司主页链接的线索，进 People 页只读抓到的负责人，
  // 连同推导出的（未验证）邮箱一起存这里。跟随候选级联删除；owner_user_id 与
  // candidates 一致做账号隔离。emails_json 是推测邮箱数组，unverified，不进「有效邮箱」口径。
  version: 6,
  sql: `
    CREATE TABLE lead_decision_makers (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
      owner_user_id TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      role_label TEXT NOT NULL DEFAULT '',
      linkedin_profile_url TEXT,
      emails_json TEXT NOT NULL,
      derived_from_domain TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX lead_decision_makers_candidate_idx ON lead_decision_makers(candidate_id);
    CREATE INDEX lead_decision_makers_owner_idx ON lead_decision_makers(owner_user_id, created_at DESC);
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
