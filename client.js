/**
 * Browser half of the multi-user collaboration bundle.
 *
 * Every browser joins the shared instance with a nickname and an avatar kept in
 * localStorage and on the Host. The Client renders the join/edit dialog, the
 * "chatting as" strip under the composer, the creator and participant stack in
 * the Session header, a creator mark on idle Session rows, and the author line
 * above each attributed user message. Attribution itself is computed on the
 * Host; this half only submits a claim when a draft leaves the composer.
 *
 * @module @local/dsh-multiuser-collab/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-multiuser-collab',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace owned by this bundle. */
    const NS = 'multiuser-collab'
    /** localStorage key holding `{ userId, token }`. */
    const STORAGE_KEY = 'dsh.multiuser-collab.identity.v1'
    /** Host RPC endpoint. */
    const RPC_URL = '/multiuser-collab/rpc'

    const EMOJIS = [
      '🦊', '🐼', '🐧', '🐨', '🐯', '🦁', '🐸', '🐙', '🦄', '🐳',
      '🦉', '🐝', '🌻', '🍀', '⭐', '🔥', '🌙', '☕', '🍉', '🎧',
    ]

    const PALETTE = [
      '#e2603f', '#d99a2b', '#5f9b4a', '#2f9c8a', '#3b7fc4', '#7a63c7', '#bd5c9a', '#6d7480',
    ]

    const CSS = `
.dsh-muc-avatar { display:inline-flex; align-items:center; justify-content:center; border-radius:50%; line-height:1; flex:none; overflow:hidden; user-select:none; }
.dsh-muc-stack { display:inline-flex; align-items:center; padding-left:4px; }
.dsh-muc-stack > .dsh-muc-avatar { margin-left:-4px; box-shadow:0 0 0 1px var(--dsw-alias-bg-base); }
.dsh-muc-stack > .dsh-muc-avatar:first-child { margin-left:0; }
.dsh-muc-stack-button { border:0; background:none; margin:0; cursor:pointer; font:inherit; color:inherit; padding:2px 4px 2px 4px; border-radius:8px; }
.dsh-muc-stack-button:hover { background:var(--dsw-alias-bg-layer-2); }
.dsh-muc-more { font-size:11px; color:var(--dsw-alias-label-secondary); margin-left:3px; }
.dsh-muc-bar { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:2px 2px 0; min-height:22px; font-size:12px; color:var(--dsw-alias-label-secondary); }
.dsh-muc-bar-id { display:inline-flex; align-items:center; gap:6px; background:none; border:0; padding:0; color:inherit; font:inherit; cursor:pointer; border-radius:6px; }
.dsh-muc-bar-id:hover { color:var(--dsw-alias-label-primary); }
.dsh-muc-chip { display:inline-flex; align-items:center; gap:6px; height:24px; padding:0 8px 0 4px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; cursor:pointer; white-space:nowrap; }
.dsh-muc-chip:hover { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.dsh-muc-chip-label { max-width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-hero-chip { display:inline-flex; align-items:center; }
.dsh-muc-bar-meta { display:inline-flex; align-items:center; gap:10px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.dsh-muc-dot { width:5px; height:5px; border-radius:50%; background:var(--dsw-alias-state-success-primary); display:inline-block; margin-right:4px; }
.dsh-muc-author { align-self:flex-end; display:inline-flex; align-items:center; gap:6px; max-width:100%; color:var(--dsw-alias-label-secondary); font-size:12px; line-height:16px; margin-bottom:2px; }
.dsh-muc-author-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-scrim { position:fixed; inset:0; z-index:70; display:flex; align-items:center; justify-content:center; padding:24px; background:rgb(0 0 0 / 38%); }
.dsh-muc-modal { width:min(400px, 100%); max-height:calc(100vh - 48px); overflow:auto; background:var(--dsw-alias-bg-layer-2); border:1px solid var(--dsw-alias-border-l1); border-radius:14px; padding:20px; color:var(--dsw-alias-label-primary); box-shadow:0 18px 48px rgb(0 0 0 / 22%); display:flex; flex-direction:column; gap:14px; }
.dsh-muc-title { font-size:16px; font-weight:600; margin:0; }
.dsh-muc-hint { margin:0; font-size:13px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
.dsh-muc-field { display:flex; flex-direction:column; gap:6px; }
.dsh-muc-label { font-size:12px; color:var(--dsw-alias-label-secondary); }
.dsh-muc-input { height:34px; padding:0 10px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; outline:none; }
.dsh-muc-input:focus { border-color:var(--dsw-alias-brand-primary); }
.dsh-muc-emoji-grid { display:grid; grid-template-columns:repeat(10, 1fr); gap:4px; }
.dsh-muc-emoji { display:flex; align-items:center; justify-content:center; aspect-ratio:1; border-radius:8px; border:1px solid transparent; background:var(--dsw-alias-bg-layer-2); font-size:16px; cursor:pointer; padding:0; }
.dsh-muc-emoji[aria-pressed="true"] { border-color:var(--dsw-alias-brand-primary); background:var(--dsw-alias-bg-layer-1); }
.dsh-muc-colors { display:flex; gap:8px; flex-wrap:wrap; }
.dsh-muc-color { width:20px; height:20px; border-radius:50%; border:2px solid transparent; cursor:pointer; padding:0; }
.dsh-muc-color[aria-pressed="true"] { border-color:var(--dsw-alias-label-primary); }
.dsh-muc-actions { display:flex; justify-content:flex-end; gap:8px; margin-top:2px; }
.dsh-muc-button { height:32px; padding:0 14px; border-radius:8px; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:13px; cursor:pointer; }
.dsh-muc-button.primary { background:var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary)); border-color:transparent; color:var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-base)); }
.dsh-muc-button.danger { color:var(--dsw-alias-state-error-primary); border-color:var(--dsw-alias-state-error-primary); background:transparent; }
.dsh-muc-button.danger:hover { background:var(--dsw-alias-bg-layer-2); }
.dsh-muc-button:disabled { opacity:.55; cursor:default; }
.dsh-muc-error { font-size:12px; color:var(--dsw-alias-state-error-primary); margin:0; }
.dsh-muc-tabs { display:flex; gap:6px; border-bottom:1px solid var(--dsw-alias-border-l1); padding-bottom:6px; }
.dsh-muc-tab { flex:1; height:30px; border-radius:8px; border:1px solid transparent; background:none; color:var(--dsw-alias-label-secondary); font:inherit; font-size:13px; cursor:pointer; }
.dsh-muc-tab[aria-selected="true"] { background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l1); }
.dsh-muc-account-box { display:flex; flex-direction:column; gap:8px; border:1px solid var(--dsw-alias-border-l1); border-radius:10px; padding:10px; }
.dsh-muc-account-line { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; color:var(--dsw-alias-label-secondary); }
.dsh-muc-account-line strong { color:var(--dsw-alias-label-primary); font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-notice { font-size:12px; color:var(--dsw-alias-state-success-primary); margin:0; }
.dsh-muc-members { display:flex; flex-direction:column; gap:2px; max-height:320px; overflow:auto; margin-top:-4px; }
.dsh-muc-member { display:flex; align-items:center; gap:10px; padding:6px 2px; }
.dsh-muc-member-name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
.dsh-muc-member-you { color:var(--dsw-alias-label-secondary); font-size:11px; }
.dsh-muc-member-tag { font-size:11px; color:var(--dsw-alias-label-secondary); border:1px solid var(--dsw-alias-border-l1); border-radius:999px; padding:0 6px; line-height:16px; white-space:nowrap; }
.dsh-muc-member-state { font-size:11px; color:var(--dsw-alias-state-success-primary); white-space:nowrap; }
.dsh-muc-member-state.offline { color:var(--dsw-alias-label-secondary); opacity:.75; }
.dsh-muc-typing { display:inline-flex; align-items:center; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-typing-dot { width:6px; height:6px; border-radius:50%; background:var(--dsw-alias-brand-primary); display:inline-block; margin-right:5px; flex:none; animation:dsh-muc-pulse 1.2s ease-in-out infinite; }
@keyframes dsh-muc-pulse { 0%,100%{opacity:.35} 50%{opacity:1} }
`

    const zh = {
      'join.title': '加入协作空间',
      'join.hint': '这个实例由多人共享。填写昵称并挑一个头像，同事就能在会话里认出你。身份只保存在你的浏览器和这台实例上。',
      'join.name': '昵称',
      'join.namePlaceholder': '例如：小明',
      'join.avatar': '头像',
      'join.color': '颜色',
      'join.submit': '加入',
      'join.saving': '加入中…',
      'join.error': '加入失败，请重试。',
      'join.required': '请先填写昵称。',
      'join.later': '稍后再说',
      'editor.title': '修改协作身份',
      'editor.save': '保存',
      'editor.saving': '保存中…',
      'editor.cancel': '取消',
      'editor.leave': '退出协作身份',
      'editor.leaveConfirm': '确认退出？',
      'editor.required': '昵称不能为空。',
      'editor.error': '保存失败，请重试。',
      'bar.as': '以 {name} 发言',
      'bar.join': '未登录，点击登录',
      'auth.loginTitle': '登录协作空间',
      'auth.registerTitle': '注册协作账号',
      'auth.hint': '账号只决定“你是谁”；实例访问仍由 DSH 的访问令牌控制。',
      'auth.loginTab': '登录',
      'auth.registerTab': '注册',
      'auth.username': '用户名',
      'auth.usernamePlaceholder': '用于登录，2–32 个字符',
      'auth.password': '密码',
      'auth.passwordPlaceholder': '至少 8 位',
      'auth.name': '昵称',
      'auth.namePlaceholder': '显示在头像旁，可重名',
      'auth.login': '登录',
      'auth.register': '注册',
      'auth.busy': '请稍候…',
      'account.title': '账号与身份',
      'account.username': '用户名：{username}',
      'account.noUsername': '此身份还没有账号密码',
      'account.hasPassword': '密码已设置',
      'account.set': '设置账号密码',
      'account.change': '修改密码',
      'account.setHint': '设置后可以在其他浏览器登录这个身份。',
      'account.changeHint': '修改密码会让其他设备上的登录失效。',
      'account.currentPassword': '当前密码',
      'account.newPassword': '新密码',
      'account.save': '保存',
      'account.saved': '已保存。',
      'account.logout': '退出登录',
      'account.logoutConfirm': '确认退出？',
      'account.logoutHint': '未设置账号密码的身份，退出后将无法找回。',
      'error.usernameTaken': '这个用户名已被使用。',
      'error.invalidUsername': '用户名需要 2–32 个字符，且不能包含空白。',
      'error.weakPassword': '密码至少需要 8 位。',
      'error.badCredentials': '用户名或密码不正确。',
      'error.rateLimited': '尝试次数过多，请稍后再试。',
      'error.invalidName': '昵称不能为空。',
      'error.alreadyCredentialed': '这个身份已经设置过账号密码。',
      'error.noCredentials': '这个身份还没有设置密码。',
      'bar.online': '在线 {count}',
      'bar.collaborators': '本会话 {count} 人',
      'bar.typing': '{names} 正在输入…',
      'members.title': '会话成员',
      'members.open': '查看会话成员',
      'members.close': '关闭',
      'members.you': '我',
      'members.typing': '正在输入…',
      'members.subtitle': '{count} 人参与这个会话',
      'members.subtitle.one': '{count} 人参与这个会话',
      'members.empty': '这个会话还没有归属到参与者。',
      'presence.offline': '离线',
      'header.participants': '会话参与者',
      'role.creator': '创建者',
      'presence.online': '在线',
      'sidebar.creator': '创建者：{name}',
      'window.offline': '协作状态不可用',
    }

    const en = {
      'join.title': 'Join the shared workspace',
      'join.hint': 'This instance is shared. Pick a display name and an avatar so teammates can recognize you in a Session. Your identity stays in this browser and on this instance.',
      'join.name': 'Display name',
      'join.namePlaceholder': 'e.g. Alex',
      'join.avatar': 'Avatar',
      'join.color': 'Colour',
      'join.submit': 'Join',
      'join.saving': 'Joining…',
      'join.error': 'Could not join. Try again.',
      'join.required': 'Enter a display name first.',
      'join.later': 'Later',
      'editor.title': 'Edit collaboration identity',
      'editor.save': 'Save',
      'editor.saving': 'Saving…',
      'editor.cancel': 'Cancel',
      'editor.leave': 'Leave the workspace',
      'editor.leaveConfirm': 'Confirm leave?',
      'editor.required': 'A display name is required.',
      'editor.error': 'Could not save. Try again.',
      'bar.as': 'Chatting as {name}',
      'bar.join': 'Sign in to the shared workspace',
      'auth.loginTitle': 'Sign in to the shared workspace',
      'auth.registerTitle': 'Create a collaboration account',
      'auth.hint': 'An account decides who you are; access to this instance is still controlled by the DSH access token.',
      'auth.loginTab': 'Sign in',
      'auth.registerTab': 'Register',
      'auth.username': 'Username',
      'auth.usernamePlaceholder': 'Used to sign in, 2–32 characters',
      'auth.password': 'Password',
      'auth.passwordPlaceholder': 'At least 8 characters',
      'auth.name': 'Display name',
      'auth.namePlaceholder': 'Shown beside your avatar; duplicates allowed',
      'auth.login': 'Sign in',
      'auth.register': 'Create account',
      'auth.busy': 'Working…',
      'account.title': 'Account and identity',
      'account.username': 'Username: {username}',
      'account.noUsername': 'This identity has no account credentials yet',
      'account.hasPassword': 'Password set',
      'account.set': 'Set username and password',
      'account.change': 'Change password',
      'account.setHint': 'After setting them you can sign in to this identity from another browser.',
      'account.changeHint': 'Changing the password signs out your other devices.',
      'account.currentPassword': 'Current password',
      'account.newPassword': 'New password',
      'account.save': 'Save',
      'account.saved': 'Saved.',
      'account.logout': 'Sign out',
      'account.logoutConfirm': 'Confirm sign out?',
      'account.logoutHint': 'An identity without a password cannot be recovered after signing out.',
      'error.usernameTaken': 'That username is already taken.',
      'error.invalidUsername': 'Usernames need 2–32 characters and no whitespace.',
      'error.weakPassword': 'Passwords need at least 8 characters.',
      'error.badCredentials': 'Wrong username or password.',
      'error.rateLimited': 'Too many attempts. Try again later.',
      'error.invalidName': 'A display name is required.',
      'error.alreadyCredentialed': 'This identity already has account credentials.',
      'error.noCredentials': 'This identity has no password yet.',
      'bar.online': '{count} online',
      'bar.collaborators': '{count} in this session',
      'bar.typing': '{names} typing…',
      'members.title': 'Session members',
      'members.open': 'View session members',
      'members.close': 'Close',
      'members.you': 'you',
      'members.typing': 'Typing…',
      'members.subtitle': '{count} people in this Session',
      'members.subtitle.one': '{count} person in this Session',
      'members.empty': 'No participants are recorded for this Session yet.',
      'presence.offline': 'Offline',
      'header.participants': 'Session participants',
      'role.creator': 'Creator',
      'presence.online': 'Online',
      'sidebar.creator': 'Created by {name}',
      'window.offline': 'Collaboration state unavailable',
    }

    /* ------------------------------------------------------------------ */
    /* Store                                                               */
    /* ------------------------------------------------------------------ */

    const initialSnapshot = {
      status: 'boot',
      revision: 0,
      me: null,
      users: [],
      sessions: {},
      authors: {},
      typing: [],
      onlineCount: 0,
      sessionId: undefined,
      editorOpen: false,
      membersOpen: null,
      dismissed: false,
      lastError: undefined,
    }

    let snapshot = initialSnapshot
    const listeners = new Set()

    function publish(patch) {
      snapshot = { ...snapshot, ...patch, revision: snapshot.revision + 1 }
      for (const listener of listeners) listener()
    }

    const store = {
      get: () => snapshot,
      set: patch => publish(patch),
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }

    /**
     * Subscribe one component to the collaboration store.
     * @param selector - optional projection of the snapshot.
     * @returns projected snapshot.
     */
    function useCollab(selector) {
      const [, force] = React.useState(0)
      React.useEffect(() => store.subscribe(() => force(value => value + 1)), [])
      const current = store.get()
      return selector === undefined ? current : selector(current)
    }

    /* ------------------------------------------------------------------ */
    /* Identity and RPC                                                    */
    /* ------------------------------------------------------------------ */

    function readIdentity() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw === null) return null
        const parsed = JSON.parse(raw)
        if (typeof parsed?.userId !== 'string' || typeof parsed?.token !== 'string') return null
        return parsed
      } catch {
        return null
      }
    }

    function writeIdentity(identity) {
      try {
        if (identity === null) localStorage.removeItem(STORAGE_KEY)
        else localStorage.setItem(STORAGE_KEY, JSON.stringify(identity))
      } catch {}
    }

    async function rpc(op, payload, token) {
      const identity = readIdentity()
      const body = JSON.stringify({
        op,
        payload: payload ?? {},
        ...(typeof token === 'string' ? { token } : identity === null ? {} : { token: identity.token }),
      })
      const response = await fetch(RPC_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body,
        cache: 'no-store',
      })
      let data = null
      try {
        data = await response.json()
      } catch {}
      if (!response.ok) {
        const error = new Error(typeof data?.error === 'string' ? data.error : `http-${response.status}`)
        error.status = response.status
        error.code = data?.error
        throw error
      }
      return data
    }

    let refreshing = false
    let refreshAgain = false

    async function refresh() {
      if (refreshing) {
        refreshAgain = true
        return
      }
      refreshing = true
      try {
        const identity = readIdentity()
        if (identity === null) {
          publish({ status: 'anonymous', me: null, users: [], sessions: {}, authors: {}, onlineCount: 0 })
          return
        }
        const sessionId = store.get().sessionId
        const data = await rpc('state', sessionId === undefined ? {} : { sessionId })
        publish({
          status: 'ready',
          me: data.me,
          users: Array.isArray(data.users) ? data.users : [],
          sessions: typeof data.sessions === 'object' && data.sessions !== null ? data.sessions : {},
          authors: typeof data.authors === 'object' && data.authors !== null ? data.authors : {},
          typing: Array.isArray(data.typing) ? data.typing : [],
          onlineCount: Number.isFinite(data.onlineCount) ? data.onlineCount : 0,
          lastError: undefined,
        })
      } catch (error) {
        if (error?.status === 401) {
          writeIdentity(null)
          publish({ status: 'anonymous', me: null, lastError: undefined })
        } else {
          publish({ status: store.get().me === null ? 'offline' : 'ready', lastError: String(error?.message ?? error) })
        }
      } finally {
        refreshing = false
        if (refreshAgain) {
          refreshAgain = false
          void refresh()
        }
      }
    }

    function refreshSoon() {
      void refresh()
      setTimeout(() => void refresh(), 1200)
      setTimeout(() => void refresh(), 3500)
    }

    function startPolling() {
      const timer = setInterval(() => {
        if (!document.hidden) void refresh()
      }, 2500)
      const onVisibility = () => {
        if (!document.hidden) void refresh()
      }
      document.addEventListener('visibilitychange', onVisibility)
      return () => {
        clearInterval(timer)
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }

    function userById(snap, id) {
      return snap.users.find(user => user.id === id)
    }

    /**
     * Install this bundle's stylesheet and return its remover.
     * @param css - stylesheet text; every selector is prefixed with `dsh-muc-`.
     * @returns disposer removing the style element.
     */
    function installStyles(css) {
      const element = document.createElement('style')
      element.setAttribute('data-dsh-multiuser-collab', '')
      element.textContent = css
      document.head.appendChild(element)
      return () => element.remove()
    }

    /* ------------------------------------------------------------------ */
    /* Shared components                                                   */
    /* ------------------------------------------------------------------ */

    function Avatar({ user, size = 18, title, className }) {
      return h(
        'span',
        {
          className: `dsh-muc-avatar${className === undefined ? '' : ` ${className}`}`,
          title,
          style: {
            width: size,
            height: size,
            background: user?.color ?? PALETTE[0],
            fontSize: Math.max(9, Math.round(size * 0.56)),
          },
          'aria-hidden': title === undefined ? true : undefined,
        },
        user?.avatar ?? '🦊',
      )
    }

    function SessionParticipants({ sessionId, t }) {
      const snap = useCollab()
      const record = snap.sessions[sessionId]
      if (record === undefined) return null
      const ids = []
      if (record.creatorId !== null && record.creatorId !== undefined) ids.push(record.creatorId)
      for (const id of record.participantIds ?? []) {
        if (!ids.includes(id)) ids.push(id)
      }
      const resolved = ids
        .map(id => ({ id, user: userById(snap, id) }))
        .filter(entry => entry.user !== undefined)
      if (resolved.length === 0) return null
      const shown = resolved.slice(0, 4)
      return h(
        'button',
        {
          type: 'button',
          className: 'dsh-muc-stack dsh-muc-stack-button',
          'aria-label': t('members.open'),
          title: t('members.open'),
          onClick: () => store.set({ membersOpen: sessionId }),
        },
        shown.map(entry => h(Avatar, {
          key: entry.id,
          user: entry.user,
          size: 18,
          title: `${entry.user.name}${entry.id === record.creatorId ? ` · ${t('role.creator')}` : ''}${entry.user.online ? ` · ${t('presence.online')}` : ''}`,
        })),
        resolved.length > shown.length
          ? h('span', { className: 'dsh-muc-more' }, `+${resolved.length - shown.length}`)
          : null,
      )
    }

    function SessionRowCreator({ sessionId, t }) {
      const snap = useCollab()
      const record = snap.sessions[sessionId]
      if (record?.creatorId === null || record?.creatorId === undefined) return null
      const user = userById(snap, record.creatorId)
      if (user === undefined) return null
      return h(Avatar, {
        user,
        size: 15,
        title: t('sidebar.creator', { name: user.name }),
      })
    }

    function MessageAuthor({ matched, kind, t }) {
      const snap = useCollab()
      if (kind !== 'user') return null
      const userId = matched?.rpcId === undefined ? undefined : snap.authors[matched.rpcId]
      if (userId === undefined) return null
      const user = userById(snap, userId)
      if (user === undefined) return null
      return h(
        'div',
        { className: 'dsh-muc-author', 'data-collab-author': userId },
        h(Avatar, { user, size: 16 }),
        h('span', { className: 'dsh-muc-author-name' }, user.name),
      )
    }

    function selectMessageAuthor(owner) {
      const source = owner?.source
      if (typeof source !== 'object' || source === null) return null
      // Another driver (LiveShare) owns principal-authored attribution.
      if (source.principal !== undefined) return null
      const rpcId = source.rpcId
      return typeof rpcId === 'string' && rpcId !== '' ? { rpcId } : null
    }

    /* ------------------------------------------------------------------ */
    /* Composer strip                                                      */
    /* ------------------------------------------------------------------ */

    /**
     * Shared per-Session collaboration effects: record the opener, keep the
     * observed Session current, and claim the composer's next submission.
     * @param sessionId - current Session identity.
     * @param useInput - Session input snapshot hook.
     * @returns the current input snapshot.
     */
    function useCollabSession(sessionId, useInput) {
      const me = useCollab(state => state.me)
      const input = useInput(state => state)
      const previousPhase = React.useRef(input?.phase)
      const typingMark = React.useRef({ active: false, at: 0 })

      React.useEffect(() => {
        typingMark.current = { active: false, at: 0 }
      }, [sessionId])

      React.useEffect(() => {
        if (sessionId === undefined) return
        store.set({ sessionId })
        if (me === null) return
        void rpc('openSession', { sessionId }).then(() => refreshSoon()).catch(() => {})
      }, [sessionId, me?.id])

      React.useEffect(() => {
        if (sessionId === undefined || input === undefined || me === null) return
        if (input.phase === 'sending' && previousPhase.current !== 'sending') {
          const text = typeof input.draft === 'string' ? input.draft : ''
          void rpc('claim', { sessionId, text }).then(() => refreshSoon()).catch(() => {})
        }
        previousPhase.current = input.phase
      }, [sessionId, input?.phase, input?.draft, me?.id])

      React.useEffect(() => {
        if (sessionId === undefined || me === null || input === undefined) return
        const active = input.phase === 'plain'
          && typeof input.draft === 'string' && input.draft.trim() !== ''
        const now = Date.now()
        const last = typingMark.current
        if (active) {
          if (!last.active || now - last.at > 3000) {
            typingMark.current = { active: true, at: now }
            void rpc('typing', { sessionId, active: true }).catch(() => {})
          }
        } else if (last.active) {
          typingMark.current = { active: false, at: now }
          void rpc('typing', { sessionId, active: false }).catch(() => {})
        }
      }, [sessionId, input?.phase, input?.draft, me?.id])

      return input
    }

    function IdentityChip({ me, label, onOpen, t, compact }) {
      return h(
        'button',
        {
          type: 'button',
          className: compact === true ? 'dsh-muc-chip' : 'dsh-muc-bar-id',
          onClick: onOpen,
          title: me === null ? t('bar.join') : t('bar.as', { name: me.name }),
        },
        h(Avatar, { user: me ?? { avatar: '👋', color: PALETTE[4] }, size: compact === true ? 15 : 16 }),
        h('span', { className: 'dsh-muc-chip-label' }, label),
      )
    }

    function CollabBar({ sessionId, useInput, t }) {
      const snap = useCollab()
      useCollabSession(sessionId, useInput)

      if (snap.status === 'boot' && snap.me === null) return null
      const record = sessionId === undefined ? undefined : snap.sessions[sessionId]
      const collaborators = record === undefined
        ? 0
        : new Set([record.creatorId, ...(record.participantIds ?? [])].filter(id => id !== null && id !== undefined)).size
      const typingNames = (snap.typing ?? [])
        .filter(id => id !== snap.me?.id)
        .map(id => userById(snap, id)?.name)
        .filter(name => typeof name === 'string')
      const typingLabel = typingNames.length === 0
        ? undefined
        : t('bar.typing', { names: typingNames.slice(0, 2).join(', ') })

      return h(
        'div',
        { className: 'dsh-muc-bar', 'data-collab-bar': '' },
        h(IdentityChip, {
          me: snap.me,
          label: snap.me === null ? t('bar.join') : t('bar.as', { name: snap.me.name }),
          onOpen: () => store.set({ editorOpen: true }),
          t,
          compact: false,
        }),
        h(
          'span',
          { className: 'dsh-muc-bar-meta' },
          typingLabel !== undefined
            ? h('span', { className: 'dsh-muc-typing' }, h('span', { className: 'dsh-muc-typing-dot' }), typingLabel)
            : collaborators > 0
              ? h('span', null, t('bar.collaborators', { count: collaborators }))
              : null,
          h(
            'span',
            { title: snap.lastError === undefined ? undefined : t('window.offline') },
            snap.onlineCount > 0 ? h('span', { className: 'dsh-muc-dot' }) : null,
            t('bar.online', { count: snap.onlineCount }),
          ),
        ),
      )
    }

    /**
     * Compact identity chip in the New Session row, so a member joins the
     * collaboration layer before the first message. It only records
     * participation: the author of the first message becomes the creator.
     */
    function HeroIdentityChip({ sessionId, useInput, t }) {
      const snap = useCollab()
      useCollabSession(sessionId, useInput)
      if (snap.status === 'boot' && snap.me === null) return null
      return h(
        'span',
        { className: 'dsh-muc-hero-chip', 'data-collab-hero-chip': '' },
        h(IdentityChip, {
          me: snap.me,
          label: snap.me === null ? t('bar.join') : snap.me.name,
          onOpen: () => store.set({ editorOpen: true }),
          t,
          compact: true,
        }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Identity dialog                                                     */
    /* ------------------------------------------------------------------ */

    /** Error codes the Host account endpoints return. */
    const AUTH_ERROR_KEYS = {
      'username-taken': 'error.usernameTaken',
      'invalid-username': 'error.invalidUsername',
      'weak-password': 'error.weakPassword',
      'bad-credentials': 'error.badCredentials',
      'too-many-attempts': 'error.rateLimited',
      'invalid-name': 'error.invalidName',
      'already-credentialed': 'error.alreadyCredentialed',
      'no-credentials': 'error.noCredentials',
    }

    function IdentityDialog({ t }) {
      const snap = useCollab()
      const me = snap.me
      const editing = me !== null
      const open = snap.editorOpen || (snap.status === 'anonymous' && !snap.dismissed)
      const [mode, setMode] = React.useState('login')
      const [username, setUsername] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [name, setName] = React.useState('')
      const [avatar, setAvatar] = React.useState(EMOJIS[0])
      const [color, setColor] = React.useState(PALETTE[0])
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [initialized, setInitialized] = React.useState(false)
      const [confirmLeave, setConfirmLeave] = React.useState(false)
      const [accountForm, setAccountForm] = React.useState(null)
      const [accountUsername, setAccountUsername] = React.useState('')
      const [accountPassword, setAccountPassword] = React.useState('')
      const [currentPassword, setCurrentPassword] = React.useState('')
      const [newPassword, setNewPassword] = React.useState('')

      React.useEffect(() => {
        if (!open) return
        setError('')
        setNotice('')
        setConfirmLeave(false)
        setAccountForm(null)
        setAccountUsername('')
        setAccountPassword('')
        setCurrentPassword('')
        setNewPassword('')
        if (me !== null) {
          setName(me.name)
          setAvatar(me.avatar)
          setColor(me.color)
          setPassword('')
        } else {
          setMode('login')
          setUsername('')
          setPassword('')
          setName('')
          if (!initialized) {
            setAvatar(EMOJIS[Math.floor(Math.random() * EMOJIS.length)])
            setColor(PALETTE[Math.floor(Math.random() * PALETTE.length)])
            setInitialized(true)
          }
        }
      }, [open, me?.id])

      React.useEffect(() => {
        if (!open || !editing) return
        const onKey = event => {
          if (event.key === 'Escape') store.set({ editorOpen: false })
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open, editing])

      if (!open) return null

      const close = () => {
        if (editing) store.set({ editorOpen: false })
        else store.set({ dismissed: true })
      }

      const fail = (err, fallback) => {
        setError(t(AUTH_ERROR_KEYS[err?.code] ?? fallback))
      }

      const acceptSession = data => {
        writeIdentity({ userId: data.user.id, token: data.token })
        publish({
          status: 'ready',
          me: data.user,
          editorOpen: false,
          dismissed: true,
        })
      }

      const submit = async () => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          if (editing) {
            const trimmed = name.trim()
            if (trimmed === '') {
              setError(t('error.invalidName'))
              return
            }
            const data = await rpc('updateProfile', { name: trimmed, avatar, color })
            publish({ me: data.user, editorOpen: false })
            await refresh()
            refreshSoon()
            return
          }
          if (mode === 'login') {
            if (username.trim() === '' || password === '') {
              setError(t('error.badCredentials'))
              return
            }
            const data = await rpc('login', { username: username.trim(), password })
            acceptSession(data)
            await refresh()
            refreshSoon()
            return
          }
          if (username.trim() === '' || password === '') {
            setError(t('error.badCredentials'))
            return
          }
          const data = await rpc('register', {
            username: username.trim(),
            password,
            name: name.trim() === '' ? username.trim() : name.trim(),
            avatar,
            color,
          })
          acceptSession(data)
          await refresh()
          refreshSoon()
        } catch (err) {
          fail(err, editing ? 'editor.error' : 'join.error')
        } finally {
          setBusy(false)
        }
      }

      const saveCredentials = async () => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const data = await rpc('setCredentials', {
            username: accountUsername.trim(),
            password: accountPassword,
          })
          publish({ me: data.user })
          setAccountForm(null)
          setAccountUsername('')
          setAccountPassword('')
          setNotice(t('account.saved'))
          await refresh()
          refreshSoon()
        } catch (err) {
          fail(err, 'editor.error')
        } finally {
          setBusy(false)
        }
      }

      const changePassword = async () => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const data = await rpc('changePassword', {
            currentPassword,
            newPassword,
          })
          publish({ me: data.user })
          setAccountForm(null)
          setCurrentPassword('')
          setNewPassword('')
          setNotice(t('account.saved'))
          await refresh()
          refreshSoon()
        } catch (err) {
          fail(err, 'editor.error')
        } finally {
          setBusy(false)
        }
      }

      const logout = async () => {
        if (!confirmLeave) {
          setConfirmLeave(true)
          return
        }
        setBusy(true)
        setError('')
        try {
          await rpc('logout')
        } catch {}
        writeIdentity(null)
        publish({
          status: 'anonymous',
          me: null,
          users: [],
          sessions: {},
          authors: {},
          typing: [],
          membersOpen: null,
          editorOpen: false,
          dismissed: true,
          onlineCount: 0,
        })
        setBusy(false)
        await refresh()
      }

      const tabs = editing
        ? null
        : h(
            'div',
            { className: 'dsh-muc-tabs', role: 'tablist' },
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'dsh-muc-tab',
              'aria-selected': mode === 'login',
              onClick: () => { setMode('login'); setError('') },
            }, t('auth.loginTab')),
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'dsh-muc-tab',
              'aria-selected': mode === 'register',
              onClick: () => { setMode('register'); setError('') },
            }, t('auth.registerTab')),
          )

      const usernameField = h(
        'label',
        { className: 'dsh-muc-field' },
        h('span', { className: 'dsh-muc-label' }, t('auth.username')),
        h('input', {
          className: 'dsh-muc-input',
          value: username,
          maxLength: 32,
          autoComplete: 'username',
          autoFocus: true,
          placeholder: t('auth.usernamePlaceholder'),
          onChange: event => setUsername(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void submit()
          },
        }),
      )

      const passwordField = h(
        'label',
        { className: 'dsh-muc-field' },
        h('span', { className: 'dsh-muc-label' }, t('auth.password')),
        h('input', {
          className: 'dsh-muc-input',
          type: 'password',
          value: password,
          maxLength: 128,
          autoComplete: mode === 'register' ? 'new-password' : 'current-password',
          placeholder: t('auth.passwordPlaceholder'),
          onChange: event => setPassword(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void submit()
          },
        }),
      )

      const nameField = h(
        'label',
        { className: 'dsh-muc-field' },
        h('span', { className: 'dsh-muc-label' }, t('auth.name')),
        h('input', {
          className: 'dsh-muc-input',
          value: name,
          maxLength: 32,
          placeholder: t('auth.namePlaceholder'),
          onChange: event => setName(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void submit()
          },
        }),
      )

      const avatarField = h(
        'div',
        { className: 'dsh-muc-field' },
        h('span', { className: 'dsh-muc-label' }, t('join.avatar')),
        h(
          'div',
          { className: 'dsh-muc-emoji-grid' },
          EMOJIS.map(glyph => h(
            'button',
            {
              key: glyph,
              type: 'button',
              className: 'dsh-muc-emoji',
              'aria-pressed': glyph === avatar,
              onClick: () => setAvatar(glyph),
            },
            glyph,
          )),
        ),
      )

      const colorField = h(
        'div',
        { className: 'dsh-muc-field' },
        h('span', { className: 'dsh-muc-label' }, t('join.color')),
        h(
          'div',
          { className: 'dsh-muc-colors' },
          PALETTE.map(swatch => h('button', {
            key: swatch,
            type: 'button',
            className: 'dsh-muc-color',
            'aria-pressed': swatch === color,
            'aria-label': swatch,
            style: { background: swatch },
            onClick: () => setColor(swatch),
          })),
        ),
      )

      const accountBox = me === null
        ? null
        : h(
            'div',
            { className: 'dsh-muc-account-box' },
            h(
              'div',
              { className: 'dsh-muc-account-line' },
              h(
                'strong',
                null,
                me.username === null
                  ? t('account.noUsername')
                  : t('account.username', { username: me.username }),
              ),
              h('span', null, me.hasPassword ? t('account.hasPassword') : ''),
            ),
            me.hasPassword
              ? h('p', { className: 'dsh-muc-hint' }, t('account.changeHint'))
              : h('p', { className: 'dsh-muc-hint' }, t('account.setHint')),
            accountForm === null
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-muc-button',
                    onClick: () => {
                      setAccountForm(me.hasPassword ? 'password' : 'credentials')
                      setError('')
                      setNotice('')
                    },
                  },
                  t(me.hasPassword ? 'account.change' : 'account.set'),
                )
              : null,
            accountForm === 'credentials'
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'label',
                    { className: 'dsh-muc-field' },
                    h('span', { className: 'dsh-muc-label' }, t('auth.username')),
                    h('input', {
                      className: 'dsh-muc-input',
                      value: accountUsername,
                      maxLength: 32,
                      autoComplete: 'username',
                      placeholder: t('auth.usernamePlaceholder'),
                      onChange: event => setAccountUsername(event.target.value),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-muc-field' },
                    h('span', { className: 'dsh-muc-label' }, t('auth.password')),
                    h('input', {
                      className: 'dsh-muc-input',
                      type: 'password',
                      value: accountPassword,
                      maxLength: 128,
                      autoComplete: 'new-password',
                      placeholder: t('auth.passwordPlaceholder'),
                      onChange: event => setAccountPassword(event.target.value),
                    }),
                  ),
                  h(
                    'div',
                    { className: 'dsh-muc-actions' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-muc-button primary',
                      disabled: busy,
                      onClick: () => void saveCredentials(),
                    }, t('account.save')),
                  ),
                )
              : null,
            accountForm === 'password'
              ? h(
                  React.Fragment,
                  null,
                  h(
                    'label',
                    { className: 'dsh-muc-field' },
                    h('span', { className: 'dsh-muc-label' }, t('account.currentPassword')),
                    h('input', {
                      className: 'dsh-muc-input',
                      type: 'password',
                      value: currentPassword,
                      maxLength: 128,
                      autoComplete: 'current-password',
                      onChange: event => setCurrentPassword(event.target.value),
                    }),
                  ),
                  h(
                    'label',
                    { className: 'dsh-muc-field' },
                    h('span', { className: 'dsh-muc-label' }, t('account.newPassword')),
                    h('input', {
                      className: 'dsh-muc-input',
                      type: 'password',
                      value: newPassword,
                      maxLength: 128,
                      autoComplete: 'new-password',
                      onChange: event => setNewPassword(event.target.value),
                    }),
                  ),
                  h(
                    'div',
                    { className: 'dsh-muc-actions' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-muc-button primary',
                      disabled: busy,
                      onClick: () => void changePassword(),
                    }, t('account.save')),
                  ),
                )
              : null,
          )

      return h(
        'div',
        { className: 'dsh-muc-scrim', role: 'presentation', onMouseDown: event => { if (event.target === event.currentTarget) close() } },
        h(
          'div',
          { className: 'dsh-muc-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t(editing ? 'account.title' : mode === 'login' ? 'auth.loginTitle' : 'auth.registerTitle') },
          h('h2', { className: 'dsh-muc-title' }, t(editing ? 'account.title' : mode === 'login' ? 'auth.loginTitle' : 'auth.registerTitle')),
          editing ? null : h('p', { className: 'dsh-muc-hint' }, t('auth.hint')),
          tabs,
          editing
            ? h(
                React.Fragment,
                null,
                accountBox,
                nameField,
                avatarField,
                colorField,
              )
            : mode === 'login'
              ? h(React.Fragment, null, usernameField, passwordField)
              : h(
                  React.Fragment,
                  null,
                  usernameField,
                  nameField,
                  passwordField,
                  avatarField,
                  colorField,
                ),
          notice === '' ? null : h('p', { className: 'dsh-muc-notice' }, notice),
          error === '' ? null : h('p', { className: 'dsh-muc-error' }, error),
          h(
            'div',
            { className: 'dsh-muc-actions' },
            editing
              ? h('button', {
                  type: 'button',
                  className: 'dsh-muc-button danger',
                  onClick: () => void logout(),
                  disabled: busy,
                  style: { marginRight: 'auto' },
                  title: me?.hasPassword ? undefined : t('account.logoutHint'),
                }, t(confirmLeave ? 'account.logoutConfirm' : 'account.logout'))
              : null,
            h('button', { type: 'button', className: 'dsh-muc-button', onClick: close, disabled: busy }, t(editing ? 'editor.cancel' : 'join.later')),
            h(
              'button',
              { type: 'button', className: 'dsh-muc-button primary', onClick: () => void submit(), disabled: busy },
              t(busy ? (editing ? 'editor.saving' : 'auth.busy') : editing ? 'editor.save' : mode === 'login' ? 'auth.login' : 'auth.register'),
            ),
          ),
        ),
      )
    }

    /**
     * Session member list opened from the header avatar stack: creator,
     * participants, who is online, and who is typing right now.
     */
    function MemberPanel({ t }) {
      const snap = useCollab()
      const sessionId = snap.membersOpen
      const record = sessionId === null || sessionId === undefined ? undefined : snap.sessions[sessionId]
      const open = record !== undefined

      React.useEffect(() => {
        if (!open) return
        const onKey = event => {
          if (event.key === 'Escape') store.set({ membersOpen: null })
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])

      if (!open) return null
      const ids = []
      if (record.creatorId !== null && record.creatorId !== undefined) ids.push(record.creatorId)
      for (const id of record.participantIds ?? []) {
        if (!ids.includes(id)) ids.push(id)
      }
      const rows = ids
        .map(id => ({ id, user: userById(snap, id) }))
        .filter(row => row.user !== undefined)
      rows.sort((left, right) => {
        if (left.id === record.creatorId) return -1
        if (right.id === record.creatorId) return 1
        if (left.user.online !== right.user.online) return left.user.online ? -1 : 1
        return left.user.name.localeCompare(right.user.name)
      })
      const typingSet = new Set(snap.typing ?? [])
      const close = () => store.set({ membersOpen: null })

      return h(
        'div',
        {
          className: 'dsh-muc-scrim',
          role: 'presentation',
          onMouseDown: event => { if (event.target === event.currentTarget) close() },
        },
        h(
          'div',
          { className: 'dsh-muc-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('members.title') },
          h('h2', { className: 'dsh-muc-title' }, t('members.title')),
          h('p', { className: 'dsh-muc-hint' }, t(rows.length === 1 ? 'members.subtitle.one' : 'members.subtitle', { count: rows.length })),
          rows.length === 0
            ? h('p', { className: 'dsh-muc-hint' }, t('members.empty'))
            : h(
                'div',
                { className: 'dsh-muc-members' },
                rows.map(row => h(
                  'div',
                  { key: row.id, className: 'dsh-muc-member', 'data-collab-member': row.id },
                  h(Avatar, { user: row.user, size: 28 }),
                  h(
                    'span',
                    { className: 'dsh-muc-member-name' },
                    row.user.name,
                    row.id === snap.me?.id
                      ? h('span', { className: 'dsh-muc-member-you' }, ` (${t('members.you')})`)
                      : null,
                  ),
                  row.id === record.creatorId
                    ? h('span', { className: 'dsh-muc-member-tag' }, t('role.creator'))
                    : null,
                  typingSet.has(row.id)
                    ? h('span', { className: 'dsh-muc-member-state' }, h('span', { className: 'dsh-muc-typing-dot' }), t('members.typing'))
                    : h(
                        'span',
                        { className: `dsh-muc-member-state${row.user.online ? '' : ' offline'}` },
                        row.user.online ? t('presence.online') : t('presence.offline'),
                      ),
                )),
              ),
          h(
            'div',
            { className: 'dsh-muc-actions' },
            h('button', { type: 'button', className: 'dsh-muc-button', onClick: close }, t('members.close')),
          ),
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Plugin                                                              */
    /* ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'multiuser-collab: dictionaries')
        ctx.effect(() => installStyles(CSS), 'multiuser-collab: styles')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'multiuser-collab-identity',
          order: 5,
          locale: NS,
        }, IdentityDialog))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'multiuser-collab-members',
          order: 6,
          locale: NS,
        }, MemberPanel))

        ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'multiuser-collab-identity',
          order: 0,
          locale: NS,
        }, HeroIdentityChip))

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'multiuser-collab-bar',
          order: 0,
          locale: NS,
        }, CollabBar))

        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'multiuser-collab-participants',
          order: 0,
          locale: NS,
        }, SessionParticipants))

        ctx.slots.inject('sidebar.session.row.leading', () => ctx.slots.register({
          name: 'sidebar.session.row.leading',
          id: 'multiuser-collab-creator',
          order: 0,
          locale: NS,
        }, SessionRowCreator))

        ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
          name: 'conversation.chat.user.before',
          locale: NS,
          select: selectMessageAuthor,
        }, MessageAuthor))

        ctx.effect(() => {
          if (readIdentity() === null) {
            publish({ status: 'anonymous' })
          } else {
            void refresh()
          }
          return startPolling()
        }, 'multiuser-collab: polling')
      },
    }
  },
})
