# Client 状态与文案现状（v0.3.4，供 §10）

> 用途：§10「Client 错误态与空态文案」的事实底稿。只描述当前 `client.js` 的行为与 key，不写文案定稿。
> 位置：状态机、对话框、五个座位都在 `client.js`；`locale/*.json` 只有插件管理器用的 `meta`，**所有 UI 文案内联在 `client.js` 的 `zh` / `en` 对象里**（共 58 个 key）。

## 0. 摘要

1. 四个状态 `boot | anonymous | ready | offline`，但 `offline` 只在“有本地身份、第一次 state 就失败”时可达；登录成功后的轮询失败只写 `lastError`，不改状态。
2. `lastError` 没有任何座位读取；`window.offline` key 存在但未使用。
3. 401 在会话中被静默处理（清身份、回匿名），不提示；只有“首次加载就 401”会因 `dismissed === false` 自动弹登录框。
4. 空态多数是“不渲染”（返回 `null`），只有成员面板有 `members.empty`，而该文案实际不可达。
5. 错误提示只出现在身份对话框内部，按 5 个错误码映射；网络错误、413、500、`invalid-session` 等全部落到通用兜底。

## 1. 状态存储

| 字段 | 初值 | 来源 | 是否渲染 |
|---|---|---|---|
| `status` | `'boot'` | 状态机 | 是（控制 bar/hero 是否出现、对话框是否自动打开） |
| `revision` | `0` | 每次 publish +1 | 否（仅触发订阅） |
| `me` | `null` | `state.me` / 登录返回的 `user` | 是 |
| `users` | `[]` | `state.users` | 是 |
| `sessions` | `{}` | `state.sessions` | 是 |
| `authors` | `{}` | `state.authors` | 是 |
| `typing` | `[]` | `state.typing` | 是（成员面板） |
| `onlineCount` | `0` | `state.onlineCount` | **否** |
| `sessionId` | `undefined` | 当前会话 id（客户端本地） | 作为 `state` 请求参数 |
| `editorOpen` | `false` | chip 点击 / 对话框关闭 | 是 |
| `membersOpen` | `null` | 头像栈点击 | 是 |
| `dismissed` | `false` | “Later”、登录成功、退出登录 | 是（自动弹框条件） |
| `lastError` | `undefined` | 非 401 请求失败 | **否** |

## 2. 状态机

```
                 ┌──────────── 无身份 ────────────┐
                 ▼                                │
   boot ──state 200──▶ ready ──非 401 失败──▶ ready + lastError
     │                  │  ▲                        │
     │                  │  └──────── 成功 ──────────┘
     │                  │
     │                  ├──state 401──▶ anonymous ──登录/注册成功──▶ ready
     │                  └──logout─────▶ anonymous
     │
     ├──有身份、state 非 401 失败（me 仍 null）──▶ offline ──后续成功──▶ ready
     └──有身份、state 401──▶ anonymous
```

| 迁移 | 触发 | 副作用 |
|---|---|---|
| `boot → anonymous` | 启动时 `readIdentity() === null`；或无身份时 `refresh()` | 清空 `users/sessions/authors/typing/onlineCount`，`me=null` |
| `boot → ready` | 有身份，首次 `state` 200 | 写入快照 |
| `boot → offline` | 有身份，首次（及此后每次）`state` 非 401 失败 | `me` 仍为 `null`，`lastError` 写入 |
| `ready → ready` | 后续轮询成功 | 清 `lastError` |
| `ready → ready + lastError` | 后续轮询非 401 失败 | 保留旧快照，仅写 `lastError`；无任何 UI 变化 |
| `ready/offline → anonymous` | `state` 401 | 删 localStorage 身份；`me=null`；**不清** `users/sessions/authors/typing` |
| `ready/offline → anonymous` | `logout` 用户确认 | 删身份；清全部协作数据 |
| `anonymous → ready` | 登录/注册成功，或写入身份后 `refresh` | 写身份 |

可达性说明：

