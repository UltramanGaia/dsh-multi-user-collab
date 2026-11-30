/**
 * Host half of the multi-user collaboration bundle.
 *
 * The bundle adds a second way into one shared DSH instance: a team account
 * with a password, carried by an HttpOnly cookie. It does not remove or weaken
 * the launch token — both credentials are accepted, the token still wins when
 * the browser has one, and whoever arrives with only the token keeps working
 * exactly as before. Accounts add an identity the Host can trust, so a Session
 * creator, a participant, and a message author are real people instead of a
 * claim made by the page.
 *
 * The account is an authentication gate and an identity, not an authorization
 * model: every admitted browser is still the ordinary owner Peer. Registration
 * needs an invite (the first account needs the setup code printed at startup),
 * because a self-service account would otherwise hand out owner access.
 *
 * @module @local/dsh-multiuser-collab
 */

import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

import { renderLoginPage } from './login-page.js'
import { openStore } from './store.js'

/** Account layer: unique usernames, scrypt password hashes, cookie login sessions, invites. */

/** Host services the bundle cannot work without. */
export const inject = ['webServer', 'connection', 'connection.authentication']

/** Exact HTTP endpoint the browser half calls. */
const ROUTE_PATH = '/multiuser-collab/rpc'

/** Account entry page: form login, first-time setup, and the token fallback hint. */
const LOGIN_PATH = '/multiuser-collab/login'

/** Registration endpoint used by the account page's form. */
const REGISTER_PATH = '/multiuser-collab/register'

/** Sign-out endpoint. Anonymous so a stale cookie can still be cleared. */
const LOGOUT_PATH = '/multiuser-collab/logout'

/** Largest accepted JSON request body (bytes). */
const MAX_BODY_BYTES = 256 * 1024

/** Largest accepted HTML form body (bytes). */
const MAX_FORM_BYTES = 16 * 1024

/** Name of the account session cookie. */
const COOKIE_NAME = 'dsh-collab-session'

/** Default absolute lifetime of one browser login session. */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Invite lifetime: long enough to hand out, short enough to stay bounded. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Invite code length, drawn from an unambiguous alphabet. */
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const INVITE_LENGTH = 10

/** First-time setup code shape, printed once while no account exists. */
const SETUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const SETUP_LENGTH = 8

/** A login's last-seen timestamp is refreshed at most this often. */
const LOGIN_TOUCH_MS = 60 * 1000

/** Avatar colours offered by the browser half; the Host only accepts these. */
const PALETTE = [
  '#e2603f', '#d99a2b', '#5f9b4a', '#2f9c8a', '#3b7fc4', '#7a63c7', '#bd5c9a', '#6d7480',
]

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
  return { version: 4, users: {}, usernames: {}, logins: {}, invites: {}, sessions: {}, messages: {} }
}

