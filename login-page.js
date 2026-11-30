/**
 * login-page.js — anonymous account page for the dsh-multi-user-collab Host
 * plugin (Cordis bundle, plain ESM, no dependencies, no build step).
 *
 * The Host serves this document to a browser that has no credential for the
 * instance yet. It offers two ways in, in the order most people want them:
 *   1. a team account — sign in, or register with an invite code / the
 *      first-time setup code printed by the terminal that started `dsh web`
 *   2. the existing DSH entry — launch token or QR / pairing sign-in
 *
 * Layout: one card, a segmented control instead of two stacked forms, and the
 * token entry folded into a disclosure at the bottom. Both form panels are
 * rendered in the HTML so the page still works without JavaScript; the script
 * only adds the tab switch, the password reveal, and the token redirect.
 *
 * `invite`, `username`, and `error` come from the URL or a failed submit, so
 * every interpolated value leaves through escapeHtml() or scriptJson() for the
 * context it lands in. The caller serves this with `Cache-Control: no-store`
 * and the restrictive CSP this file documents in the Host.
 */

const STYLE = `
:root {
  color-scheme: light dark;
  --page-bg: light-dark(#f5f6f8, #131315);
  --card-bg: light-dark(#ffffff, #1e1e20);
  --card-border: light-dark(rgb(17 20 26 / 8%), rgb(255 255 255 / 8%));
  --text: light-dark(#1a1c20, #eceef1);
  --text-soft: light-dark(rgb(26 28 32 / 64%), rgb(236 238 241 / 64%));
  --text-faint: light-dark(rgb(26 28 32 / 46%), rgb(236 238 241 / 46%));
  --field-bg: light-dark(#f7f8fa, #17171a);
  --field-border: light-dark(rgb(17 20 26 / 12%), rgb(255 255 255 / 12%));
  --field-focus: light-dark(#4176e6, #7aaaff);
  --accent: light-dark(#4176e6, #7aaaff);
  --accent-text: light-dark(#ffffff, #10131a);
  --accent-soft: light-dark(rgb(65 118 230 / 8%), rgb(122 170 255 / 12%));
  --danger: light-dark(#c81e1e, #ff9b9b);
  --danger-bg: light-dark(rgb(200 30 30 / 6%), rgb(255 155 155 / 8%));
  --danger-border: light-dark(rgb(200 30 30 / 22%), rgb(255 155 155 / 26%));
  --radius-card: 18px;
  --radius-control: 10px;
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC",
    "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Helvetica, Arial,
    sans-serif;
}

* { box-sizing: border-box; }

html, body { height: 100%; }

body {
  margin: 0;
  font-family: var(--font);
  font-size: 14px;
  line-height: 1.5;
  color: var(--text);
  background: var(--page-bg);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: clamp(20px, 5vh, 56px) 16px;
}

/* A very quiet accent wash keeps the page from reading as an empty sheet
   without turning the sign-in card into a landing page. */
body::before {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(720px 380px at 50% -8%, light-dark(rgb(65 118 230 / 10%), rgb(122 170 255 / 10%)), transparent 68%),
    radial-gradient(520px 300px at 92% 108%, light-dark(rgb(122 99 199 / 7%), rgb(167 139 250 / 8%)), transparent 70%);
}

main {
  position: relative;
  width: 100%;
  max-width: 400px;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 28px;
  border: 1px solid var(--card-border);
  border-radius: var(--radius-card);
  background: var(--card-bg);
  box-shadow:
    0 1px 2px light-dark(rgb(16 20 28 / 6%), rgb(0 0 0 / 40%)),
    0 18px 44px light-dark(rgb(16 20 28 / 8%), rgb(0 0 0 / 34%));
}

.brand {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.mark {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-top: 1px;
  border-radius: 11px;
  color: var(--accent-text);
  background: linear-gradient(150deg, light-dark(#5b8bf0, #8fb8ff), light-dark(#3c6cd6, #5b8bf0));
  box-shadow: 0 6px 14px light-dark(rgb(65 118 230 / 26%), rgb(0 0 0 / 40%));
}

.mark svg { width: 19px; height: 19px; display: block; }

h1 {
  margin: 0;
  font-size: 17px;
  line-height: 1.35;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.sub {
  margin: 3px 0 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-soft);
}

.tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 3px;
  border-radius: 11px;
  background: light-dark(rgb(17 20 26 / 5%), rgb(255 255 255 / 6%));
}

.tabs[hidden] { display: none; }

.tabs button {
  appearance: none;
  border: 0;
  min-height: 34px;
  padding: 6px 10px;
  border-radius: 8px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-soft);
  background: transparent;
  cursor: pointer;
  transition: color .15s ease, background-color .15s ease, box-shadow .15s ease;
}

.tabs button[aria-selected="true"] {
  color: var(--text);
  background: var(--card-bg);
  box-shadow: 0 1px 2px light-dark(rgb(16 20 28 / 10%), rgb(0 0 0 / 36%));
}

form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

form[hidden] { display: none; }

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.field-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-soft);
}

.field-hint {
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-faint);
}

input[type="text"],
input[type="password"] {
  width: 100%;
  min-height: 42px;
  padding: 9px 12px;
  font: inherit;
  font-size: 14px;
  color: var(--text);
  background: var(--field-bg);
  border: 1px solid var(--field-border);
  border-radius: var(--radius-control);
  outline: none;
  transition: border-color .15s ease, box-shadow .15s ease, background-color .15s ease;
}

input::placeholder { color: var(--text-faint); opacity: 1; }

input:hover { border-color: light-dark(rgb(17 20 26 / 20%), rgb(255 255 255 / 20%)); }

input:focus {
  border-color: var(--field-focus);
  box-shadow: 0 0 0 3px light-dark(rgb(65 118 230 / 16%), rgb(122 170 255 / 18%));
}

input[aria-invalid="true"] {
  border-color: var(--danger);
  box-shadow: 0 0 0 3px light-dark(rgb(200 30 30 / 10%), rgb(255 155 155 / 12%));
}

.secret { position: relative; }

.secret input { padding-right: 58px; }

.reveal {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  color: var(--text-soft);
  background: transparent;
  cursor: pointer;
}

.reveal:hover { color: var(--text); background: light-dark(rgb(17 20 26 / 6%), rgb(255 255 255 / 8%)); }

button.primary {
  min-height: 42px;
  padding: 9px 16px;
  border: 0;
  border-radius: var(--radius-control);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  color: var(--accent-text);
  background: var(--accent);
  cursor: pointer;
  transition: filter .15s ease, transform .05s ease;
}

button.primary:hover { filter: brightness(1.06); }
button.primary:active { transform: translateY(1px); }

.alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--danger-border);
  border-radius: var(--radius-control);
  font-size: 13px;
  line-height: 1.45;
  color: var(--danger);
  background: var(--danger-bg);
}

.alert[hidden] { display: none; }

.alert svg { flex: none; width: 15px; height: 15px; margin-top: 2px; }

details {
  border-top: 1px solid var(--card-border);
  padding-top: 16px;
}

summary {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--text-soft);
  cursor: pointer;
  list-style: none;
  width: fit-content;
}

summary::-webkit-details-marker { display: none; }

summary:hover { color: var(--text); }

summary::after {
  content: "";
  width: 6px;
  height: 6px;
  margin-left: 2px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translateY(-1px);
  transition: transform .15s ease;
}

details[open] summary::after { transform: rotate(-135deg) translateY(-1px); }

.token-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 14px;
}

.row { display: flex; gap: 8px; align-items: flex-start; }
.row input { flex: 1; }

button.ghost {
  flex: none;
  min-height: 42px;
  padding: 0 14px;
  border: 1px solid var(--field-border);
  border-radius: var(--radius-control);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: var(--text);
  background: transparent;
  cursor: pointer;
}

button.ghost:hover { background: light-dark(rgb(17 20 26 / 5%), rgb(255 255 255 / 6%)); }

.token-links {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12.5px;
}

a {
  color: var(--text-soft);
  text-decoration: none;
  border-bottom: 1px solid transparent;
}

a:hover { color: var(--text); border-bottom-color: var(--text-faint); }

.foot {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 14px;
  font-size: 12px;
  color: var(--text-faint);
}

.foot a { color: var(--text-faint); }
.foot a[aria-current="true"] { color: var(--text-soft); font-weight: 600; }

.error-text {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--danger);
}

.error-text:empty { display: none; }

:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

@media (max-width: 420px) {
  body { padding: 0; align-items: stretch; }
  main { max-width: none; display: flex; }
  .card {
    flex: 1;
    justify-content: center;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    padding: 32px 22px;
  }
}

@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
}
`;