- `offline` 只在 `me === null` 时写入（`status: store.get().me === null ? 'offline' : 'ready'`）。一旦成功过一次，网络失败不会回到 `offline`。
- 401 路径不清 `users/sessions/authors/typing`：在最多 2.5 秒（下一次匿名轮询）内，已挂载的会话头部仍可能显示旧参与者栈/旧作者行；随后被清空。§10 若要求 401 立即无残留，需要显式清空。
- 401 路径把 `lastError` 置 `undefined`，之前的错误提示被吞掉。
- `boot` 期间 bar 与 hero 都不渲染（`status === 'boot' && me === null` 返回 `null`），没有骨架屏；有身份刷新时页面会短暂没有身份条。

## 3. 对话框（唯一能显示错误的地方）

- 打开条件：`editorOpen || (status === 'anonymous' && !dismissed)`。
- `dismissed` 在“Later”、登录/注册成功、退出登录时置 `true`。因此：
  - 首次访问（无身份、`dismissed=false`）：启动即匿名 → 对话框自动出现；
  - 已登录后 401：`dismissed` 仍为 `true` → **不自动出现**，只有输入框上方 chip 变成“登录共享工作区”；
  - 页面刷新时 token 已失效：`dismissed` 回到 `false` → 自动出现。
- `editing = me !== null`：已登录时是“账号与身份”（头像/颜色、修改密码、退出）；未登录时是登录/注册两个 tab。
- 关闭方式：点遮罩、`Later`/`Cancel`、`Escape`（仅 editing 时绑定）。
- 提交中 `busy` 禁用主按钮、取消与退出按钮。
- 错误与成功提示都渲染在对话框底部（`dsh-muc-error` / `dsh-muc-notice`），离开对话框即丢失。

## 4. 错误映射

`AUTH_ERROR_KEYS` 只覆盖 5 个码：

| HTTP | `error` | key |
|---|---|---|
| 409 | `username-taken` | `error.usernameTaken` |
| 400 | `invalid-username` | `error.invalidUsername` |
| 400 | `weak-password` | `error.weakPassword` |
| 401 | `bad-credentials` | `error.badCredentials` |
| 429 | `too-many-attempts` | `error.rateLimited` |

按操作展开：

| 操作 | 失败 | 现在显示 |
|---|---|---|
| 注册 | 用户名/密码/已占用 | 对应 3 个 key |
| 注册 | 413 / 500 / 网络 / 其他码 | `join.error`（“无法加入，请重试”） |
| 登录 | 凭证错误 | `error.badCredentials` |
| 登录 | 限流 | `error.rateLimited` |
| 登录 | 413 / 500 / 网络 / 其他码 | `join.error` |
| 改密 | 旧密码错（401 `bad-credentials`） | `error.badCredentials`（文案是“用户名或密码不正确”，与“旧密码错”不完全对应） |
| 改密 | 新密码太短 | `error.weakPassword` |
| 改密 | token 失效（401 `unknown-identity`） | `editor.error`（没有“身份失效”文案） |
| 改密 | 413 / 500 / 网络 / 其他码 | `editor.error` |
| 改资料 | token 失效（401 `unknown-identity`） | `editor.error`（不会提示重新登录） |
| 改资料 | 其他 | `editor.error` |
| `state` | 401 | 静默回匿名，无提示 |
| `state` | 非 401 | 只写 `lastError`，无提示 |
| `claim` / `typing` | 任意 | `catch {}` 吞掉 |
| `logout` | 任意 | 吞掉，然后本地清身份 |

补充：

- 未映射的码：`invalid-session`、`body-too-large`、`bad-json`、`bad-request`、`unknown-operation`、`internal`、`method-not-allowed`、`http-<status>`。`unknown-identity` 只有经 `refresh()` 的 401 分支才被专门处理；在改密/改资料的提交路径里会落到通用兜底。
- 没有按“网络失败 / 服务端错误 / 请求过大”区分的文案。
- 本地校验：用户名 trim 后为空或密码为空 → 直接显示 `error.badCredentials`；没有用 `join.required` / `editor.required`；没有客户端最短密码校验。

## 5. 五个座位的空态/未归属