/**
 * Narrow one parsed state document to the shape this plugin understands.
 *
 * v3 stored one opaque device token per browser in plain text; v4 stores only
 * the hash of the browser cookie, so the old table is dropped rather than
 * migrated — every browser signs in once more.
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
      if (typeof value.username !== 'string' || typeof value.passwordHash !== 'string') continue
      state.users[id] = {
        id,
        username: value.username.slice(0, MAX_USERNAME),
        passwordHash: value.passwordHash,
        avatar: typeof value.avatar === 'string' ? value.avatar : '🦊',
        color: PALETTE.includes(value.color) ? value.color : PALETTE[0],
        createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
      }
    }
  }
  for (const user of Object.values(state.users)) {
    const key = user.username.toLowerCase()
    if (state.usernames[key] === undefined) state.usernames[key] = user.id
  }
  const logins = raw.logins
  if (typeof logins === 'object' && logins !== null) {
    for (const [hash, value] of Object.entries(logins)) {
      if (typeof value !== 'object' || value === null) continue
      if (typeof value.userId !== 'string' || state.users[value.userId] === undefined) continue
      if (!/^[0-9a-f]{64}$/u.test(hash)) continue
      const expiresAt = Number(value.expiresAt)
      if (!Number.isFinite(expiresAt)) continue
      state.logins[hash] = {
        userId: value.userId,
        createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
        lastSeenAt: Number.isFinite(value.lastSeenAt) ? value.lastSeenAt : Date.now(),
        expiresAt,
      }
    }
  }
  const invites = raw.invites
  if (typeof invites === 'object' && invites !== null) {
    for (const [code, value] of Object.entries(invites)) {
      if (typeof value !== 'object' || value === null) continue
      if (typeof value.createdBy !== 'string' || state.users[value.createdBy] === undefined) continue
      if (!/^[A-Z2-9]{10}$/u.test(code)) continue
      state.invites[code] = {
        createdBy: value.createdBy,
        createdAt: Number.isFinite(value.createdAt) ? value.createdAt : Date.now(),
        expiresAt: Number.isFinite(value.expiresAt) ? value.expiresAt : Date.now() + INVITE_TTL_MS,
        usedBy: typeof value.usedBy === 'string' && state.users[value.usedBy] !== undefined ? value.usedBy : null,
        usedAt: Number.isFinite(value.usedAt) ? value.usedAt : null,
      }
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
 * Keep only authors as participants and drop records that describe nobody.
 *
 * Earlier builds treated opening a Session as participation, which marked
 * members who only browsed it. Attribution is the durable signal: a Session
 * participant is a user with an attributed message there.
 * @param state - in-memory state tables.
 * @returns whether anything changed.
 */
function reconcileParticipants(state) {
  let changed = false
  for (const [sessionId, record] of Object.entries(state.sessions)) {
    const authors = new Set(Object.values(state.messages[sessionId] ?? {}))
    const kept = record.participantIds.filter(userId => authors.has(userId))
    if (kept.length !== record.participantIds.length) {
      record.participantIds = kept
      changed = true
    }
    if (record.creatorId !== null && !authors.has(record.creatorId)) {
      record.creatorId = null
      changed = true
    }
    if (record.creatorId === null && kept.length === 0) {
      delete state.sessions[sessionId]
      delete state.messages[sessionId]
      changed = true
    }
  }
  return changed
}

/**
 * Project one stored user onto the wire without its password hash.
 * @param user - stored user record.
 * @returns public user shape.
 */
function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    avatar: user.avatar,
    color: user.color,
    createdAt: user.createdAt,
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
 * Read a request body with a byte cap.
 * @param req - incoming message.
 * @param limit - largest accepted body in bytes.
 * @returns raw body buffer.
 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        fail(new Error('body-too-large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', fail)
  })
}

/**
 * Read a JSON request body with a byte cap.
 * @param req - incoming message.
 * @returns parsed JSON value.
 */
async function readJsonBody(req) {
  const buffer = await readBody(req, MAX_BODY_BYTES)
  return JSON.parse(buffer.toString('utf8'))
}

/**
 * Decode one `application/x-www-form-urlencoded` body.
 * @param buffer - raw body.
 * @returns field map; the first occurrence of a field wins.
 */
function parseForm(buffer) {
  const value = {}
  for (const [key, item] of new URLSearchParams(buffer.toString('utf8'))) {
    if (!Object.hasOwn(value, key)) value[key] = item
  }
  return value
}

/**
 * Read one request header from either a `Headers` instance or a node header map.
 * @param headers - fetch or node headers.
 * @param name - lowercase header name.
 * @returns header value or undefined.
 */
function headerValue(headers, name) {
  if (headers === undefined || headers === null) return undefined
  if (typeof headers.get === 'function') return headers.get(name) ?? undefined
  const value = headers[name] ?? headers[name.toLowerCase()]
  if (typeof value === 'string') return value
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  return undefined
}

