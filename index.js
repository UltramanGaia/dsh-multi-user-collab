/**
 * Host half of the multi-user collaboration bundle.
 *
 * The bundle gives one shared DSH instance a lightweight team identity layer:
 * each browser joins with a nickname and an avatar, the Host remembers which
 * user created a Session, who took part in it, and which `rpcId` of a durable
 * user message belongs to which user. Nothing here changes authentication:
 * every browser is still the ordinary owner Peer, and the plugin's own token
 * only prevents one member from casually posting as another.
 *
 * @module @local/dsh-multiuser-collab
 */

import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

import { openStore } from './store.js'

/** Account layer: unique usernames, scrypt password hashes, and per-device login tokens. */

/** Host services the bundle cannot work without. */
export const inject = ['webServer']

/** Exact HTTP endpoint the browser half calls. */
const ROUTE_PATH = '/multiuser-collab/rpc'

/** Largest accepted request body (bytes). */
const MAX_BODY_BYTES = 256 * 1024

/** Avatar colours offered by the browser half; the Host only accepts these. */
const PALETTE = [
  '#e2603f', '#d99a2b', '#5f9b4a', '#2f9c8a', '#3b7fc4', '#7a63c7', '#bd5c9a', '#6d7480',
]

/** Maximum length of a display name. */
const MAX_NAME = 32

/** Login username length bounds and accepted shape (any language, no whitespace). */
const MAX_USERNAME = 32
const USERNAME_PATTERN = /^[^\s\u0000-\u001f\u007f]{2,32}$/u

/** Password length bounds. */
const MIN_PASSWORD = 8
const MAX_PASSWORD = 128

/** scrypt parameters used for stored password hashes. */
const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64

/** Login throttling: window, failure budget, and lock duration per username. */
const LOGIN_WINDOW_MS = 5 * 60 * 1000
const LOGIN_MAX_FAILURES = 5
const LOGIN_LOCK_MS = 60 * 1000

/** Maximum number of authenticated messages kept per Session. */
const MAX_AUTHORS_PER_SESSION = 600

/** Maximum number of Session records included in one state snapshot. */
const MAX_SESSION_RECORDS = 400

/** Maximum number of live claims kept in memory. */
const MAX_CLAIMS = 200

/**
 * A claim older than this is discarded. Long enough to cover a message that
 * waited in a busy Session's queue before it became durable.
 */
const CLAIM_TTL_MS = 12 * 60 * 1000

/** A unique claim may be matched by time alone inside this window. */
const CLAIM_SOFT_WINDOW_MS = 45 * 1000

/** A user counts as online while a state poll landed inside this window. */
const ONLINE_WINDOW_MS = 75 * 1000

/** Wait this long after the last change before writing the state file. */
const SAVE_DEBOUNCE_MS = 400

/**
 * Resolve the default state file below the Harness home.
 * @returns absolute path of the JSON state file.
 */
function defaultStateFile() {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'multiuser-collab', 'state.json')
}

/**
 * Resolve the default SQLite database below the Harness home.
 * @returns absolute path of the database file.
 */
function defaultDatabaseFile() {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'multiuser-collab', 'state.sqlite')
}

/**
 * Build an empty persisted state document.
 * @returns fresh state.
 */
function emptyState() {
  return { version: 2, users: {}, usernames: {}, tokens: {}, sessions: {}, messages: {} }
}

/**
 * Narrow one parsed state document to the shape this plugin understands.
 *
 * Existing installations predate accounts: their users have no credentials
 * and keep working through their device tokens until they set a username and
 * password from the identity dialog.
 * @param raw - parsed JSON value.
 * @returns safe state.
 */
