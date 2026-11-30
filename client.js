/**
 * Browser half of the multi-user collaboration bundle.
 *
 * The account credential is an HttpOnly cookie, so this half never reads or
 * stores one: every request is authenticated by the browser, and a 401 only
 * means "no collaboration account is signed in". The Client renders the
 * sign-in/edit dialog, the "chatting as" strip under the composer, the creator
 * and participant stack in the Session header, a creator mark on idle Session
 * rows, and the author line above each attributed user message. Attribution is
 * computed on the Host; this half only submits a claim when a draft leaves the
 * composer.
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
.dsh-muc-bar { display:flex; align-items:center; justify-content:flex-start; gap:8px; padding:2px 2px 0; min-height:22px; font-size:12px; color:var(--dsw-alias-label-secondary); }
/* Pin the identity chip to the far left of the composer status row, aligned
   with the composer card, while the host keeps its status pills centered.
   Narrow viewports go back to an inline chip so nothing can overlap. */
.dsh-muc-bar { position:absolute; left:calc(50% - var(--dsh-composer-card-max-width, 100%) / 2 + var(--dsh-composer-side-clearance, 0px)); bottom:4px; }
@media (max-width: 760px) { .dsh-muc-bar { position:static; } }
.dsh-muc-bar-id { display:inline-flex; align-items:center; gap:6px; background:none; border:0; padding:0; color:inherit; font:inherit; cursor:pointer; border-radius:6px; }
.dsh-muc-bar-id:hover { color:var(--dsw-alias-label-primary); }
.dsh-muc-chip { display:inline-flex; align-items:center; gap:6px; height:24px; padding:0 8px 0 4px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; cursor:pointer; white-space:nowrap; }
.dsh-muc-chip:hover { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.dsh-muc-chip-label { max-width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-hero-chip { display:inline-flex; align-items:center; }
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
.dsh-muc-invite { display:flex; flex-direction:column; gap:8px; }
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
.dsh-muc-typing-dot { width:6px; height:6px; border-radius:50%; background:var(--dsw-alias-brand-primary); display:inline-block; margin-right:5px; flex:none; animation:dsh-muc-pulse 1.2s ease-in-out infinite; }
@keyframes dsh-muc-pulse { 0%,100%{opacity:.35} 50%{opacity:1} }
/* Sidebar person filter: rows the plugin hides. The attribute is the whole
   contract with the row markup, so nothing else needs to match. */
[data-muc-hidden] { display:none !important; }
.dsh-muc-dir { width:min(520px, 100%); }
.dsh-muc-dir-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; }
.dsh-muc-dir-sub { font-size:12px; color:var(--dsw-alias-label-secondary); margin:2px 0 0; }
.dsh-muc-filterbar { display:flex; align-items:center; gap:8px; padding:8px 10px; border-radius:10px; background:var(--dsw-alias-bg-layer-1); border:1px solid var(--dsw-alias-border-l1); font-size:12px; }
.dsh-muc-filterbar-text { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-dir-list { display:flex; flex-direction:column; gap:2px; max-height:min(420px, 60vh); overflow:auto; margin:0 -4px; padding:0 4px; }
.dsh-muc-dir-row { display:flex; flex-direction:column; gap:6px; padding:8px 6px; border-radius:10px; }
.dsh-muc-dir-row:hover { background:var(--dsw-alias-bg-layer-1); }
.dsh-muc-dir-line { display:flex; align-items:center; gap:10px; min-width:0; }
.dsh-muc-dir-name { display:flex; align-items:center; gap:6px; min-width:0; flex:1; font-size:13px; }
.dsh-muc-dir-name span:first-child { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-dir-counts { font-size:11px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
.dsh-muc-dir-actions { display:flex; flex-wrap:wrap; gap:6px; }
.dsh-muc-mini { min-height:26px; padding:0 9px; border-radius:7px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-secondary); font:inherit; font-size:11px; cursor:pointer; white-space:nowrap; }
.dsh-muc-mini:hover { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.dsh-muc-mini.active { color:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); }
.dsh-muc-dir-sessions { display:flex; flex-direction:column; gap:2px; padding:2px 0 4px 26px; }
.dsh-muc-dir-session { display:flex; align-items:center; gap:8px; width:100%; text-align:left; padding:5px 6px; border:0; border-radius:7px; background:none; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; cursor:pointer; }
.dsh-muc-dir-session:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-1); }
.dsh-muc-dir-session-title { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-dir-session-tag { font-size:10px; opacity:.7; white-space:nowrap; }
.dsh-muc-foot-btn { display:inline-flex; align-items:center; gap:6px; height:32px; padding:0 8px; border:0; border-radius:8px; background:none; color:var(--dsw-alias-label-secondary); font:inherit; font-size:12px; cursor:pointer; }
.dsh-muc-foot-btn:hover { color:var(--dsw-alias-label-primary); background:var(--dsw-alias-bg-layer-1); }
.dsh-muc-foot-btn.active { color:var(--dsw-alias-brand-primary); }
.dsh-muc-foot-label { max-width:110px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-muc-foot-dot { width:6px; height:6px; border-radius:50%; background:var(--dsw-alias-brand-primary); flex:none; }
`

    const zh = {
      'join.title': '加入协作空间',
      'join.hint': '这个实例由多人共享。填写昵称并挑一个头像，同事就能在会话里认出你。身份只保存在你的浏览器和这台实例上。',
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
      'editor.required': '昵称不能为空。',
      'editor.error': '保存失败，请重试。',
      'bar.as': '以 {name} 发言',
      'bar.join': '未登录，点击登录',
      'auth.loginTitle': '登录协作空间',
      'auth.registerTitle': '注册协作账号',
      'auth.hint': '账号是进入这个实例的第二种方式；已经打开访问令牌链接的浏览器不需要登录也能使用。',
      'auth.loginTab': '登录',
      'auth.registerTab': '注册',
      'auth.username': '用户名',
      'auth.usernamePlaceholder': '用于登录，2–32 个字符',
      'auth.password': '密码',
      'auth.passwordPlaceholder': '至少 8 位',
      'auth.login': '登录',
      'auth.register': '注册',
      'auth.busy': '请稍候…',
      'auth.code': '邀请码',
      'auth.codePlaceholder': '向管理员索取邀请码',
      'auth.firstSetup': '首次使用请打开 {path} 创建第一个账号。',
      'auth.openHint': '注册即创建账号，无需邀请码。',
      'account.title': '账号与身份',
      'account.username': '用户名：{username}',
      'account.change': '修改密码',
      'account.changeHint': '修改密码会让其他设备上的登录失效。',
      'account.currentPassword': '当前密码',
      'account.newPassword': '新密码',
      'account.save': '保存',
      'account.saved': '已保存。',
      'account.invite': '邀请同事',
      'account.inviteCreating': '生成中…',
      'account.inviteHint': '邀请码 {code}（一次性，7 天有效）。对方打开 {path} 填入即可：',
      'account.inviteCopy': '复制链接',
      'account.inviteCopied': '已复制。',
      'account.inviteLinkHint': '也可以直接发链接；从聊天软件点开若被浏览器拦截，复制链接粘贴到地址栏即可。',
      'account.logout': '退出登录',
      'account.logoutConfirm': '确认退出？',
      'error.usernameTaken': '这个用户名已被使用。',
      'error.invalidUsername': '用户名需要 2–32 个字符，且不能包含空白。',
      'error.weakPassword': '密码至少需要 8 位。',
      'error.badCredentials': '用户名或密码不正确。',
      'error.rateLimited': '尝试次数过多，请稍后再试。',
      'error.inviteInvalid': '邀请码无效或已过期。',
      'error.setupInvalid': '首次设置码不正确。',
      'error.noAccount': '还没有登录协作账号。',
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
      'dir.title': '成员',
      'dir.open': '查看成员目录',
      'dir.subtitle': '{total} 位成员 · {online} 人在线',
      'dir.created': '创建 {count}',
      'dir.joined': '参与 {count}',
      'dir.showCreated': '只看 TA 创建的',
      'dir.showJoined': '只看 TA 参与的',
      'dir.sessions': '会话',
      'dir.noSessions': '还没有记录到归属的会话。',
      'dir.filtering': '正在只看 {name} 的会话',
      'dir.filterCreated': 'TA 创建的',
      'dir.filterJoined': 'TA 参与的',
      'dir.clear': '清除筛选',
      'dir.hint': '筛选只作用于已记录归属的会话；点会话可打开。',
      'dir.close': '关闭',
      'dir.you': '我',
      'dir.online': '在线',
      'dir.offline': '离线',
    }

    const en = {
      'join.title': 'Join the shared workspace',
      'join.hint': 'This instance is shared. Pick a display name and an avatar so teammates can recognize you in a Session. Your identity stays in this browser and on this instance.',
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
      'editor.required': 'A display name is required.',
      'editor.error': 'Could not save. Try again.',
      'bar.as': 'Chatting as {name}',
      'bar.join': 'Sign in to the shared workspace',
      'auth.loginTitle': 'Sign in to the shared workspace',
      'auth.registerTitle': 'Create a collaboration account',
      'auth.hint': 'An account is the second way into this instance; a browser opened with the access-token link needs no sign-in.',
      'auth.loginTab': 'Sign in',
      'auth.registerTab': 'Register',
      'auth.username': 'Username',
      'auth.usernamePlaceholder': 'Used to sign in, 2–32 characters',
      'auth.password': 'Password',
      'auth.passwordPlaceholder': 'At least 8 characters',
      'auth.login': 'Sign in',
      'auth.register': 'Create account',
      'auth.busy': 'Working…',
      'auth.code': 'Invite code',
      'auth.codePlaceholder': 'Ask an admin for an invite code',
      'auth.firstSetup': 'First use? Open {path} to create the first account.',
      'auth.openHint': 'Anyone who can reach this instance can create an account.',
      'account.title': 'Account and identity',
      'account.username': 'Username: {username}',
      'account.change': 'Change password',
      'account.changeHint': 'Changing the password signs out your other devices.',
      'account.currentPassword': 'Current password',
      'account.newPassword': 'New password',
      'account.save': 'Save',
      'account.saved': 'Saved.',
      'account.invite': 'Invite a teammate',
      'account.inviteCreating': 'Creating…',
      'account.inviteHint': 'Invite code {code} (single use, valid for 7 days). The teammate opens {path} and enters it:',
      'account.inviteCopy': 'Copy link',
      'account.inviteCopied': 'Copied.',
      'account.inviteLinkHint': 'You can also send the link; if the browser blocks it when opened from a chat app, paste it into the address bar.',
      'account.logout': 'Sign out',
      'account.logoutConfirm': 'Confirm sign out?',
      'error.usernameTaken': 'That username is already taken.',
      'error.invalidUsername': 'Usernames need 2–32 characters and no whitespace.',
      'error.weakPassword': 'Passwords need at least 8 characters.',
      'error.badCredentials': 'Wrong username or password.',
      'error.rateLimited': 'Too many attempts. Try again later.',
      'error.inviteInvalid': 'The invite code is invalid or expired.',
      'error.setupInvalid': 'The setup code is incorrect.',
      'error.noAccount': 'No collaboration account is signed in.',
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
      'dir.title': 'People',
      'dir.open': 'Open the member directory',
      'dir.subtitle': '{total} members · {online} online',
      'dir.created': 'Created {count}',
      'dir.joined': 'Joined {count}',
      'dir.showCreated': 'Only sessions they created',
      'dir.showJoined': 'Only sessions they joined',
      'dir.sessions': 'Sessions',
      'dir.noSessions': 'No attributed Session yet.',
      'dir.filtering': 'Showing only {name}’s sessions',
      'dir.filterCreated': 'created by them',
      'dir.filterJoined': 'joined by them',
      'dir.clear': 'Clear filter',
      'dir.hint': 'The filter covers attributed Sessions; open one from the list.',
      'dir.close': 'Close',
      'dir.you': 'you',
      'dir.online': 'Online',
      'dir.offline': 'Offline',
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
      registrationOpen: false,
      sessionId: undefined,
      editorOpen: false,
      membersOpen: null,
      directoryOpen: false,
      sessionFilter: null,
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

    /**
     * The account identity is an HttpOnly cookie the Host sets; the page never
     * reads or stores a credential. A 401 here means "no account signed in",
     * which is different from "not admitted to the instance".
     */
    async function rpc(op, payload) {
      const response = await fetch(RPC_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, payload: payload ?? {} }),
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
        error.registrationOpen = data?.registrationOpen === true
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
          registrationOpen: data.registrationOpen === true,
          lastError: undefined,
        })
      } catch (error) {
        if (error?.status === 401) {
          publish({
            status: 'anonymous',
            me: null,
            users: [],
            sessions: {},
            authors: {},
            typing: [],
            onlineCount: 0,
            registrationOpen: error.registrationOpen === true,
            lastError: undefined,
          })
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
      // A browser with only the launch token has no account identity; polling
      // would answer 401 forever and clutter the console.
      if (store.get().status === 'anonymous') return
      void refresh()
      setTimeout(() => void refresh(), 1200)
      setTimeout(() => void refresh(), 3500)
    }

    function startPolling() {
      const tick = () => {
        if (document.hidden || store.get().status === 'anonymous') return
        void refresh()
      }
      const timer = setInterval(tick, 2500)
      const onVisibility = () => {
        if (!document.hidden) tick()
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
          title: `${entry.user.username}${entry.id === record.creatorId ? ` · ${t('role.creator')}` : ''}${entry.user.online ? ` · ${t('presence.online')}` : ''}`,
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
        title: t('sidebar.creator', { name: user.username }),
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
        h('span', { className: 'dsh-muc-author-name' }, user.username),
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
     * Shared per-Session collaboration effects: keep the observed Session
     * current, claim the composer's next submission, and report typing.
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
        if (me !== null) refreshSoon()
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
          title: me === null ? t('bar.join') : t('bar.as', { name: me.username }),
        },
        h(Avatar, { user: me ?? { avatar: '👋', color: PALETTE[4] }, size: compact === true ? 15 : 16 }),
        h('span', { className: 'dsh-muc-chip-label' }, label),
      )
    }

    function CollabBar({ sessionId, useInput, t }) {
      const snap = useCollab()
      useCollabSession(sessionId, useInput)

      if (snap.status === 'boot' && snap.me === null) return null
      return h(
        'div',
        { className: 'dsh-muc-bar', 'data-collab-bar': '' },
        h(IdentityChip, {
          me: snap.me,
          label: snap.me === null ? t('bar.join') : snap.me.username,
          onOpen: () => store.set({ editorOpen: true }),
          t,
          compact: false,
        }),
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
          label: snap.me === null ? t('bar.join') : snap.me.username,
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
      'invite-invalid': 'error.inviteInvalid',
      'setup-invalid': 'error.setupInvalid',
      'no-account': 'error.noAccount',
    }

    function IdentityDialog({ t }) {
      const snap = useCollab()
      const me = snap.me
      const editing = me !== null
      const open = snap.editorOpen || (snap.status === 'anonymous' && !snap.dismissed)
      const [mode, setMode] = React.useState('login')
      const [username, setUsername] = React.useState('')
      const [password, setPassword] = React.useState('')
      const [avatar, setAvatar] = React.useState(EMOJIS[0])
      const [color, setColor] = React.useState(PALETTE[0])
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const [notice, setNotice] = React.useState('')
      const [initialized, setInitialized] = React.useState(false)
      const [confirmLeave, setConfirmLeave] = React.useState(false)
      const [accountForm, setAccountForm] = React.useState(null)
      const [currentPassword, setCurrentPassword] = React.useState('')
      const [newPassword, setNewPassword] = React.useState('')
      const [code, setCode] = React.useState('')
      const [inviteUrl, setInviteUrl] = React.useState(null)
      const [inviteCode, setInviteCode] = React.useState('')
      const [inviteBusy, setInviteBusy] = React.useState(false)
      const [inviteCopied, setInviteCopied] = React.useState(false)

      React.useEffect(() => {
        if (!open) return
        setError('')
        setNotice('')
        setConfirmLeave(false)
        setAccountForm(null)
        setCurrentPassword('')
        setNewPassword('')
        setInviteUrl(null)
        setInviteCode('')
        setInviteCopied(false)
        if (me === null && code === '') {
          const invited = new URLSearchParams(location.search).get('invite')
          if (invited !== null && /^[A-Z2-9]{10}$/.test(invited)) setCode(invited)
        }
        if (me !== null) {
          setAvatar(me.avatar)
          setColor(me.color)
          setPassword('')
        } else {
          setMode('login')
          setUsername('')
          setPassword('')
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
        // A join dialog opened from the chip keeps `editorOpen` set; clearing
        // only `dismissed` left it on screen and made "Later" look dead.
        store.set(editing ? { editorOpen: false } : { editorOpen: false, dismissed: true })
      }

      const fail = (err, fallback) => {
        setError(t(AUTH_ERROR_KEYS[err?.code] ?? fallback))
      }

      // The cookie is set by the Host response; the page only refreshes state.
      const acceptSession = data => {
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
            const data = await rpc('updateProfile', { avatar, color })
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
            avatar,
            color,
            code: code.trim().toUpperCase(),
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

      const createInvite = async () => {
        setInviteBusy(true)
        setError('')
        try {
          const data = await rpc('createInvite')
          setInviteUrl(typeof data?.url === 'string' ? data.url : null)
          setInviteCode(typeof data?.code === 'string' ? data.code : '')
        } catch (err) {
          fail(err, 'editor.error')
        } finally {
          setInviteBusy(false)
        }
      }

      const copyInvite = async () => {
        if (inviteUrl === null) return
        try {
          await navigator.clipboard.writeText(inviteUrl)
          setInviteCopied(true)
          setTimeout(() => setInviteCopied(false), 2000)
        } catch {}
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
        // The Host expired the account cookie and any launch-token cookie this
        // browser carried; a reload lets the gate decide where we land.
        location.assign('/')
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

      const codeField = h(
        'label',
        { className: 'dsh-muc-field' },
        h('span', { className: 'dsh-muc-label' }, t('auth.code')),
        h('input', {
          className: 'dsh-muc-input',
          value: code,
          maxLength: 32,
          autoComplete: 'one-time-code',
          placeholder: t('auth.codePlaceholder'),
          onChange: event => setCode(event.target.value.toUpperCase()),
          onKeyDown: event => {
            if (event.key === 'Enter' && !event.nativeEvent?.isComposing) void submit()
          },
        }),
      )

      const firstSetupHint = h(
        'p',
        { className: 'dsh-muc-hint' },
        t('auth.firstSetup', { path: '/multiuser-collab/login' }),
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
              h('strong', null, t('account.username', { username: me.username })),
            ),
            h('p', { className: 'dsh-muc-hint' }, t('account.changeHint')),
            accountForm === null
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-muc-button',
                    onClick: () => {
                      setAccountForm('password')
                      setError('')
                      setNotice('')
                    },
                  },
                  t('account.change'),
                )
              : null,
            snap.registrationOpen === true ? null : h(
              'div',
              { className: 'dsh-muc-invite' },
              inviteUrl === null
                ? h('button', {
                    type: 'button',
                    className: 'dsh-muc-button',
                    disabled: inviteBusy,
                    onClick: () => void createInvite(),
                  }, t(inviteBusy ? 'account.inviteCreating' : 'account.invite'))
                : h(
                    React.Fragment,
                    null,
                    h('p', { className: 'dsh-muc-hint' }, t('account.inviteHint', {
                      code: inviteCode,
                      path: '/multiuser-collab/login',
                    })),
                    h('input', {
                      className: 'dsh-muc-input',
                      readOnly: true,
                      value: inviteUrl,
                      onFocus: event => event.target.select(),
                    }),
                    h('button', {
                      type: 'button',
                      className: 'dsh-muc-button',
                      onClick: () => void copyInvite(),
                    }, t(inviteCopied ? 'account.inviteCopied' : 'account.inviteCopy')),
                    h('p', { className: 'dsh-muc-hint' }, t('account.inviteLinkHint')),
                  ),
            ),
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
                avatarField,
                colorField,
              )
            : mode === 'login'
              ? h(React.Fragment, null, usernameField, passwordField)
              : h(
                  React.Fragment,
                  null,
                  usernameField,
                  passwordField,
                  snap.registrationOpen === true ? null : codeField,
                  snap.registrationOpen === true
                    ? h('p', { className: 'dsh-muc-hint' }, t('auth.openHint'))
                    : firstSetupHint,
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
        return left.user.username.localeCompare(right.user.username)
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
                    row.user.username,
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
            h('button', {
              type: 'button',
              className: 'dsh-muc-button',
              onClick: () => store.set({ membersOpen: null, directoryOpen: true }),
            }, t('dir.title')),
            h('button', { type: 'button', className: 'dsh-muc-button', onClick: close }, t('members.close')),
          ),
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Session filter and member directory                                 */
    /* ------------------------------------------------------------------ */

    /**
     * Client services the directory borrows. Assigned once in `apply` so the
     * components below stay plain functions with an explicit dependency.
     */
    let services = {}

    /** Attribute the filter sets on a Session row it hides. */
    const HIDDEN_ATTR = 'data-muc-hidden'

    /**
     * Read the session title the sidebar would show, falling back to the id.
     * @param id - Session identity.
     * @returns display title.
     */
    function sessionTitleOf(id) {
      try {
        const summary = services.sessions?.list?.getSnapshot?.()?.byId?.[id]
        if (summary !== undefined && typeof summary.displayTitle === 'string' && summary.displayTitle !== '') {
          return summary.displayTitle
        }
      } catch {}
      return id.length > 14 ? `${id.slice(0, 10)}…` : id
    }

    /**
     * Whether one Session belongs to the active filter.
     * @param snap - collaboration snapshot.
     * @param filter - active filter or null.
     * @param id - Session identity.
     * @returns whether the row stays visible.
     */
    function sessionVisible(snap, filter, id) {
      if (filter === null || filter === undefined) return true
      const record = snap.sessions[id]
      // A Session the Host never attributed to anybody cannot be shown under a
      // person, so an unknown record is hidden rather than guessed at.
      if (record === undefined) return false
      if (filter.mode === 'created') return record.creatorId === filter.userId
      return record.participantIds.includes(filter.userId)
    }

    /**
     * Mark every rendered Session row the active filter excludes.
     *
     * The sidebar owns its rows, so the plugin never re-renders them: it sets
     * one attribute and a stylesheet hides those rows. Clearing the filter
     * removes the attribute again.
     */
    function applySessionFilter() {
      if (typeof document === 'undefined') return
      const snap = store.get()
      const filter = snap.sessionFilter
      for (const row of document.querySelectorAll('[data-row-key^="session:"]')) {
        const key = row.getAttribute('data-row-key') ?? ''
        const id = key.slice('session:'.length)
        const hide = !sessionVisible(snap, filter, id)
        if (hide) {
          if (!row.hasAttribute(HIDDEN_ATTR)) row.setAttribute(HIDDEN_ATTR, '')
        } else if (row.hasAttribute(HIDDEN_ATTR)) {
          row.removeAttribute(HIDDEN_ATTR)
        }
      }
    }

    /**
     * Reapply the filter when the list re-renders (virtualization, expand, a
     * new Session) and remove every mark when the plugin unloads.
     * @returns disposer.
     */
    function watchSessionFilter() {
      if (typeof MutationObserver === 'undefined') return () => {}
      let queued = false
      let observer
      let bound
      const run = () => {
        // The browsing region is recreated on some transitions; rebind when it is.
        const area = document.querySelector('[data-sidebar-list-area]') ?? document.body
        if (area !== bound) {
          observer?.disconnect()
          observer = new MutationObserver(schedule)
          observer.observe(area, { childList: true, subtree: true })
          bound = area
        }
        applySessionFilter()
      }
      const schedule = () => {
        if (queued) return
        queued = true
        requestAnimationFrame(() => {
          queued = false
          run()
        })
      }
      observer = new MutationObserver(schedule)
      bound = document.querySelector('[data-sidebar-list-area]') ?? document.body
      observer.observe(bound, { childList: true, subtree: true })
      applySessionFilter()
      return () => {
        observer?.disconnect()
        for (const row of document.querySelectorAll(`[${HIDDEN_ATTR}]`)) row.removeAttribute(HIDDEN_ATTR)
      }
    }

    /** One people glyph for the sidebar foot button. */
    const ICON_PEOPLE = h(
      'svg',
      { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('circle', { cx: 6, cy: 5.2, r: 2.4, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('path', { d: 'M1.9 12.9c.5-2.2 2.2-3.4 4.1-3.4s3.6 1.2 4.1 3.4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
      h('path', { d: 'M10.6 3.3a2.2 2.2 0 0 1 0 4.2M11.6 9.9c1.3.4 2.2 1.4 2.5 3', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
    )

    /**
     * Sidebar-foot entry: opens the member directory and shows whether a
     * person filter is narrowing the Session list.
     */
    function SidebarMembersButton({ wide, t }) {
      const snap = useCollab()
      const active = snap.sessionFilter !== null && snap.sessionFilter !== undefined
      const label = active ? t('dir.filtering', { name: userName(snap, snap.sessionFilter.userId) }) : t('dir.title')
      return h(
        'button',
        {
          type: 'button',
          className: `dsh-muc-foot-btn${active ? ' active' : ''}`,
          title: label,
          'aria-label': t('dir.open'),
          onClick: () => store.set({ directoryOpen: true }),
        },
        ICON_PEOPLE,
        wide
          ? h('span', { className: 'dsh-muc-foot-label' }, active ? userName(snap, snap.sessionFilter.userId) : t('dir.title'))
          : null,
        active ? h('span', { className: 'dsh-muc-foot-dot' }) : null,
      )
    }

    /**
     * Resolve one user's display name.
     * @param snap - collaboration snapshot.
     * @param id - user identity.
     * @returns username, or a neutral placeholder.
     */
    function userName(snap, id) {
      const user = snap.users.find(candidate => candidate.id === id)
      return user === undefined ? '—' : user.username
    }

    /**
     * Per-member Session index: who exists, what they created, what they joined,
     * and a shortcut that narrows the sidebar to one person.
     */
    function MemberDirectory({ t }) {
      const snap = useCollab()
      const open = snap.directoryOpen === true
      const [expanded, setExpanded] = React.useState(null)

      React.useEffect(() => {
        if (!open) setExpanded(null)
      }, [open])

      React.useEffect(() => {
        if (!open) return
        const onKey = event => {
          if (event.key === 'Escape') store.set({ directoryOpen: false })
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open])

      if (!open) return null

      const filter = snap.sessionFilter
      const created = new Map()
      const joined = new Map()
      for (const [id, record] of Object.entries(snap.sessions)) {
        if (record.creatorId !== null) {
          const list = created.get(record.creatorId) ?? []
          list.push(id)
          created.set(record.creatorId, list)
        }
        for (const userId of record.participantIds) {
          const list = joined.get(userId) ?? []
          list.push(id)
          joined.set(userId, list)
        }
      }
      const order = id => snap.sessions[id]?.updatedAt ?? 0
      const rows = snap.users
        .map(user => ({
          user,
          createdIds: (created.get(user.id) ?? []).sort((left, right) => order(right) - order(left)),
          joinedIds: (joined.get(user.id) ?? []).sort((left, right) => order(right) - order(left)),
        }))
        .sort((left, right) => {
          if (left.user.online !== right.user.online) return left.user.online ? -1 : 1
          return left.user.username.localeCompare(right.user.username)
        })

      const apply = (userId, mode) => {
        store.set({ sessionFilter: { userId, mode }, directoryOpen: false })
      }

      const filterUser = filter === null || filter === undefined ? null : userName(snap, filter.userId)

      return h(
        'div',
        {
          className: 'dsh-muc-scrim',
          role: 'presentation',
          onMouseDown: event => { if (event.target === event.currentTarget) store.set({ directoryOpen: false }) },
        },
        h(
          'div',
          { className: 'dsh-muc-modal dsh-muc-dir', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('dir.title') },
          h(
            'div',
            { className: 'dsh-muc-dir-head' },
            h(
              'div',
              null,
              h('h2', { className: 'dsh-muc-title' }, t('dir.title')),
              h('p', { className: 'dsh-muc-dir-sub' }, t('dir.subtitle', {
                total: snap.users.length,
                online: snap.onlineCount ?? snap.users.filter(user => user.online).length,
              })),
            ),
            h('button', {
              type: 'button',
              className: 'dsh-muc-mini',
              onClick: () => store.set({ directoryOpen: false }),
            }, t('dir.close')),
          ),
          filter === null || filter === undefined
            ? null
            : h(
                'div',
                { className: 'dsh-muc-filterbar' },
                h('span', { className: 'dsh-muc-filterbar-text' }, `${t('dir.filtering', { name: filterUser })} · ${t(filter.mode === 'created' ? 'dir.filterCreated' : 'dir.filterJoined')}`),
                h('button', {
                  type: 'button',
                  className: 'dsh-muc-mini',
                  onClick: () => store.set({ sessionFilter: null }),
                }, t('dir.clear')),
              ),
          h(
            'div',
            { className: 'dsh-muc-dir-list' },
            rows.length === 0
              ? h('p', { className: 'dsh-muc-hint' }, t('members.empty'))
              : rows.map(({ user, createdIds, joinedIds }) => {
                  const expandedHere = expanded === user.id
                  const all = [...new Set([...createdIds, ...joinedIds])]
                  return h(
                    'div',
                    { className: 'dsh-muc-dir-row', key: user.id },
                    h(
                      'div',
                      { className: 'dsh-muc-dir-line' },
                      h(Avatar, { user, size: 26 }),
                      h(
                        'div',
                        { className: 'dsh-muc-dir-name' },
                        h('span', null, user.username),
                        user.id === snap.me?.id ? h('span', { className: 'dsh-muc-member-you' }, t('dir.you')) : null,
                        h('span', { className: `dsh-muc-member-state${user.online ? '' : ' offline'}` },
                          user.online ? t('dir.online') : t('dir.offline')),
                      ),
                      h('span', { className: 'dsh-muc-dir-counts' },
                        `${t('dir.created', { count: createdIds.length })} · ${t('dir.joined', { count: joinedIds.length })}`),
                    ),
                    h(
                      'div',
                      { className: 'dsh-muc-dir-actions' },
                      h('button', {
                        type: 'button',
                        className: `dsh-muc-mini${filter?.userId === user.id && filter?.mode === 'created' ? ' active' : ''}`,
                        onClick: () => apply(user.id, 'created'),
                      }, t('dir.showCreated')),
                      h('button', {
                        type: 'button',
                        className: `dsh-muc-mini${filter?.userId === user.id && filter?.mode === 'joined' ? ' active' : ''}`,
                        onClick: () => apply(user.id, 'joined'),
                      }, t('dir.showJoined')),
                      all.length === 0
                        ? null
                        : h('button', {
                            type: 'button',
                            className: 'dsh-muc-mini',
                            'aria-expanded': expandedHere,
                            onClick: () => setExpanded(expandedHere ? null : user.id),
                          }, `${t('dir.sessions')} ${all.length}`),
                    ),
                    expandedHere
                      ? h(
                          'div',
                          { className: 'dsh-muc-dir-sessions' },
                          all.length === 0
                            ? h('p', { className: 'dsh-muc-hint' }, t('dir.noSessions'))
                            : all.map(id => h(
                                'button',
                                {
                                  key: id,
                                  type: 'button',
                                  className: 'dsh-muc-dir-session',
                                  onClick: () => {
                                    store.set({ directoryOpen: false })
                                    try {
                                      services.uiWorkspace?.openSession?.(id)
                                    } catch {}
                                  },
                                },
                                h('span', { className: 'dsh-muc-dir-session-title' }, sessionTitleOf(id)),
                                h('span', { className: 'dsh-muc-dir-session-tag' },
                                  snap.sessions[id]?.creatorId === user.id ? t('role.creator') : t('dir.showJoined')),
                              )),
                        )
                      : null,
                  )
                }),
          ),
          h('p', { className: 'dsh-muc-hint' }, t('dir.hint')),
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Plugin                                                              */
    /* ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale', 'sessions', 'uiWorkspace'],
      apply(ctx) {
        services = { sessions: ctx.sessions, uiWorkspace: ctx.uiWorkspace }
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'multiuser-collab: dictionaries')
        ctx.effect(() => installStyles(CSS), 'multiuser-collab: styles')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'multiuser-collab-directory',
          order: 4,
          locale: NS,
        }, MemberDirectory))

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'multiuser-collab-directory',
          order: 0,
          locale: NS,
        }, SidebarMembersButton))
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
          void refresh()
          return startPolling()
        }, 'multiuser-collab: polling')

        ctx.effect(() => store.subscribe(() => applySessionFilter()), 'multiuser-collab: filter state')
        ctx.effect(() => watchSessionFilter(), 'multiuser-collab: filter watch')
      },
    }
  },
})