const STRINGS = {
  zh: {
    title: '连接到这台 Host',
    sub: '使用团队账号登录，或使用访问令牌。',
    tabLogin: '登录',
    tabRegister: '注册',
    username: '用户名',
    usernamePlaceholder: '2–32 个字符',
    password: '密码',
    passwordPlaceholder: '至少 8 位',
    passwordNewPlaceholder: '至少 8 位，建议 12 位以上',
    show: '显示',
    hide: '隐藏',
    loginSubmit: '登录',
    registerSubmit: '创建账号',
    codeLabelInvite: '邀请码',
    codeLabelSetup: '首次设置码',
    codePlaceholderInvite: '向管理员索取邀请码',
    codePlaceholderSetup: '启动终端里打印的设置码',
    setupNote: '还没有任何账号。首次设置码打印在启动 dsh web 的终端里；建号后立即失效。',
    openNote: '填好用户名和密码即可创建账号。',
    inviteNote: '邀请码一次性、7 天有效。',
    errorFallback: '登录失败，请重试。',
    tokenSummary: '使用访问令牌或扫码登录',
    tokenLabel: '令牌或登录链接',
    tokenPlaceholder: '粘贴 /?token=… 链接，或直接填令牌',
    tokenContinue: '继续',
    tokenInvalid: '这个令牌看起来不对。',
    qrLink: '扫码 / 配对登录',
    langLabel: '语言',
  },
  en: {
    title: 'Connect to this Host',
    sub: 'Sign in with a team account, or use an access token.',
    tabLogin: 'Sign in',
    tabRegister: 'Register',
    username: 'Username',
    usernamePlaceholder: '2–32 characters',
    password: 'Password',
    passwordPlaceholder: 'At least 8 characters',
    passwordNewPlaceholder: 'At least 8 characters; 12+ is better',
    show: 'Show',
    hide: 'Hide',
    loginSubmit: 'Sign in',
    registerSubmit: 'Create account',
    codeLabelInvite: 'Invite code',
    codeLabelSetup: 'Setup code',
    codePlaceholderInvite: 'Ask an admin for an invite code',
    codePlaceholderSetup: 'The code printed in the startup terminal',
    setupNote: 'No account exists yet. The setup code is printed in the terminal that started dsh web and stops working after the first account.',
    openNote: 'A username and a password are all it takes.',
    inviteNote: 'Single use, valid for 7 days.',
    errorFallback: 'Sign-in failed. Try again.',
    tokenSummary: 'Use an access token or QR sign-in',
    tokenLabel: 'Token or login link',
    tokenPlaceholder: 'Paste a /?token=… link, or the token itself',
    tokenContinue: 'Continue',
    tokenInvalid: 'That token does not look right.',
    qrLink: 'QR / pairing sign-in',
    langLabel: 'Language',
  },
};