function sanitizeState(raw) {
  const state = emptyState()
  if (typeof raw !== 'object' || raw === null) return state
  const users = raw.users
  if (typeof users === 'object' && users !== null) {
    for (const [id, value] of Object.entries(users)) {
      if (typeof value !== 'object' || value === null) continue
      if (typeof value.name !== 'string') continue
      const username = typeof value.username === 'string' ? value.username.slice(0, MAX_USERNAME) : undefined
      const passwordHash = typeof value.passwordHash === 'string' ? value.passwordHash : undefined
      state.users[id] = {
        id,
        name: value.name.slice(0, MAX_NAME),
        avatar: typeof value.avatar === 'string' ? value.avatar : '🦊',
        color: PALETTE.includes(value.color) ? value.color : PALETTE[0],
        createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
        ...(username === undefined ? {} : { username }),
        ...(passwordHash === undefined ? {} : { passwordHash }),
      }
    }
  }
  for (const user of Object.values(state.users)) {
    if (typeof user.username !== 'string' || typeof user.passwordHash !== 'string') continue
    const key = user.username.toLowerCase()
    if (state.usernames[key] === undefined) state.usernames[key] = user.id
  }
  const tokens = raw.tokens
  if (typeof tokens === 'object' && tokens !== null) {
    for (const [token, userId] of Object.entries(tokens)) {
      if (typeof userId === 'string' && state.users[userId] !== undefined) state.tokens[token] = userId
    }
  }
  const sessions = raw.sessions
  if (typeof sessions === 'object' && sessions !== null) {
    for (const [sessionId, value] of Object.entries(sessions)) {
      if (typeof value !== 'object' || value === null) continue
      const participantIds = Array.isArray(value.participantIds)
        ? value.participantIds.filter(id => typeof id === 'string' && state.users[id] !== undefined)
        : []
      state.sessions[sessionId] = {
        creatorId: typeof value.creatorId === 'string' && state.users[value.creatorId] !== undefined
          ? value.creatorId
          : null,
        participantIds: [...new Set(participantIds)],
        updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : Date.now(),
      }
    }
  }
  const messages = raw.messages
  if (typeof messages === 'object' && messages !== null) {
    for (const [sessionId, table] of Object.entries(messages)) {
      if (typeof table !== 'object' || table === null || state.sessions[sessionId] === undefined) continue
      const map = {}
      for (const [rpcId, userId] of Object.entries(table)) {
        if (typeof userId === 'string' && state.users[userId] !== undefined) map[rpcId] = userId
      }
      state.messages[sessionId] = map
    }
  }
  return state
}

/**
 * Project one stored user onto the wire without its password hash.
 * @param user - stored user record.
 * @returns public user shape.
 */
function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: typeof user.username === 'string' ? user.username : null,
    avatar: user.avatar,
    color: user.color,
    createdAt: user.createdAt,
    hasPassword: typeof user.passwordHash === 'string',
  }
}

/**
 * Hash one password with scrypt and a fresh random salt.
 * @param password - plain password.
 * @returns storable `scrypt$N$r$p$salt$hash` string.
 */
function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

/**
 * Verify one password against a stored hash.
 * @param password - supplied password.
 * @param stored - stored hash string, or undefined for a credential-less identity.
 * @returns whether the password matches.
 */
function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p)) return false
  // A tampered state file must not turn verification into a memory bomb.
  if (n < 2 || n > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return false
  let salt
  let expected
  try {
    salt = Buffer.from(parts[4], 'base64url')
    expected = Buffer.from(parts[5], 'base64url')
  } catch {
    return false
  }
  if (salt.length === 0 || expected.length === 0) return false
  let actual
  try {
    actual = scryptSync(password, salt, expected.length, { N: n, r, p })
  } catch {
    return false
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/**
 * Clean one submitted login username.
 * @param value - raw value.
 * @returns normalized username or undefined when invalid.
 */
function cleanUsername(value) {
  if (typeof value !== 'string') return undefined
  const text = value.normalize('NFKC').trim()
  if (!USERNAME_PATTERN.test(text)) return undefined
  return text.slice(0, MAX_USERNAME)
}

/**
 * Validate one submitted password.
 * @param value - raw value.
 * @returns the password or undefined when too short or too long.
 */
function cleanPassword(value) {
  if (typeof value !== 'string') return undefined
  if (value.length < MIN_PASSWORD || value.length > MAX_PASSWORD) return undefined
  return value
}

/**
 * Clean one submitted display name.
 * @param value - raw value.
 * @returns trimmed, printable name or undefined.
 */
function cleanName(value) {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().replace(/\s+/g, ' ')
  if (text === '') return undefined
  return text.slice(0, MAX_NAME)
}

/**
 * Clean one submitted avatar glyph.
 * @param value - raw value.
 * @returns the glyph or undefined.
 */
function cleanAvatar(value) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '' || text.length > 16) return undefined
  return text
}

