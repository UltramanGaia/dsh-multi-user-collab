/**
 * SQLite persistence for the multi-user collaboration state.
 *
 * One Host process owns the database file. The in-memory state stays the
 * working copy; every save runs in one IMMEDIATE transaction and syncs the
 * changed rows, so a crash can never leave a half-written document behind.
 * The database is created with WAL and a 0600 file mode.
 *
 * @module @local/dsh-multiuser-collab/store
 */

import { chmodSync, existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/** DDL for every table this bundle owns. */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  avatar TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  creator_id TEXT,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS participants (
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (session_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  session_id TEXT NOT NULL,
  rpc_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (session_id, rpc_id)
);
CREATE INDEX IF NOT EXISTS participants_user ON participants (user_id);
CREATE INDEX IF NOT EXISTS messages_user ON messages (user_id);
`

/**
 * Open one SQLite store, creating the schema and tightening file permissions.
 * @param file - absolute database path.
 * @returns store facade.
 */
export function openStore(file) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA busy_timeout = 3000')
  db.exec(SCHEMA)
  const columns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name)
  if (columns.includes('name')) {
    // v1 kept a separate display name; v2 uses the unique username for display.
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`CREATE TABLE users_v2 (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        avatar TEXT NOT NULL,
        color TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`)
      db.exec(`INSERT OR IGNORE INTO users_v2 (id, username, password_hash, avatar, color, created_at)
        SELECT id, COALESCE(NULLIF(username, ''), name), password_hash, avatar, color, created_at
        FROM users WHERE username IS NOT NULL AND password_hash IS NOT NULL`)
      db.exec('DROP TABLE users')
      db.exec('ALTER TABLE users_v2 RENAME TO users')
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      if (existsSync(`${file}${suffix}`)) chmodSync(`${file}${suffix}`, 0o600)
    } catch {}
  }

  const statements = {
    insertMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    readMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    countUsers: db.prepare('SELECT count(*) AS total FROM users'),
    listUsers: db.prepare('SELECT * FROM users'),
    upsertUser: db.prepare(`INSERT INTO users (id, username, password_hash, avatar, color, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET username = excluded.username,
        password_hash = excluded.password_hash, avatar = excluded.avatar,
        color = excluded.color, created_at = excluded.created_at`),
    deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
    listUserIds: db.prepare('SELECT id FROM users'),
    listTokens: db.prepare('SELECT token, user_id FROM tokens'),
    upsertToken: db.prepare('INSERT INTO tokens (token, user_id) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id'),
    deleteToken: db.prepare('DELETE FROM tokens WHERE token = ?'),
    listTokensKeys: db.prepare('SELECT token FROM tokens'),
    listSessions: db.prepare('SELECT session_id, creator_id, updated_at FROM sessions'),
    upsertSession: db.prepare(`INSERT INTO sessions (session_id, creator_id, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET creator_id = excluded.creator_id, updated_at = excluded.updated_at`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE session_id = ?'),
    listSessionIds: db.prepare('SELECT session_id FROM sessions'),
    listParticipants: db.prepare('SELECT session_id, user_id FROM participants'),
    upsertParticipant: db.prepare('INSERT INTO participants (session_id, user_id) VALUES (?, ?) ON CONFLICT(session_id, user_id) DO NOTHING'),
    deleteParticipant: db.prepare('DELETE FROM participants WHERE session_id = ? AND user_id = ?'),
    listParticipantKeys: db.prepare('SELECT session_id, user_id FROM participants'),
    listMessages: db.prepare('SELECT session_id, rpc_id, user_id FROM messages'),
    upsertMessage: db.prepare('INSERT INTO messages (session_id, rpc_id, user_id) VALUES (?, ?, ?) ON CONFLICT(session_id, rpc_id) DO UPDATE SET user_id = excluded.user_id'),
    deleteMessage: db.prepare('DELETE FROM messages WHERE session_id = ? AND rpc_id = ?'),
    listMessageKeys: db.prepare('SELECT session_id, rpc_id FROM messages'),
  }

  /**
   * Read every persisted row into the in-memory state shape.
   * @returns state tables.
   */
  const load = () => {
    const users = {}
    for (const row of statements.listUsers.all()) {
      users[row.id] = {
        id: row.id,
        username: row.username,
        passwordHash: row.password_hash,
        avatar: row.avatar,
        color: row.color,
        createdAt: row.created_at,
      }
    }
    const tokens = {}
    for (const row of statements.listTokens.all()) {
      if (users[row.user_id] !== undefined) tokens[row.token] = row.user_id
    }
    const sessions = {}
    for (const row of statements.listSessions.all()) {
      sessions[row.session_id] = {
        creatorId: row.creator_id === null || users[row.creator_id] === undefined ? null : row.creator_id,
        participantIds: [],
        updatedAt: row.updated_at,
      }
    }
    for (const row of statements.listParticipants.all()) {
      const session = sessions[row.session_id]
      if (session === undefined || users[row.user_id] === undefined) continue
      if (!session.participantIds.includes(row.user_id)) session.participantIds.push(row.user_id)
    }
    const messages = {}
    for (const row of statements.listMessages.all()) {
      if (sessions[row.session_id] === undefined || users[row.user_id] === undefined) continue
      const table = messages[row.session_id] ?? (messages[row.session_id] = {})
      table[row.rpc_id] = row.user_id
    }
    return { users, tokens, sessions, messages }
  }

  /**
   * Sync the working state into the database inside one transaction.
   * @param state - in-memory state tables.
   */
  const save = (state) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const userIds = new Set(statements.listUserIds.all().map(row => row.id))
      for (const user of Object.values(state.users)) {
        statements.upsertUser.run(
          user.id, user.username, user.passwordHash,
          user.avatar, user.color, user.createdAt,
        )
        userIds.delete(user.id)
      }
      for (const id of userIds) statements.deleteUser.run(id)

      const tokenKeys = new Set(statements.listTokensKeys.all().map(row => row.token))
      for (const [token, userId] of Object.entries(state.tokens)) {
        statements.upsertToken.run(token, userId)
        tokenKeys.delete(token)
      }
      for (const token of tokenKeys) statements.deleteToken.run(token)

      const sessionIds = new Set(statements.listSessionIds.all().map(row => row.session_id))
      for (const [id, record] of Object.entries(state.sessions)) {
        statements.upsertSession.run(id, record.creatorId ?? null, record.updatedAt)
        sessionIds.delete(id)
      }
      for (const id of sessionIds) statements.deleteSession.run(id)

      const participantKeys = new Set(
        statements.listParticipantKeys.all().map(row => `${row.session_id}\u0000${row.user_id}`),
      )
      for (const [id, record] of Object.entries(state.sessions)) {
        for (const userId of record.participantIds) {
          const key = `${id}\u0000${userId}`
          participantKeys.delete(key)
          statements.upsertParticipant.run(id, userId)
        }
      }
      for (const key of participantKeys) {
        const [sessionId, userId] = key.split('\u0000')
        statements.deleteParticipant.run(sessionId, userId)
      }

      const messageKeys = new Set(
        statements.listMessageKeys.all().map(row => `${row.session_id}\u0000${row.rpc_id}`),
      )
      for (const [sessionId, table] of Object.entries(state.messages)) {
        for (const [rpcId, userId] of Object.entries(table)) {
          const key = `${sessionId}\u0000${rpcId}`
          messageKeys.delete(key)
          statements.upsertMessage.run(sessionId, rpcId, userId)
        }
      }
      for (const key of messageKeys) {
        const [sessionId, rpcId] = key.split('\u0000')
        statements.deleteMessage.run(sessionId, rpcId)
      }

      statements.insertMeta.run('initialized', '1')
      db.exec('COMMIT')
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (existsSync(`${file}${suffix}`)) chmodSync(`${file}${suffix}`, 0o600)
        } catch {}
      }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  /**
   * Remove every account, token, and attribution row.
   *
   * Used once when an older database still holds credential-less browser
   * identities: this build has no legacy compatibility and starts clean.
   */
  const wipe = () => {
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const table of ['messages', 'participants', 'sessions', 'tokens', 'users']) {
        db.exec(`DELETE FROM ${table}`)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const close = () => {
    try {
      db.close()
    } catch {}
  }

  return { load, save, wipe, close }
}