/** Server error code -> [zh, en]. */
const ERRORS = {
  'bad-credentials': ['用户名或密码不正确', 'Wrong username or password'],
  'too-many-attempts': ['尝试次数过多，请稍后再试', 'Too many attempts, try again later'],
  'weak-password': ['密码至少 8 位', 'Password must be at least 8 characters'],
  'invalid-username': ['用户名需 2–32 个字符且不含空白', 'Username must be 2–32 characters without whitespace'],
  'username-taken': ['该用户名已被占用', 'That username is taken'],
  'invite-invalid': ['邀请码无效或已过期', 'The invite code is invalid or expired'],
  'setup-invalid': ['首次设置码不正确', 'The setup code is incorrect'],
  'registration-closed': ['注册未开放', 'Registration is closed'],
  'bad-request': ['请求格式不正确', 'That request was malformed'],
};

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape one value for HTML text and quoted-attribute contexts. */
function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ESCAPES[ch]);
}

/** Serialize a value as a JS literal that cannot close the inline script. */
function scriptJson(value) {
  return JSON.stringify(String(value == null ? '' : value))
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Language switch target; only the invite code and tab survive it. */
function langHref(lang, invite, tab) {
  const params = new URLSearchParams({ lang });
  if (invite !== '') params.set('invite', invite);
  if (tab === 'register') params.set('tab', 'register');
  return `?${params.toString()}`;
}

/** Inline error icon; decorative, so it stays out of the accessibility tree. */
const ICON_ALERT = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true">'
  + '<circle cx="8" cy="8" r="6.6" stroke="currentColor" stroke-width="1.4"/>'
  + '<path d="M8 4.9v3.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'
  + '<circle cx="8" cy="11.1" r="0.85" fill="currentColor"/></svg>';

/** Product mark: a rounded chat bubble with a caret, drawn inline. */
const ICON_MARK = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">'
  + '<path d="M4.2 4.6h11.6a1.4 1.4 0 0 1 1.4 1.4v6.2a1.4 1.4 0 0 1-1.4 1.4H9.1l-3.6 2.6v-2.6H4.2a1.4 1.4 0 0 1-1.4-1.4V6a1.4 1.4 0 0 1 1.4-1.4Z" '
  + 'fill="currentColor" fill-opacity="0.92"/>'
  + '<path d="M6.6 8.6h6.8M6.6 11h4.4" stroke="#fff" stroke-opacity="0.75" stroke-width="1.3" stroke-linecap="round"/></svg>';

/**
 * Behavior the markup cannot express: tab switching, password reveal, and the
 * token redirect. Written in plain ES5 so it runs anywhere, with no inline
 * event attributes and no network calls.
 */
function behaviorScript(tokenInvalid) {
  return String.raw`(function () {
  'use strict';
  var panels = {
    login: document.getElementById('panel-login'),
    register: document.getElementById('panel-register')
  };
  var tabs = {
    login: document.getElementById('tab-login'),
    register: document.getElementById('tab-register')
  };
  var tablist = document.getElementById('tabs');

  function select(name) {
    if (!panels.login || !panels.register) return;
    var active = name === 'register' ? 'register' : 'login';
    for (var key in panels) {
      if (!Object.prototype.hasOwnProperty.call(panels, key)) continue;
      panels[key].hidden = key !== active;
      tabs[key].setAttribute('aria-selected', key === active ? 'true' : 'false');
      tabs[key].tabIndex = key === active ? 0 : -1;
    }
    var focusTarget = panels[active].querySelector('input');
    if (focusTarget) focusTarget.focus();
  }

  if (tablist) {
    tablist.hidden = false;
    for (var name in tabs) {
      if (!Object.prototype.hasOwnProperty.call(tabs, name)) continue;
      tabs[name].addEventListener('click', (function (target) {
        return function () { select(target); };
      })(name));
    }
    tablist.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      select(tabs.login.getAttribute('aria-selected') === 'true' ? 'register' : 'login');
    });
    select(tablist.getAttribute('data-active') === 'register' ? 'register' : 'login');
  }

  var reveals = document.querySelectorAll('[data-reveal]');
  for (var i = 0; i < reveals.length; i += 1) {
    reveals[i].addEventListener('click', (function (button) {
      return function () {
        var input = document.getElementById(button.getAttribute('data-reveal'));
        if (!input) return;
        var showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        button.textContent = showing ? button.getAttribute('data-show') : button.getAttribute('data-hide');
        button.setAttribute('aria-pressed', showing ? 'false' : 'true');
      };
    })(reveals[i]));
  }

  var input = document.getElementById('token-input');
  var go = document.getElementById('token-continue');
  var error = document.getElementById('token-error');
  if (input && go && error) {
    var invalid = ${scriptJson(tokenInvalid)};
    function fail() {
      error.textContent = invalid;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
    function submit() {
      var value = input.value.trim();
      if (/^https?:\/\//i.test(value)) {
        try {
          var found = new URL(value).searchParams.get('token');
          value = found === null ? '' : found;
        } catch (bad) {
          value = '';
        }
      }
      if (!/^[A-Za-z0-9_-]{43}$/.test(value)) {
        fail();
        return;
      }
      location.assign('/?token=' + encodeURIComponent(value));
    }
    go.addEventListener('click', submit);
    input.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      submit();
    });
    input.addEventListener('input', function () {
      error.textContent = '';
      input.removeAttribute('aria-invalid');
    });
  }
})();`;
}

/**
 * Render the account page.
 * @param {object} [options]
 * @param {'zh'|'en'} [options.lang] - page language.
 * @param {'login'|'register'} [options.mode] - tab to open first.
 * @param {boolean} [options.requireCode] - registration needs an invite or setup code.
 * @param {boolean} [options.setupRequired] - no account exists yet (invite mode only).
 * @param {string} [options.invite] - prefilled invite or setup code.
 * @param {string} [options.error] - server error code to explain.
 * @param {string} [options.username] - username to keep after an error.
 * @returns {string} complete HTML document.
 */
export function renderLoginPage(options) {
  const opts = options == null ? {} : options;
  const lang = opts.lang === 'en' ? 'en' : 'zh';
  const t = STRINGS[lang];
  const requireCode = opts.requireCode !== false;
  const setupRequired = requireCode && Boolean(opts.setupRequired);
  const invite = typeof opts.invite === 'string' ? opts.invite : '';
  const username = typeof opts.username === 'string' ? opts.username : '';
  const active = opts.mode === 'register' || (opts.mode === undefined && setupRequired && invite === '')
    ? 'register'
    : 'login';

  const pair = typeof opts.error === 'string' && Object.prototype.hasOwnProperty.call(ERRORS, opts.error)
    ? ERRORS[opts.error]
    : null;
  const errorText = typeof opts.error === 'string' && opts.error !== ''
    ? escapeHtml(pair === null ? t.errorFallback : pair[lang === 'zh' ? 0 : 1])
    : '';
  const alertAttrs = errorText === '' ? ' hidden' : '';

  const usernameAttr = username === '' ? '' : ` value="${escapeHtml(username)}"`;
  const codeLabel = setupRequired ? t.codeLabelSetup : t.codeLabelInvite;
  const codePlaceholder = setupRequired ? t.codePlaceholderSetup : t.codePlaceholderInvite;
  const codeAttr = invite === '' ? '' : ` value="${escapeHtml(invite)}"`;
  const registerHint = !requireCode ? t.openNote : setupRequired ? t.setupNote : t.inviteNote;

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- same-origin, not no-referrer: Chromium serializes a form POST Origin as
     "null" under no-referrer, and DSH's request-trust fence rejects that. -->
<meta name="referrer" content="same-origin">
<meta name="robots" content="noindex">
<title>${escapeHtml(t.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<section class="card">
<header class="brand">
<span class="mark">${ICON_MARK}</span>
<div>
<h1>${escapeHtml(t.title)}</h1>
<p class="sub">${escapeHtml(t.sub)}</p>
</div>
</header>

<div class="tabs" id="tabs" role="tablist" aria-label="${escapeHtml(t.tabLogin)} / ${escapeHtml(t.tabRegister)}" data-active="${active}" hidden>
<button type="button" role="tab" id="tab-login" aria-controls="panel-login" aria-selected="${active === 'login' ? 'true' : 'false'}" tabindex="${active === 'login' ? '0' : '-1'}">${escapeHtml(t.tabLogin)}</button>
<button type="button" role="tab" id="tab-register" aria-controls="panel-register" aria-selected="${active === 'register' ? 'true' : 'false'}" tabindex="${active === 'register' ? '0' : '-1'}">${escapeHtml(t.tabRegister)}</button>
</div>

<p class="alert" role="alert"${alertAttrs}>${ICON_ALERT}<span>${errorText}</span></p>

<form id="panel-login" role="tabpanel" aria-labelledby="tab-login" method="post" action="/multiuser-collab/login" enctype="application/x-www-form-urlencoded">
<label class="field">
<span class="field-label">${escapeHtml(t.username)}</span>
<input name="username" type="text" required maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="${escapeHtml(t.usernamePlaceholder)}"${usernameAttr}${active === 'login' ? ' autofocus' : ''}>
</label>
<label class="field">
<span class="field-label">${escapeHtml(t.password)}</span>
<span class="secret">
<input id="login-password" name="password" type="password" required maxlength="128" autocomplete="current-password" placeholder="${escapeHtml(t.passwordPlaceholder)}">
<button type="button" class="reveal" data-reveal="login-password" data-show="${escapeHtml(t.show)}" data-hide="${escapeHtml(t.hide)}" aria-pressed="false">${escapeHtml(t.show)}</button>
</span>
</label>
<button type="submit" class="primary">${escapeHtml(t.loginSubmit)}</button>
</form>

<form id="panel-register" role="tabpanel" aria-labelledby="tab-register" method="post" action="/multiuser-collab/register" enctype="application/x-www-form-urlencoded">
<label class="field">
<span class="field-label">${escapeHtml(t.username)}</span>
<input name="username" type="text" required maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="${escapeHtml(t.usernamePlaceholder)}"${usernameAttr}${active === 'register' && !requireCode ? ' autofocus' : ''}>
</label>
<label class="field">
<span class="field-label">${escapeHtml(t.password)}</span>
<span class="secret">
<input id="register-password" name="password" type="password" required maxlength="128" autocomplete="new-password" placeholder="${escapeHtml(t.passwordNewPlaceholder)}">
<button type="button" class="reveal" data-reveal="register-password" data-show="${escapeHtml(t.show)}" data-hide="${escapeHtml(t.hide)}" aria-pressed="false">${escapeHtml(t.show)}</button>
</span>
</label>
${requireCode ? '' : `<p class="field-hint">${escapeHtml(t.openNote)}</p>`}
${requireCode ? `<label class="field">
<span class="field-label">${escapeHtml(codeLabel)}</span>
<input name="code" type="text" required maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${escapeHtml(codePlaceholder)}"${codeAttr}>
<span class="field-hint">${escapeHtml(registerHint)}</span>
</label>` : ''}
<button type="submit" class="primary">${escapeHtml(t.registerSubmit)}</button>
</form>

<details>
<summary>${escapeHtml(t.tokenSummary)}</summary>
<div class="token-body">
<label class="field">
<span class="field-label">${escapeHtml(t.tokenLabel)}</span>
<div class="row">
<input id="token-input" type="text" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" aria-describedby="token-error" placeholder="${escapeHtml(t.tokenPlaceholder)}">
<button type="button" class="ghost" id="token-continue">${escapeHtml(t.tokenContinue)}</button>
</div>
</label>
<p id="token-error" class="error-text" aria-live="polite"></p>
<div class="token-links">
<a href="/?login=qr">${escapeHtml(t.qrLink)}</a>
</div>
</div>
</details>

<footer class="foot">
<span>${escapeHtml(t.langLabel)}</span>
<a href="${escapeHtml(langHref('zh', invite, active))}" hreflang="zh" lang="zh"${lang === 'zh' ? ' aria-current="true"' : ''}>中文</a>
<a href="${escapeHtml(langHref('en', invite, active))}" hreflang="en" lang="en"${lang === 'en' ? ' aria-current="true"' : ''}>English</a>
</footer>
</section>
</main>
<script>${behaviorScript(t.tokenInvalid)}</script>
</body>
</html>
`;
}