/**
 * Read a JSON request body with a byte cap.
 * @param req - incoming message.
 * @returns parsed JSON value.
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body-too-large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

/**
 * Write one JSON response.
 * @param res - server response.
 * @param status - HTTP status code.
 * @param value - JSON value.
 */
function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

/**
 * Join the text blocks of one user message.
 * @param content - message content blocks.
 * @returns trimmed text.
 */
function messageText(content) {
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (typeof block === 'object' && block !== null && block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Start the collaboration Host service for one plugin fiber.
 * @param ctx - Host Cordis context.
 * @param config - Loader row config.
 */
export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const databaseFile = typeof config.databaseFile === 'string' && config.databaseFile !== ''
    ? config.databaseFile
    : defaultDatabaseFile()
  const legacyStateFile = typeof config.stateFile === 'string' && config.stateFile !== ''
    ? config.stateFile
    : defaultStateFile()

  let store
  try {
    mkdirSync(dirname(databaseFile), { recursive: true })
    store = openStore(databaseFile)
  } catch (error) {
    logger.warn?.(`[multiuser-collab] SQLite unavailable, falling back to JSON: ${String(error)}`)
  }

  let state = emptyState()
  if (store !== undefined) {
    state = sanitizeState(store.load())
    if (store.isFresh()) {
      try {
        const legacy = sanitizeState(JSON.parse(readFileSync(legacyStateFile, 'utf8')))
        if (Object.keys(legacy.users).length > 0) {
          state = legacy
          store.save(state)
          try {
            renameSync(legacyStateFile, `${legacyStateFile}.migrated-${Date.now()}`)
          } catch {}
          logger.info?.(
            `[multiuser-collab] imported ${Object.keys(legacy.users).length} identities from JSON into SQLite`,
          )
        }
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          logger.warn?.(`[multiuser-collab] legacy JSON import failed: ${String(error)}`)
        }
      }
    }
  } else {
    try {
      state = sanitizeState(JSON.parse(readFileSync(legacyStateFile, 'utf8')))
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        logger.warn?.(`[multiuser-collab] state file unreadable, starting fresh: ${String(error)}`)
        try {
          renameSync(legacyStateFile, `${legacyStateFile}.invalid-${Date.now()}`)
        } catch {}
      }
    }
  }

  /** @type {Array<{ sessionId: string, userId: string, text: string, at: number }>} */
  let claims = []
  /** @type {Map<string, number>} userId -> last seen at */
  const presence = new Map()
  /** @type {Map<string, { sessionId: string, at: number }>} userId -> current typing session */
  const typing = new Map()
  let saveTimer
  let dirty = false

  const saveNow = () => {
    dirty = false
    if (store !== undefined) {
      try {
        store.save(state)
      } catch (error) {
        logger.warn?.(`[multiuser-collab] SQLite write failed: ${String(error)}`)
        dirty = true
      }
      return
    }
    try {
      mkdirSync(dirname(legacyStateFile), { recursive: true })
      const body = JSON.stringify(state)
      const temporary = `${legacyStateFile}.${process.pid}.tmp`
      writeFileSync(temporary, body, { encoding: 'utf8', mode: 0o600 })
      renameSync(temporary, legacyStateFile)
      chmodSync(legacyStateFile, 0o600)
    } catch (error) {
      logger.warn?.(`[multiuser-collab] state write failed: ${String(error)}`)
      dirty = true
    }
  }

  const saveSoon = () => {
    dirty = true
    if (saveTimer !== undefined) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = undefined
      if (dirty) saveNow()
    }, SAVE_DEBOUNCE_MS)
    saveTimer.unref?.()
  }

  const touch = (userId) => {
    presence.set(userId, Date.now())
  }

  const isOnline = (userId) => {
    const seen = presence.get(userId)
    return seen !== undefined && Date.now() - seen <= ONLINE_WINDOW_MS
  }

  const userOf = (token) => {
    if (typeof token !== 'string' || token === '') return undefined
    const userId = state.tokens[token]
    if (userId === undefined) return undefined
    const user = state.users[userId]
    if (user === undefined) return undefined
    return { user, userId }
  }

  /** @type {Map<string, { count: number, at: number }>} username -> recent failures */
  const loginFailures = new Map()

  const issueToken = (userId) => {
    const token = randomUUID()
    state.tokens[token] = userId
    return token
  }

  const ensureSession = (sessionId) => {
    let record = state.sessions[sessionId]
    if (record === undefined) {
      record = { creatorId: null, participantIds: [], updatedAt: Date.now() }
      state.sessions[sessionId] = record
      dirty = true
    }
    return record
  }

  const addParticipant = (sessionId, userId) => {
    const record = ensureSession(sessionId)
    if (!record.participantIds.includes(userId)) {
      record.participantIds.push(userId)
    }
    record.updatedAt = Date.now()
    saveSoon()
  }

  const recordAuthor = (sessionId, rpcId, userId) => {
    let table = state.messages[sessionId]
    if (table === undefined) {
      table = {}
      state.messages[sessionId] = table
    }
    table[rpcId] = userId
    const keys = Object.keys(table)
    if (keys.length > MAX_AUTHORS_PER_SESSION) {
      for (const key of keys.slice(0, keys.length - MAX_AUTHORS_PER_SESSION)) delete table[key]
    }
    addParticipant(sessionId, userId)
    saveSoon()
  }

  /** @type {Array<{ sessionId: string, rpcId: string, text: string, at: number, attributed: boolean }>} */
  let recentMessages = []

  /**
   * Find the claim that belongs to one message text.
   * @param sessionId - Session the message landed in.
   * @param text - trimmed message text.
   * @returns the matching claim, if any.
   */
  const findClaim = (sessionId, text) => {
    const now = Date.now()
    claims = claims.filter(claim => now - claim.at <= CLAIM_TTL_MS)
    const candidates = claims.filter(claim => claim.sessionId === sessionId)
    if (candidates.length === 0) return undefined
    const exact = candidates
      .filter(claim => claim.text === text)
      .sort((left, right) => right.at - left.at)[0]
    if (exact !== undefined) return exact
    const recent = candidates.filter(claim => now - claim.at <= CLAIM_SOFT_WINDOW_MS)
    return recent.length === 1 ? recent[0] : undefined
  }

  /**
   * Attribute one remembered message when a matching claim exists.
   * @param entry - remembered message.
   * @returns whether the message is now attributed.
   */
  const attributeMessage = (entry) => {
    if (entry.attributed) return true
    const hit = findClaim(entry.sessionId, entry.text)
    if (hit === undefined) return false
    claims = claims.filter(claim => claim !== hit)
    entry.attributed = true
    typing.delete(hit.userId)
    recordAuthor(entry.sessionId, entry.rpcId, hit.userId)
    claimCreator(entry.sessionId, entry.rpcId, hit.userId)
    return true
  }

  /**
   * Record the author of a Session's first user message as its creator.
   *
   * A New Session draft is workspace-level: every browser that loads the app
   * lands on it, so "who opened the draft" says nothing about who created the
   * Session. The first user message is the reliable creation signal; when the
   * Session log is unreadable or not live the creator stays unknown.
   * @param sessionId - Session the message landed in.
   * @param rpcId - durable client request identity of the attributed message.
   * @param userId - member the message was attributed to.
   */
  const claimCreator = (sessionId, rpcId, userId) => {
    const record = ensureSession(sessionId)
    if (record.creatorId !== null) return
    const live = ctx.get('sessions')?.get(sessionId)
    if (live === undefined) return
    let firstRpcId
    try {
      const events = live.snapshotEvents()
      for (const event of events) {
        if (event?.type !== 'user/message') continue
        const source = event.data?.source
        // Only the literal first user message names the creator; a message
        // logged before this plugin existed leaves the creator unknown.
        firstRpcId = typeof source?.rpcId === 'string' ? source.rpcId : undefined
        break
      }
    } catch {
      return
    }
    if (firstRpcId === undefined || firstRpcId !== rpcId) return
    record.creatorId = userId
    record.updatedAt = Date.now()
    saveSoon()
  }

  /**
   * Remember one committed user message and try to attribute it immediately.
   * @param sessionId - Session identity.
   * @param rpcId - durable client request identity.
   * @param text - trimmed message text.
   */
  const rememberMessage = (sessionId, rpcId, text) => {
    const now = Date.now()
    recentMessages = recentMessages.filter(entry => !entry.attributed && now - entry.at <= 12 * 60 * 1000)
    recentMessages = recentMessages.filter(entry => !(entry.sessionId === sessionId && entry.rpcId === rpcId))
    const entry = { sessionId, rpcId, text, at: now, attributed: false }
    recentMessages.push(entry)
    if (recentMessages.length > 200) recentMessages = recentMessages.slice(recentMessages.length - 200)
    attributeMessage(entry)
  }

  const onSessionEvent = (session, event) => {
    if (event?.type !== 'user/message') return
    const data = event.data
    if (typeof data !== 'object' || data === null) return
    const source = data.source
    if (typeof source !== 'object' || source === null) return
    if (source.kind !== 'user' && source.kind !== 'retry') return
    // Another driver already recorded a caller identity (LiveShare viewers).
    if (source.principal !== undefined) return
    const rpcId = source.rpcId
    if (typeof rpcId !== 'string' || rpcId === '') return
    rememberMessage(session.id, rpcId, messageText(data.content))
  }

  /**
   * Drop blank Session records and long-idle presence entries so a shared
   * instance that opens many empty New Sessions does not grow without bound.
   */
  const pruneStale = () => {
    const now = Date.now()
    let changed = false
    for (const [id, record] of Object.entries(state.sessions)) {
      const hasAuthors = Object.keys(state.messages[id] ?? {}).length > 0
      if (record.creatorId === null && record.participantIds.length === 0 && !hasAuthors
        && now - record.updatedAt > 60 * 60 * 1000) {
        delete state.sessions[id]
        delete state.messages[id]
        changed = true
      }
    }
    for (const [id, seen] of presence) {
      if (now - seen > 10 * 60 * 1000) presence.delete(id)
    }
    if (changed) saveSoon()
  }

  const stateSnapshot = (userId, sessionId) => {
    const now = Date.now()
    pruneStale()
    for (const [id, mark] of typing) {
      if (now - mark.at > 8 * 1000) typing.delete(id)
    }
    const typingUserIds = sessionId === undefined
      ? []
      : [...typing.entries()]
          .filter(([, mark]) => mark.sessionId === sessionId)
          .map(([id]) => id)
    const users = Object.values(state.users).map(user => ({
      ...publicUser(user),
      online: now - (presence.get(user.id) ?? 0) <= ONLINE_WINDOW_MS,
    }))
    const records = Object.entries(state.sessions)
      .sort((left, right) => right[1].updatedAt - left[1].updatedAt)
      .slice(0, MAX_SESSION_RECORDS)
    const sessions = {}
    for (const [id, record] of records) {
      sessions[id] = {
        creatorId: record.creatorId,
        participantIds: [...record.participantIds],
        updatedAt: record.updatedAt,
      }
    }
    const authors = sessionId === undefined ? {} : { ...(state.messages[sessionId] ?? {}) }
    return {
      me: state.users[userId] === undefined ? null : publicUser(state.users[userId]),
      now,
      users,
      sessions,
      authors,
      typing: typingUserIds,
      onlineCount: users.filter(user => user.online).length,
    }
  }

  const handle = async (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method-not-allowed' })
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      const tooLarge = error?.message === 'body-too-large'
      sendJson(res, tooLarge ? 413 : 400, { error: tooLarge ? 'body-too-large' : 'bad-json' })
      return
    }
    if (typeof body !== 'object' || body === null || typeof body.op !== 'string') {
      sendJson(res, 400, { error: 'bad-request' })
      return
    }
    const op = body.op
    const payload = typeof body.payload === 'object' && body.payload !== null ? body.payload : {}

    if (op === 'register') {
      const username = cleanUsername(payload.username)
      const password = cleanPassword(payload.password)
      const name = cleanName(payload.name) ?? username
      const avatar = cleanAvatar(payload.avatar) ?? '🦊'
      const color = PALETTE.includes(payload.color)
        ? payload.color
        : PALETTE[Object.keys(state.users).length % PALETTE.length]
      if (username === undefined) {
        sendJson(res, 400, { error: 'invalid-username' })
        return
      }
      if (password === undefined) {
        sendJson(res, 400, { error: 'weak-password' })
        return
      }
      if (name === undefined) {
        sendJson(res, 400, { error: 'invalid-name' })
        return
      }
      const key = username.toLowerCase()
      if (state.usernames[key] !== undefined) {
        sendJson(res, 409, { error: 'username-taken' })
        return
      }
      const id = `u_${randomUUID().slice(0, 8)}`
      const user = {
        id,
        name,
        username,
        passwordHash: hashPassword(password),
        avatar,
        color,
        createdAt: Date.now(),
      }
      state.users[id] = user
      state.usernames[key] = id
      const token = issueToken(id)
      touch(id)
      saveSoon()
      sendJson(res, 200, { token, user: publicUser(user) })
      return
    }

    if (op === 'login') {
      const username = cleanUsername(payload.username)
      const password = typeof payload.password === 'string' ? payload.password : ''
      if (username === undefined || password === '') {
        sendJson(res, 401, { error: 'bad-credentials' })
        return
      }
      const key = username.toLowerCase()
      const now = Date.now()
      const failure = loginFailures.get(key)
      if (failure !== undefined && failure.count >= LOGIN_MAX_FAILURES && now - failure.at < LOGIN_LOCK_MS) {
        sendJson(res, 429, { error: 'too-many-attempts' })
        return
      }
      const userId = state.usernames[key]
      const user = userId === undefined ? undefined : state.users[userId]
      if (user === undefined || !verifyPassword(password, user.passwordHash)) {
        const previous = failure !== undefined && now - failure.at < LOGIN_WINDOW_MS ? failure.count : 0
        loginFailures.set(key, { count: previous + 1, at: now })
        sendJson(res, 401, { error: 'bad-credentials' })
        return
      }
      loginFailures.delete(key)
      const token = issueToken(user.id)
      touch(user.id)
      saveSoon()
      sendJson(res, 200, { token, user: publicUser(user) })
      return
    }

    const identity = userOf(body.token)
    if (identity === undefined) {
      sendJson(res, 401, { error: 'unknown-identity' })
      return
    }
    touch(identity.userId)

    if (op === 'setCredentials') {
      const user = state.users[identity.userId]
      if (typeof user.passwordHash === 'string') {
        sendJson(res, 409, { error: 'already-credentialed' })
        return
      }
      const username = cleanUsername(payload.username)
      const password = cleanPassword(payload.password)
      if (username === undefined) {
        sendJson(res, 400, { error: 'invalid-username' })
        return
      }
      if (password === undefined) {
        sendJson(res, 400, { error: 'weak-password' })
        return
      }
      const key = username.toLowerCase()
      const owner = state.usernames[key]
      if (owner !== undefined && owner !== user.id) {
        sendJson(res, 409, { error: 'username-taken' })
        return
      }
      state.usernames[key] = user.id
      user.username = username
      user.passwordHash = hashPassword(password)
      saveSoon()
      sendJson(res, 200, { user: publicUser(user) })
      return
    }

    if (op === 'changePassword') {
      const user = state.users[identity.userId]
      if (typeof user.passwordHash !== 'string') {
        sendJson(res, 409, { error: 'no-credentials' })
        return
      }
      if (!verifyPassword(payload.currentPassword, user.passwordHash)) {
        sendJson(res, 401, { error: 'bad-credentials' })
        return
      }
      const password = cleanPassword(payload.newPassword)
      if (password === undefined) {
        sendJson(res, 400, { error: 'weak-password' })
        return
      }
      user.passwordHash = hashPassword(password)
      for (const [token, owner] of Object.entries(state.tokens)) {
        if (owner === user.id && token !== body.token) delete state.tokens[token]
      }
      saveSoon()
      sendJson(res, 200, { user: publicUser(user) })
      return
    }

    if (op === 'updateProfile') {
      const user = state.users[identity.userId]
      const name = cleanName(payload.name) ?? user.name
      const avatar = cleanAvatar(payload.avatar)
      const color = PALETTE.includes(payload.color) ? payload.color : user.color
      if (name === undefined) {
        sendJson(res, 400, { error: 'invalid-name' })
        return
      }
      user.name = name
      if (avatar !== undefined) user.avatar = avatar
      user.color = color
      saveSoon()
      sendJson(res, 200, { user: publicUser(user) })
      return
    }

    if (op === 'state') {
      const sessionId = typeof payload.sessionId === 'string' && payload.sessionId !== ''
        ? payload.sessionId
        : undefined
      sendJson(res, 200, stateSnapshot(identity.userId, sessionId))
      return
    }

    if (op === 'openSession') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.slice(0, 200) : ''
      if (sessionId === '') {
        sendJson(res, 400, { error: 'invalid-session' })
        return
      }
      // Opening a Session is participation: the header stack, the member panel
      // and the "N in this session" strip must agree before the first message.
      // The creator is decided from the first user message (claimCreator), not
      // here: a workspace-level New Session draft is opened by every browser
      // that loads the app, so the member who merely opened it is not its author.
      const record = ensureSession(sessionId)
      addParticipant(sessionId, identity.userId)
      saveSoon()
      sendJson(res, 200, { creatorId: record.creatorId })
      return
    }

    if (op === 'claim') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.slice(0, 200) : ''
      const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 20000) : ''
      if (sessionId === '') {
        sendJson(res, 400, { error: 'invalid-session' })
        return
      }
      claims = claims.filter(claim => Date.now() - claim.at <= CLAIM_TTL_MS)
      claims.push({ sessionId, userId: identity.userId, text, at: Date.now() })
      if (claims.length > MAX_CLAIMS) claims = claims.slice(claims.length - MAX_CLAIMS)
      // The prompt RPC may have committed before this claim arrived; settle it now.
      for (const entry of recentMessages) {
        if (entry.sessionId === sessionId && !entry.attributed) attributeMessage(entry)
      }
      sendJson(res, 200, { ok: true })
      return
    }

    if (op === 'logout' || op === 'leave') {
      if (typeof body.token === 'string') delete state.tokens[body.token]
      presence.delete(identity.userId)
      typing.delete(identity.userId)
      saveSoon()
      sendJson(res, 200, { ok: true })
      return
    }

    if (op === 'typing') {
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.slice(0, 200) : ''
      if (sessionId === '') {
        sendJson(res, 400, { error: 'invalid-session' })
        return
      }
      if (payload.active === true) typing.set(identity.userId, { sessionId, at: Date.now() })
      else typing.delete(identity.userId)
      sendJson(res, 200, { ok: true })
      return
    }

    sendJson(res, 400, { error: 'unknown-operation' })
  }

  // A thrown handler makes the web server answer a bare 400 with no JSON, which
  // the Client cannot report; answer with a JSON error instead.
  const guarded = (req, res) => {
    void handle(req, res).catch((error) => {
      logger.warn?.(`[multiuser-collab] rpc failed: ${String(error)}`)
      if (res.headersSent) res.destroy()
      else sendJson(res, 500, { error: 'internal' })
    })
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'exact', path: ROUTE_PATH, handler: guarded }),
    'multiuser-collab: rpc route',
  )
  ctx.effect(
    () => ctx.on('session/event', onSessionEvent),
    'multiuser-collab: session attribution',
  )
  ctx.effect(() => () => {
    if (saveTimer !== undefined) clearTimeout(saveTimer)
    if (dirty) saveNow()
    store?.close()
  }, 'multiuser-collab: state flush')
}