/**
 * Read one cookie value from a request's `Cookie` header.
 * @param headers - fetch or node headers.
 * @param name - exact cookie name.
 * @returns cookie value or undefined.
 */
function cookieValue(headers, name) {
  const raw = headerValue(headers, 'cookie')
  if (raw === undefined) return undefined
  for (const part of raw.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    if (part.slice(0, index).trim() !== name) continue
    return part.slice(index + 1).trim()
  }
  return undefined
}

/**
 * Hash one browser cookie secret for storage.
 * @param secret - cookie value.
 * @returns lowercase hex SHA-256.
 */
function hashSecret(secret) {
  return createHash('sha256').update(secret).digest('hex')
}

/**
 * Draw one code from a fixed alphabet.
 * @param alphabet - accepted symbols; its length must divide 256.
 * @param length - number of symbols.
 * @returns the code.
 */
function randomCode(alphabet, length) {
  const bytes = randomBytes(length)
  let code = ''
  for (let i = 0; i < length; i += 1) code += alphabet[bytes[i] % alphabet.length]
  return code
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
 * Write one HTML response with the account page's security headers.
 * @param req - incoming message.
 * @param res - server response.
 * @param status - HTTP status code.
 * @param html - complete document.
 */
function sendPage(req, res, status, html) {
  const body = Buffer.from(html, 'utf8')
  res.statusCode = status
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.setHeader('content-length', body.length)
  res.setHeader('cache-control', 'no-store')
  // `no-referrer` makes Chromium send `Origin: null` on the form POST, which
  // Connection's trust fence rejects; `same-origin` keeps the origin readable
  // and still sends no referrer to any other site.
  res.setHeader('referrer-policy', 'same-origin')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "form-action 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; '))
  if (req.method === 'HEAD') res.end()
  else res.end(body)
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

  mkdirSync(dirname(databaseFile), { recursive: true })
  const store = openStore(databaseFile)

  const loaded = store.load()
  const legacy = Object.values(loaded.users).some(
    user => typeof user.username !== 'string' || typeof user.passwordHash !== 'string',
  )
  if (legacy) {
    store.wipe()
    logger.info?.('[multiuser-collab] cleared legacy browser identities; accounts start empty')
  }
  let state = legacy ? emptyState() : sanitizeState(loaded)
  if (!legacy && reconcileParticipants(state)) store.save(state)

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
    try {
      store.save(state)
    } catch (error) {
      logger.warn?.(`[multiuser-collab] SQLite write failed: ${String(error)}`)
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

  const sessionMaxAgeMs = Number.isFinite(config.sessionMaxAgeDays) && config.sessionMaxAgeDays > 0
    ? Math.min(config.sessionMaxAgeDays, 365) * 24 * 60 * 60 * 1000
    : SESSION_TTL_MS

  /**
   * Registration policy. `open` (the default) lets anyone who can reach the
   * Host create an account; `invite` requires the setup code for the first
   * account and a single-use invite afterwards. Open registration is a
   * deliberate choice: every account receives the same access the Host gives
   * any admitted browser, so the only real boundary stays the network.
   */
  const registration = config.registration === 'invite' ? 'invite' : 'open'
  const requireCode = registration === 'invite'

  /**
   * In invite mode the first account needs a credential nobody else has. The
   * operator already sees the launch URL in the terminal, so the setup code is
   * printed there too and stops being accepted as soon as one account exists.
   */
  let setupCode
  if (requireCode && Object.keys(state.users).length === 0) {
    setupCode = typeof config.setupCode === 'string' && config.setupCode.trim() !== ''
      ? config.setupCode.trim().toUpperCase()
      : `${randomCode(SETUP_ALPHABET, 4)}-${randomCode(SETUP_ALPHABET, SETUP_LENGTH - 4)}`
    console.log(`[multiuser-collab] 首次设置码 / first-time setup code: ${setupCode}`)
    console.log('[multiuser-collab] 请在 /multiuser-collab/login 创建第一个账号')
  }

  /** @type {Map<string, { count: number, at: number }>} throttle key -> recent failures */
  const loginFailures = new Map()

  /**
   * Resolve the account session behind one request.
   * @param headers - request headers.
   * @returns session record plus its user, or undefined.
   */
  const sessionOf = (headers) => {
    const secret = cookieValue(headers, COOKIE_NAME)
    if (secret === undefined || !/^[A-Za-z0-9_-]{43}$/u.test(secret)) return undefined
    const hash = hashSecret(secret)
    const record = state.logins[hash]
    if (record === undefined) return undefined
    const user = state.users[record.userId]
    if (user === undefined) {
      delete state.logins[hash]
      saveSoon()
      return undefined
    }
    const now = Date.now()
    if (record.expiresAt <= now) {
      delete state.logins[hash]
      saveSoon()
      return undefined
    }
    if (now - record.lastSeenAt >= LOGIN_TOUCH_MS) {
      record.lastSeenAt = now
      saveSoon()
    }
    return { hash, record, user, userId: record.userId }
  }

  /**
   * Mint one browser login session.
   * @param userId - account it speaks for.
   * @returns the cookie secret.
   */
  const issueSession = (userId) => {
    const secret = randomBytes(32).toString('base64url')
    const now = Date.now()
    for (const [hash, record] of Object.entries(state.logins)) {
      if (record.expiresAt <= now) delete state.logins[hash]
    }
    state.logins[hashSecret(secret)] = {
      userId,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + sessionMaxAgeMs,
    }
    return secret
  }

  /**
   * Drop every login session of one account, optionally keeping the current one.
   * @param userId - account to revoke.
   * @param keepHash - hash of the session to keep.
   */
  const revokeSessions = (userId, keepHash) => {
    for (const [hash, record] of Object.entries(state.logins)) {
      if (record.userId === userId && hash !== keepHash) delete state.logins[hash]
    }
  }

  /**
   * Append one `Set-Cookie` header without discarding ones already set.
   * @param res - server response.
   * @param cookie - complete cookie string.
   */
  const appendCookie = (res, cookie) => {
    const current = res.getHeader('set-cookie')
    if (current === undefined) res.setHeader('set-cookie', cookie)
    else res.setHeader('set-cookie', [...(Array.isArray(current) ? current : [String(current)]), cookie])
  }

  /**
   * Set the account session cookie.
   * @param res - server response.
   * @param secret - cookie secret.
   */
  const setSessionCookie = (res, secret) => {
    const parts = [
      `${COOKIE_NAME}=${secret}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.floor(sessionMaxAgeMs / 1000)}`,
    ]
    if (ctx.webServer.protocol === 'https:') parts.push('Secure')
    appendCookie(res, parts.join('; '))
  }

  /**
   * Expire the account cookie and every DSH launch-token cookie this request
   * carries, so "sign out" actually leaves no admitted credential behind.
   * @param res - server response.
   * @param headers - request headers.
   */
  const clearSessionCookies = (res, headers) => {
    const secure = ctx.webServer.protocol === 'https:' ? '; Secure' : ''
    const expire = (name) => `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`
    appendCookie(res, expire(COOKIE_NAME))
    for (const part of (headerValue(headers, 'cookie') ?? '').split(';')) {
      const name = part.split('=')[0]?.trim() ?? ''
      if (!/^dsh-auth-[A-Za-z0-9_-]{43}$/u.test(name)) continue
      appendCookie(res, expire(name))
    }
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
      registrationOpen: !requireCode,
      me: state.users[userId] === undefined ? null : publicUser(state.users[userId]),
      now,
      users,
      sessions,
      authors,
      typing: typingUserIds,
      onlineCount: users.filter(user => user.online).length,
    }
  }

  /** Request-origin key for coarse login throttling; forwarded headers are not trusted. */
  const clientKey = (req) => req.socket?.remoteAddress ?? 'unknown'

  /**
   * Compare two short codes without leaking their common prefix length.
   * @param left - submitted code.
   * @param right - expected code.
   * @returns whether they match.
   */
  const sameCode = (left, right) => {
    const a = Buffer.from(left)
    const b = Buffer.from(right)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  const throttleKey = (prefix, value) => `${prefix}:${value}`

  const throttled = (key, budget, now) => {
    const failure = loginFailures.get(key)
    return failure !== undefined && failure.count >= budget && now - failure.at < LOGIN_LOCK_MS
  }

  const noteFailure = (key, now) => {
    const failure = loginFailures.get(key)
    const previous = failure !== undefined && now - failure.at < LOGIN_WINDOW_MS ? failure.count : 0
    loginFailures.set(key, { count: previous + 1, at: now })
  }

  /**
   * Verify one password and mint a browser login session.
   * @param username - submitted username.
   * @param password - submitted password.
   * @param clientKey - request-origin throttle key.
   * @returns `{ user, secret }` or `{ status, error }`.
   */
  const authenticate = (username, password, key) => {
    const now = Date.now()
    const userKey = throttleKey('user', username.toLowerCase())
    const ipKey = throttleKey('ip', key)
    if (throttled(userKey, LOGIN_MAX_FAILURES, now) || throttled(ipKey, LOGIN_MAX_FAILURES * 6, now)) {
      return { status: 429, error: 'too-many-attempts' }
    }
    const userId = state.usernames[username.toLowerCase()]
    const user = userId === undefined ? undefined : state.users[userId]
    if (user === undefined || !verifyPassword(password, user.passwordHash)) {
      noteFailure(userKey, now)
      noteFailure(ipKey, now)
      return { status: 401, error: 'bad-credentials' }
    }
    loginFailures.delete(userKey)
    touch(user.id)
    saveSoon()
    return { user, secret: issueSession(user.id) }
  }

  /**
   * Create one account behind the startup setup code or a valid invite, then
   * sign the new account in. Registration is never open: an unauthenticated
   * account would otherwise receive the Host's owner access.
   * @param payload - submitted form or JSON fields.
   * @returns `{ user, secret }` or `{ status, error }`.
   */
  const createAccount = (payload, origin) => {
    const now = Date.now()
    const ipKey = throttleKey('register', origin)
    if (throttled(ipKey, LOGIN_MAX_FAILURES * 3, now)) return { status: 429, error: 'too-many-attempts' }
    const username = cleanUsername(payload.username)
    if (username === undefined) return { status: 400, error: 'invalid-username' }
    const password = cleanPassword(payload.password)
    if (password === undefined) return { status: 400, error: 'weak-password' }
    const key = username.toLowerCase()
    if (state.usernames[key] !== undefined) return { status: 409, error: 'username-taken' }

    const code = typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : ''
    const first = Object.keys(state.users).length === 0
    let inviteCode
    if (requireCode) {
      if (first) {
        if (setupCode === undefined || code === '' || !sameCode(code, setupCode)) {
          noteFailure(ipKey, now)
          return { status: 403, error: 'setup-invalid' }
        }
      } else {
        const invite = state.invites[code]
        if (invite === undefined || invite.usedBy !== null || invite.expiresAt <= now) {
          noteFailure(ipKey, now)
          return { status: 403, error: 'invite-invalid' }
        }
        inviteCode = code
      }
    }

    const avatar = cleanAvatar(payload.avatar) ?? '🦊'
    const color = PALETTE.includes(payload.color)
      ? payload.color
      : PALETTE[Object.keys(state.users).length % PALETTE.length]
    const id = `u_${randomUUID().slice(0, 8)}`
    const user = {
      id,
      username,
      passwordHash: hashPassword(password),
      avatar,
      color,
      createdAt: Date.now(),
    }
    state.users[id] = user
    state.usernames[key] = id
    if (inviteCode !== undefined) {
      state.invites[inviteCode].usedBy = id
      state.invites[inviteCode].usedAt = Date.now()
    }
    if (first && requireCode) {
      setupCode = undefined
      console.log('[multiuser-collab] first account created; the setup code is no longer accepted')
    }
    touch(id)
    saveSoon()
    return { user, secret: issueSession(id) }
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
      const result = createAccount(payload, clientKey(req))
      if (result.error !== undefined) {
        sendJson(res, result.status, { error: result.error })
        return
      }
      setSessionCookie(res, result.secret)
      sendJson(res, 200, { user: publicUser(result.user) })
      return
    }

    if (op === 'login') {
      const username = cleanUsername(payload.username)
      const password = typeof payload.password === 'string' ? payload.password : ''
      if (username === undefined || password === '') {
        sendJson(res, 401, { error: 'bad-credentials' })
        return
      }
      const result = authenticate(username, password, clientKey(req))
      if (result.error !== undefined) {
        sendJson(res, result.status, { error: result.error })
        return
      }
      setSessionCookie(res, result.secret)
      sendJson(res, 200, { user: publicUser(result.user) })
      return
    }

    const identity = sessionOf(req.headers)
    if (identity === undefined) {
      // A browser admitted by the launch token has no account identity and
      // still needs to know whether it may register one without a code.
      sendJson(res, 401, { error: 'no-account', registrationOpen: !requireCode })
      return
    }
    touch(identity.userId)

    if (op === 'changePassword') {
      const user = state.users[identity.userId]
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
      revokeSessions(user.id, identity.hash)
      saveSoon()
      sendJson(res, 200, { user: publicUser(user) })
      return
    }

    if (op === 'createInvite') {
      if (!requireCode) {
        sendJson(res, 409, { error: 'registration-open' })
        return
      }
      const now = Date.now()
      for (const [code, invite] of Object.entries(state.invites)) {
        if (invite.expiresAt <= now || invite.usedBy !== null) delete state.invites[code]
      }
      const live = Object.entries(state.invites).sort((left, right) => left[1].createdAt - right[1].createdAt)
      for (const [code] of live.slice(0, Math.max(0, live.length - 200))) delete state.invites[code]
      let code = randomCode(INVITE_ALPHABET, INVITE_LENGTH)
      while (state.invites[code] !== undefined) code = randomCode(INVITE_ALPHABET, INVITE_LENGTH)
      const expiresAt = now + INVITE_TTL_MS
      state.invites[code] = {
        createdBy: identity.userId,
        createdAt: now,
        expiresAt,
        usedBy: null,
        usedAt: null,
      }
      saveSoon()
      sendJson(res, 200, {
        code,
        expiresAt,
        url: `${ctx.webServer.getOrigin()}${LOGIN_PATH}?invite=${code}`,
      })
      return
    }

    if (op === 'updateProfile') {
      const user = state.users[identity.userId]
      const avatar = cleanAvatar(payload.avatar)
      const color = PALETTE.includes(payload.color) ? payload.color : user.color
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
      // Kept as a read for older pages; opening a Session no longer makes the
      // opener a participant. Only an attributed message does that.
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId.slice(0, 200) : ''
      if (sessionId === '') {
        sendJson(res, 400, { error: 'invalid-session' })
        return
      }
      sendJson(res, 200, { creatorId: state.sessions[sessionId]?.creatorId ?? null })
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

    if (op === 'logout') {
      delete state.logins[identity.hash]
      presence.delete(identity.userId)
      typing.delete(identity.userId)
      clearSessionCookies(res, req.headers)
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

  /**
   * Pick the account page language from `?lang=` or `Accept-Language`.
   * @param req - incoming message.
   * @param url - parsed request URL.
   * @returns `'zh'` or `'en'`.
   */
  const pageLang = (req, url) => {
    const requested = url.searchParams.get('lang')
    if (requested === 'zh' || requested === 'en') return requested
    const language = (headerValue(req.headers, 'accept-language') ?? '').trim()
    if (/^en\b/i.test(language)) return 'en'
    return 'zh'
  }

  const inviteParam = (url) => {
    const value = url.searchParams.get('invite')
    return value !== null && /^[A-Z2-9]{10}$/u.test(value) ? value : undefined
  }

  const errorParam = (url) => {
    const value = url.searchParams.get('error')
    return value !== null && /^[a-z][a-z-]{0,39}$/u.test(value) ? value : undefined
  }

  /** Errors that belong to the registration form rather than to sign-in. */
  const REGISTER_ERRORS = new Set([
    'invalid-username', 'weak-password', 'username-taken', 'invite-invalid', 'setup-invalid',
  ])

  /**
   * Open the tab the failure came from, so the message sits next to its form.
   * @param error - server error code, if any.
   * @param url - parsed request URL.
   * @returns `'login'` or `'register'`.
   */
  const pageMode = (error, url) => {
    if (error !== undefined && REGISTER_ERRORS.has(error)) return 'register'
    return url.searchParams.get('tab') === 'register' ? 'register' : 'login'
  }

  /**
   * Render the account page.
   * @param req - incoming message.
   * @param res - server response.
   * @param url - parsed request URL.
   * @param extra - status, error, username, or prefilled invite.
   */
  const renderPage = (req, res, url, extra = {}) => {
    const error = extra.error ?? errorParam(url)
    sendPage(req, res, extra.status ?? 200, renderLoginPage({
      lang: pageLang(req, url),
      mode: pageMode(error, url),
      requireCode,
      setupRequired: requireCode && Object.keys(state.users).length === 0,
      invite: extra.invite ?? inviteParam(url),
      error,
      username: extra.username,
    }))
  }

  /**
   * Read one account form or JSON body.
   * @param req - incoming message.
   * @returns field map.
   */
  const readAuthPayload = async (req) => {
    const type = (headerValue(req.headers, 'content-type') ?? '').toLowerCase()
    if (type.startsWith('application/json')) {
      const body = await readJsonBody(req)
      return typeof body === 'object' && body !== null ? body : {}
    }
    return parseForm(await readBody(req, MAX_FORM_BYTES))
  }

  /**
   * Whether the caller asked for JSON rather than a page redirect.
   * @param req - incoming message.
   */
  const wantsJson = (req) => (headerValue(req.headers, 'accept') ?? '').toLowerCase().includes('application/json')

  /**
   * Answer with a 303 redirect to a same-origin path.
   * @param res - server response.
   * @param location - absolute path.
   */
  const redirectTo = (res, location) => {
    res.statusCode = 303
    res.setHeader('location', location)
    res.setHeader('cache-control', 'no-store')
    res.end()
  }

  /**
   * Serve the account page for GET/HEAD; the forms post elsewhere.
   * @param req - incoming message.
   * @param res - server response.
   */
  const handleAccountPage = (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method-not-allowed' })
      return
    }
    renderPage(req, res, new URL(req.url ?? '/', 'http://dsh.invalid'))
  }

  /**
   * Verify one submitted account form, set the cookie, and redirect.
   * @param kind - `'login'` or `'register'`.
   * @param req - incoming message.
   * @param res - server response.
   */
  const handleAccountSubmit = async (kind, req, res) => {
    const url = new URL(req.url ?? '/', 'http://dsh.invalid')
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method-not-allowed' })
      return
    }
    let payload
    try {
      payload = await readAuthPayload(req)
    } catch {
      payload = null
    }
    if (payload === null) {
      renderPage(req, res, url, { status: 400, error: 'bad-request' })
      return
    }
    let result
    if (kind === 'login') {
      const username = cleanUsername(payload.username)
      const password = typeof payload.password === 'string' ? payload.password : ''
      result = username === undefined || password === ''
        ? { status: 401, error: 'bad-credentials' }
        : authenticate(username, password, clientKey(req))
    } else {
      result = createAccount(payload, clientKey(req))
    }
    if (result.error !== undefined) {
      if (wantsJson(req)) {
        sendJson(res, result.status, { error: result.error })
        return
      }
      const typedCode = typeof payload.code === 'string' ? payload.code.trim().toUpperCase().slice(0, 32) : ''
      renderPage(req, res, url, {
        status: result.status,
        error: result.error,
        username: cleanUsername(payload.username),
        invite: typedCode !== '' ? typedCode : inviteParam(url),
      })
      return
    }
    setSessionCookie(res, result.secret)
    if (wantsJson(req)) {
      sendJson(res, 200, { user: publicUser(result.user) })
      return
    }
    redirectTo(res, '/')
  }

  /**
   * Sign out of the account and drop every launch-token cookie this browser sent,
   * so the next navigation really reaches the account page again.
   * @param req - incoming message.
   * @param res - server response.
   */
  const handleLogout = (req, res) => {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method-not-allowed' })
      return
    }
    const session = sessionOf(req.headers)
    if (session !== undefined) {
      delete state.logins[session.hash]
      presence.delete(session.userId)
      typing.delete(session.userId)
      saveSoon()
    }
    clearSessionCookies(res, req.headers)
    if (wantsJson(req)) {
      sendJson(res, 200, { ok: true })
      return
    }
    redirectTo(res, '/')
  }

  /**
   * Ask DSH's own credential chain whether this request is admitted, without
   * answering it. Only a 401 becomes the account page; every other outcome is
   * left to the server so a 403 or 503 keeps its own meaning.
   * @param req - incoming message.
   * @returns admission result.
   */
  const admissionOf = (req) => {
    try {
      return ctx.connection.admit({
        headers: req.headers,
        method: req.method,
        socket: { destroyed: req.socket?.destroyed === true },
      })
    } catch (error) {
      logger.warn?.(`[multiuser-collab] admission probe failed: ${String(error)}`)
      return { rejection: 503 }
    }
  }

  /**
   * Replace the unauthenticated application root with the account page.
   * @param req - incoming message.
   * @param res - server response.
   * @param next - continue to route matching and admission.
   */
  const accountGate = async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://dsh.invalid')
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      await next()
      return
    }
    if (url.pathname !== '/' && url.pathname !== '/index.html') {
      await next()
      return
    }
    // The launch-token exchange and the QR sign-in page are not ours to hide.
    if (url.searchParams.has('token') || url.searchParams.get('login') === 'qr') {
      await next()
      return
    }
    const admission = admissionOf(req)
    if ('peer' in admission || admission.rejection !== 401) {
      await next()
      return
    }
    renderPage(req, res, url)
  }

  // The account cookie is a second credential: DSH tries the launch token
  // first, so a browser that already holds one behaves exactly as before.
  const browserPeer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  ctx.effect(() => ctx.connection.authentication.register({
    authenticate(request) {
      return sessionOf(request.headers) === undefined ? undefined : browserPeer
    },
  }), 'multiuser-collab: account authentication provider')

  ctx.effect(() => ctx.on('webserver/request', accountGate), 'multiuser-collab: account gate')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: LOGIN_PATH,
    auth: 'anonymous',
    handler: (req, res) => {
      if (req.method === 'POST') void handleAccountSubmit('login', req, res)
      else handleAccountPage(req, res)
    },
  }), 'multiuser-collab: account login page')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: REGISTER_PATH,
    auth: 'anonymous',
    handler: (req, res) => { void handleAccountSubmit('register', req, res) },
  }), 'multiuser-collab: account registration')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: LOGOUT_PATH,
    auth: 'anonymous',
    handler: handleLogout,
  }), 'multiuser-collab: account logout')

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
    store.close()
  }, 'multiuser-collab: state flush')
}