| 座位 | 无数据条件 | 现在渲染 | 语义 |
|---|---|---|---|
| 输入框下方身份条 | `boot && me === null` | `null`（整条不出现） | 加载中不占位 |
| 输入框下方身份条 | `me === null`（匿名） | chip 文案 `bar.join`（“登录共享工作区”） | 未登录 |
| Hero 身份 chip | 同上 | 同上，紧凑样式 | 未登录 |
| 会话头部头像栈 | 会话不在 `sessions`，或没有可解析的用户 | `null` | 尚无归属/用户未知，不占位 |
| 侧栏会话行创建者 | `creatorId === null/undefined` 或用户不存在 | `null` | 创建者未知，不占位 |
| 消息作者行 | `kind !== 'user'`、无 `rpcId`、`authors[rpcId]` 缺失、用户不存在 | `null` | 未归属，不占位 |
| 成员面板 | `membersOpen` 对应记录不存在 | 面板根本不打开 | 无数据不可进入 |
| 成员面板 | 记录存在但 0 行 | `members.empty` | 实际不可达（记录只会因归属而创建，至少含 1 人） |
| 成员面板“正在输入” | `typing` 为空 | 不显示该状态 | 无人输入 |
| 全局在线人数 | `onlineCount === 0` | 无任何渲染 | 字段被读取但未使用 |

数据语义（§10 需要吸收的）：

- `creatorId: null` = 未知/未归属，不是“没有创建者”；
- `participantIds: []` = 尚无归属消息，不是“没有参与者”；
- `authors[rpcId]` 缺失 = 未归属，不是“匿名作者”；
- 会话在 `sessions` 中缺失 = 该会话还没有任何归属，不是“空会话”；
- 未归属消息、未知创建者、无参与者目前一律“不占位”，没有“未知/暂无”文案。

## 6. 文案 key 现状

- 命名风格：`<区域>.<概念>`，如 `error.*`、`members.*`、`account.*`、`auth.*`、`join.*`、`editor.*`。
- zh/en 成对定义在 `client.js` 内；`locale/{zh,en}.json` 不含 UI 文案。
- 未被使用的 key（9 个）：
  - `join.title`、`join.hint`、`join.submit`、`join.saving`：已由 `auth.*` 取代；
  - `join.required`、`editor.required`：空字段提交走 `error.badCredentials`；
  - `editor.title`：对话框标题用 `account.title` / `auth.loginTitle` / `auth.registerTitle`；
  - `header.participants`：头像栈的 aria/title 用 `members.open`；
  - `window.offline`：`offline` 状态没有任何提示位。
- 通过 `AUTH_ERROR_KEYS` 间接使用、不能直接搜到 `t('...')` 的 key：`error.usernameTaken`、`error.invalidUsername`、`error.weakPassword`、`error.badCredentials`、`error.rateLimited`。
- 缺失的概念：身份失效/被登出、协作数据不可用/离线、网络失败、服务端错误（500）、请求过大（413）、会话无效（400 `invalid-session`）、加载中。

## 7. 需要 §10 决定

1. 会话中 401 是否提示、提示放在哪个座位（对话框 / 身份条 / 全局 banner）；提示后是否自动弹登录。
2. `offline`（有身份但连不上）是否使用 `window.offline`，以及是否阻止继续输入。
3. 登录成功后的轮询失败是否要给可见提示（现在只写 `lastError`）；轮询失败与提交失败是否共用文案。
4. 空态策略：继续“不占位”，还是给“创建者未知 / 尚无参与者 / 该消息未归属”显式文案；后者会引入新的视觉元素。
5. 错误粒度：是否为网络失败、500、413 增加 key；`unknown-identity` 在改资料/改密时是否单独提示。
6. 未使用的 9 个 key 是删除还是复用（尤其 `join.required` 与 `window.offline`）。
7. 首次加载（`boot`）是否需要骨架或占位。
8. `members.empty` 是否保留（当前不可达），以及未来账号删除后是否可达。

> 约束提醒（来自 §10 原文）：§10 不新增后端字段。以上 1–6 都能用现有 `status`、`lastError`、错误码完成；若需要“是否可重试”等新信息，先改 §8。
