import { DatabaseSync } from 'node:sqlite'

const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    provider TEXT NOT NULL,
    color TEXT NOT NULL,
    config TEXT NOT NULL DEFAULT '{}',
    secret BLOB,
    last_sync_at INTEGER,
    sync_error TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE folder_state (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    folder_role TEXT NOT NULL,
    path TEXT NOT NULL,
    uid_validity TEXT NOT NULL,
    last_uid INTEGER NOT NULL,
    PRIMARY KEY (account_id, folder_role)
  );

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    folder_role TEXT NOT NULL,
    uid INTEGER,
    message_id TEXT NOT NULL,
    thread_key TEXT NOT NULL,
    from_name TEXT NOT NULL,
    from_address TEXT NOT NULL,
    to_json TEXT NOT NULL,
    cc_json TEXT NOT NULL,
    subject TEXT NOT NULL,
    snippet TEXT NOT NULL,
    date INTEGER NOT NULL,
    seen INTEGER NOT NULL,
    starred INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    snoozed_until INTEGER,
    body_text TEXT NOT NULL,
    body_html TEXT,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    headers_json TEXT NOT NULL DEFAULT '{}',
    category TEXT NOT NULL,
    entity_kind TEXT,
    entity_ref TEXT,
    entity_url TEXT,
    entity_state TEXT,
    UNIQUE (account_id, folder_role, message_id)
  );
  CREATE INDEX messages_thread ON messages (thread_key, date);
  CREATE INDEX messages_date ON messages (date);
  CREATE INDEX messages_uid ON messages (account_id, folder_role, uid);

  CREATE VIRTUAL TABLE messages_fts USING fts5 (
    id UNINDEXED, subject, sender, body, tokenize = 'unicode61 remove_diacritics 2'
  );

  CREATE TABLE drafts (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    thread_key TEXT,
    in_reply_to_message_id TEXT,
    to_field TEXT NOT NULL DEFAULT '',
    cc_field TEXT NOT NULL DEFAULT '',
    bcc_field TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    send_at INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE draft_versions (
    id TEXT PRIMARY KEY,
    draft_id TEXT NOT NULL REFERENCES drafts(id) ON DELETE CASCADE,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX draft_versions_draft ON draft_versions (draft_id, created_at);

  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    match TEXT NOT NULL,
    conditions TEXT NOT NULL,
    actions TEXT NOT NULL,
    source TEXT NOT NULL,
    run_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'person';
  ALTER TABLE messages ADD COLUMN filter_locked INTEGER NOT NULL DEFAULT 0;
  UPDATE messages SET kind = CASE category
    WHEN 'pull_requests' THEN 'pull_request' WHEN 'ci' THEN 'ci' WHEN 'issues' THEN 'issue'
    WHEN 'deploys' THEN 'deploy' WHEN 'security' THEN 'security' WHEN 'newsletters' THEN 'newsletter'
    WHEN 'other' THEN 'automated' ELSE 'person' END;
  ALTER TABLE messages RENAME COLUMN category TO filter_id;

  CREATE TABLE filters (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    match TEXT NOT NULL,
    conditions TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL,
    profile_id TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE ai_credentials (
    provider TEXT PRIMARY KEY,
    secret BLOB NOT NULL,
    key_hint TEXT NOT NULL DEFAULT '',
    base_url TEXT NOT NULL DEFAULT '',
    custom_model TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );
  `
]

/** Returns whether this SQLite build includes the FTS5 full-text search module. */
export function hasFts5(db: DatabaseSync): boolean {
  const rows = db.prepare('PRAGMA compile_options').all() as Record<string, string>[]
  return rows.some((row) => Object.values(row)[0] === 'ENABLE_FTS5')
}

/** Opens the database at `path` (or `:memory:`) and applies any pending migrations. */
export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;')
  const fts5 = hasFts5(db)
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let version = row.user_version; version < MIGRATIONS.length; version++) {
    db.exec('BEGIN')
    try {
      let sql = MIGRATIONS[version]!
      if (!fts5) {
        sql = sql.replace(/CREATE VIRTUAL TABLE messages_fts[\s\S]*?;\s*/m, '')
      }
      db.exec(sql)
      db.exec(`PRAGMA user_version = ${version + 1}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return db
}
