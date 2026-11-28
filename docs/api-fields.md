# 接口字段对齐底稿（v0.3.4）

> 用途：§8 API 契约、§9 迁移计划的事实来源。逐条取自当前代码（`index.js`、`store.js`、`client.js`，HEAD `2eb8d80`），只描述“现在是什么”，不代替契约措辞与迁移步骤。
> 约定：线上字段一律 camelCase；SQLite 列名 snake_case；映射见 §5。
> 标注「建议」的条目尚未定稿，需契约负责人确认（见 §8）。

## 0. 对齐结论

1. 线上字段全部 camelCase，库内全部 snake_case，没有别名或双写。
2. 快照 = 全量用户 + 最近 400 个会话 + **仅当前会话**的 `authors` / `typing`。字段只增不减的目标成立，但 `users` 没有上限。
3. 三处字段语义必须在契约里写死：`users[].online` 是快照注解（`me` 没有）；`participantIds` 是集合而非有序列表；`authors` 缺失 = 未归属，不是匿名。
4. 三处契约冲突需要先拍板：401 语义过载、`claim.text` 静默截断、`openSession` 已无客户端调用（见 §7）。
5. 迁移侧：代码里已有一版“静默丢弃无凭据旧账号”的表重建，设计 §9 所说的 `wipe()` 实际不会触发（见 §6）。

## 1. 传输与信封

| 项 | 事实 |
|---|---|
| 端点 | `POST /multiuser-collab/rpc`（`webServer.register` 的 exact 路由） |
| 其他方法 | `405 {"error":"method-not-allowed"}`；不返回 `Allow` 头 |
| Content-Type | 不校验，一律按 JSON 解析 |
| 请求体上限 | 256 KiB（262,144 字节）；超出返回 `413 {"error":"body-too-large"}` |
| 非法 JSON | `400 {"error":"bad-json"}` |
| 请求形状 | `{ op: string, payload?: object, token?: string }`；`payload` 非对象时按 `{}` 处理；`op` 缺失或非字符串 → `400 {"error":"bad-request"}` |
| 成功响应 | `200` + 该 op 的裸对象；**没有**统一的 `data` / `ok` 外层 |
| 失败响应 | `{"error":"<code>"}`；没有 `message`，没有字段级错误 |
| 响应头 | `content-type: application/json; charset=utf-8`、`cache-control: no-store` |
| 处理顺序 | 方法 → body 解析 → body/op 形状 → `register`/`login` → token 校验 → 具体 op → `unknown-operation` |
| 认证位置 | 仅 `body.token`；没有 `Authorization` 头，没有 cookie |
| 未捕获异常 | `500 {"error":"internal"}` |

注意：因为 token 校验在 op 分发之前，**带无效 token 的未知 op 得到 401，而不是 400**。契约若要承诺“未知 op 安全失败”，必须同时写明这个顺序。

## 2. 认证与令牌

| 项 | 事实 |
|---|---|
| 令牌形态 | `crypto.randomUUID()`（UUID v4 字符串），不透明、无前缀 |
| 签发 | `register`、`login` 各签发一枚新令牌；同一账号可多设备并存 |
| 存储 | `tokens.token` 明文；`localStorage['dsh.multiuser-collab.identity.v1']` 存 `{userId, token}` |
| 过期/续期 | 没有过期、没有续期、没有轮换 |
| 吊销 | `logout` 删当前令牌；`changePassword` 删除该用户除当前令牌外的全部令牌 |
| 401 语义 | `unknown-identity`：token 缺失/无效/指向不存在的用户；`bad-credentials`：登录失败，以及 `changePassword` 旧密码错误（见 §7-D1） |
| 在线刷新 | 任一**通过认证**的请求刷新 presence；`logout` 清除；75 秒窗口 |
| 请求中的冗余字段 | 客户端本地 `userId` 只写不读，任何请求都不发送；契约只需 `token` |

## 3. 操作矩阵

| op | token | payload | 成功 200 | 错误 | 副作用 |
|---|---|---|---|---|---|
| `register` | 不需要 | `username`*、`password`*、`avatar`、`color` | `{ token, user }` | `400 invalid-username`、`400 weak-password`、`409 username-taken` | 建号、签发 token、刷新 presence |
| `login` | 不需要 | `username`*、`password`* | `{ token, user }` | `401 bad-credentials`、`429 too-many-attempts` | 签发新 token（旧 token 仍有效）、清失败计数 |
| `changePassword` | 需要 | `currentPassword`*、`newPassword`* | `{ user }` | `401 bad-credentials`（旧密码错）、`400 weak-password`、`401 unknown-identity` | 改哈希；吊销其他设备 token |
| `updateProfile` | 需要 | `avatar`、`color` | `{ user }` | `401 unknown-identity` | 部分更新；非法值静默忽略（见 §4.5） |
| `state` | 需要 | `sessionId`（可选） | 快照（§4） | `401 unknown-identity` | 刷新 presence；清理过期 typing / 空白会话 |
| `openSession` | 需要 | `sessionId`* | `{ creatorId: string \| null }` | `400 invalid-session`、`401 unknown-identity` | 无；**已废弃**，客户端不调用 |
| `claim` | 需要 | `sessionId`*、`text` | `{ ok: true }` | `400 invalid-session`、`401 unknown-identity` | 入 claim 队列；回扫该会话待归属消息 |
| `typing` | 需要 | `sessionId`*、`active` | `{ ok: true }` | `400 invalid-session`、`401 unknown-identity` | `active === true` 记录，其他值清除 |
| `logout` | 需要 | 无 | `{ ok: true }` | `401 unknown-identity` | 删当前 token；清 presence/typing；不改历史归属 |
| 其他 op | — | — | — | 有有效 token：`400 unknown-operation`；无：`401 unknown-identity` | 无 |

`*` = 必填。字段级约束见 §4.5。

`register` 的默认值：`avatar` 缺失/非法 → `🦊`；`color` 缺失/非法 → `PALETTE[已有用户数 % 8]`。`username` 与 `password` 没有默认值。

`login` 的用户名形状非法或密码为空时返回 `401 bad-credentials`，**不是 400**。失败计数按 `username.toLowerCase()` 聚合；5 次失败后锁 60 秒（从最后一次失败起算），成功清空。

## 4. 字段字典

### 4.1 `PublicUser`

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `string` | `u_` + 8 位十六进制；不透明 |
| `username` | `string` | 登录名兼显示名；NFKC + trim 后 2–32 字符，无空白/控制字符；大小写不敏感唯一 |
| `avatar` | `string` | 头像字形，trim 后 1–16 字符（UTF-16 长度）；Host 端默认 `🦊` |
| `color` | `string` | 枚举：`#e2603f #d99a2b #5f9b4a #2f9c8a #3b7fc4 #7a63c7 #bd5c9a #6d7480` |
| `createdAt` | `number` | Unix 毫秒 |

`password` / `passwordHash` 永不出现在线上。

### 4.2 `PresenceUser`

`PublicUser` + `online: boolean`。仅出现在快照 `users[]` 中；`me` 是纯 `PublicUser`，**没有** `online`。

### 4.3 快照（`op=state` 的 200 响应）

```json
{
  "me": { "id": "...", "username": "...", "avatar": "...", "color": "...", "createdAt": 0 },
  "now": 0,
  "users": [ { "id": "...", "username": "...", "avatar": "...", "color": "...", "createdAt": 0, "online": false } ],
  "sessions": {
    "<sessionId>": { "creatorId": null, "participantIds": ["..."], "updatedAt": 0 }
  },
  "authors": { "<rpcId>": "<userId>" },
  "typing": ["<userId>"],
  "onlineCount": 0
}
```

| 字段 | 类型 | 语义 / 上限 |
|---|---|---|
| `me` | `PublicUser` | 当前 token 对应用户；成功响应中**不会为 null**（token 指向不存在的用户时先返回 401）。客户端仍按可空处理 |
| `now` | `number` | Host 时钟，Unix 毫秒；客户端当前不读 |
| `users` | `PresenceUser[]` | 全部账号，无数量上限，顺序不保证 |
| `sessions` | `{ [sessionId]: SessionRecord }` | 最多 400 条，按 `updatedAt` 降序；只含至少有一条归属消息（或有 creator）的会话 |
| `authors` | `{ [rpcId]: userId }` | **只含请求指定的会话**；未带 `sessionId` 时为空对象；每会话最多 600 条 |
| `typing` | `string[]` | **只含请求指定的会话**；当前在输入的用户 id；8 秒过期；可能包含尚未成为参与者的人；顺序不保证 |
| `onlineCount` | `number` | `users[].online` 为真的数量；客户端只存不渲染 |

`SessionRecord`：

| 字段 | 类型 | 语义 |
|---|---|---|
| `creatorId` | `string \| null` | 会话第一条用户消息的作者；`null` = 未知/未归属，**不是**“没有创建者” |
| `participantIds` | `string[]` | 在该会话有归属消息的用户 id；去重；**顺序不属于契约**（重启后来自 SQLite 行序，见 §7-D2） |
| `updatedAt` | `number` | 最近一次归属/创建者判定时间（毫秒）；不随资料修改变化；仅用于快照排序与清理 |

`authors` 的键是 DSH 消息的 `source.rpcId`，值是该消息作者的 `userId`。键缺失 = 该消息未归属（不是匿名用户，也不是作者为空）。

### 4.4 客户端实际读的字段

| 线上字段 | 客户端读 | 用途 |
|---|---|---|
| `me` | 是 | 身份条、成员列表“我”、对话框编辑态 |
| `now` | 否 | — |
| `users[]` | 是 | id、username、avatar、color、online |
| `users[].createdAt` | 否 | — |
| `sessions[].creatorId` | 是 | 头部创建者、侧栏标记、成员面板 |
| `sessions[].participantIds` | 是 | 头部头像栈、成员面板 |
| `sessions[].updatedAt` | 否 | Host 排序用 |
| `authors[rpcId]` | 是 | 消息作者行 |
| `typing` | 是 | 成员面板“正在输入” |
| `onlineCount` | 是（只存） | 无座位渲染 |

客户端发起的 op：`register`、`login`、`changePassword`、`updateProfile`、`state`、`claim`、`typing`、`logout`。`openSession` 没有调用点。

### 4.5 请求值约束

| 字段 | 规则 | 非法时 |
|---|---|---|
| `username` | `String.prototype.normalize('NFKC').trim()`；`/^[^\s\u0000-\u001f\u007f]{2,32}$/u`；再截到 32 | 注册 400 `invalid-username`；登录 401 `bad-credentials` |
| `password` | 字符串，`length` 8–128（UTF-16 单元） | 注册/改密 400 `weak-password`；登录 401 `bad-credentials` |
| `avatar` | 字符串，trim 后 1–16 | 注册回落 `🦊`；改资料保留旧值；**不报错** |
| `color` | 必须精确等于 8 个枚举值之一 | 注册回落调色板；改资料保留旧值；**不报错** |
| `sessionId`（`state`） | 非空字符串；非字符串/空串按“未指定”处理 | 不报错 |
| `sessionId`（`openSession`/`claim`/`typing`） | 字符串，截到 200 字符 | 空/非字符串 → 400 `invalid-session` |
| `text`（`claim`） | 字符串，trim 后截到 20,000 字符；非字符串按 `''` | 不报错；超长静默截断（见 §7-D3） |
| `active`（`typing`） | 严格 `=== true` 才置为输入中 | 其他值一律清除 |
| `token` | 字符串；空串视为无 token | 401 `unknown-identity` |

## 5. 持久化映射

数据库：`$DSH_HOME/multiuser-collab/state.sqlite`（可用 `config.databaseFile` 覆盖），WAL，`busy_timeout=3000`，文件与 `-wal`/`-shm` 在创建和每次写入后 chmod `0600`。无外键，无级联删除。

| 线上 | 表.列 | 约束 |
|---|---|---|
| `user.id` | `users.id` | `TEXT PRIMARY KEY` |
| `user.username` | `users.username` | `TEXT UNIQUE NOT NULL`；SQLite 默认 BINARY 比较 |
| —（永不上线） | `users.password_hash` | `TEXT NOT NULL`，`scrypt$N$r$p$salt$hash`（base64url） |
| `user.avatar` | `users.avatar` | `TEXT NOT NULL` |
| `user.color` | `users.color` | `TEXT NOT NULL` |
| `user.createdAt` | `users.created_at` | `INTEGER NOT NULL`（毫秒） |
| `token` | `tokens.token` | `TEXT PRIMARY KEY` |
| `token → userId` | `tokens.user_id` | `TEXT NOT NULL`（无外键） |
| `sessionId` | `sessions.session_id` | `TEXT PRIMARY KEY` |
| `SessionRecord.creatorId` | `sessions.creator_id` | `TEXT`，可 NULL |
| `SessionRecord.updatedAt` | `sessions.updated_at` | `INTEGER NOT NULL` |
| `SessionRecord.participantIds[]` | `participants(session_id, user_id)` | 复合主键 |
| `authors[rpcId]` | `messages(session_id, rpc_id, user_id)` | 复合主键 `(session_id, rpc_id)` |
| — | `meta(key, value)` | 目前只有 `initialized=1`；**没有 schema 版本** |

加载期过滤（`store.load()` + `sanitizeState` + `reconcileParticipants`）：

1. token 指向不存在用户 → 丢弃该 token 行。
2. creator / participant / message 引用不存在用户 → creator 置 null，其余行丢弃。
3. `usernames` 映射在内存中按 `username.toLowerCase()` 重建；大小写不同的重复行只保留先遍历到的那一个。
4. `reconcileParticipants`：没有归属消息的 participant 删除；creator 无归属消息则置 null；creator 为 null 且无 participant 的会话记录删除。
5. `legacy` 检查：任一用户缺 `username`/`passwordHash` 字符串 → `store.wipe()` 清空 users/tokens/sessions/participants/messages（见 §6 的实际可达性）。

## 6. 迁移相关事实（供 §9 引用）

1. 版本与库形状：
   - `0.1.0`（首次引入 SQLite）：`users` 含 `name TEXT NOT NULL`、`username TEXT UNIQUE`（可空）、`password_hash TEXT`（可空）；
   - `0.2.0`：同一形状，但要求所有账号都有凭据，启动时对无凭据身份执行 `store.wipe()`；
   - `0.3.0` 起：`users_v2` 重建为当前形状（`username NOT NULL UNIQUE`，去掉 `name`）。
2. 当前启动路径：`openStore()` 建表 → 若 `users` 有 `name` 列则在一个 `BEGIN IMMEDIATE` 里建 `users_v2`、`INSERT OR IGNORE ... SELECT`、`DROP TABLE users`、rename → `store.load()` → `legacy` 判断（§5.5）→ `sanitizeState` → `reconcileParticipants`。
3. **实际行为与 §9 描述不一致**：`users_v2` 的 SELECT 带 `WHERE username IS NOT NULL AND password_hash IS NOT NULL`，无凭据的旧行在重建阶段就被删除，`legacy` 检查随后看不到它们，`wipe()` 不会触发。结果是“静默丢弃这些账号及其 token/归属”，不是“整体清空后重新注册”。已用 0.1 形状的临时库验证。
4. `COALESCE(NULLIF(username,''), name)` 的 `name` 回退只对“username 为空串”生效；`username IS NULL` 的行在 WHERE 阶段已被排除，回退不会发生。
5. 重建使用 `INSERT OR IGNORE`：目标表 `username UNIQUE` 冲突的行会被跳过（BINARY 比较，仅精确同名冲突）。
6. 大小写重复账号（`Bob` / `bob`）能通过旧表的 UNIQUE 进入当前库；加载后内存映射只认第一个，第二个账号仍可用旧 token，但无法再登录。迁移脚本必须检测。
7. 当前库没有 schema 版本：`meta` 只有 `initialized`；`emptyState().version = 3` 只在内存里，既不落库也不读回。迁移若要可重入/可回滚，需要新增 `meta.schema_version`。
8. 若库只有 `name` 而没有 `username`/`password_hash` 列（早于 0.1.0 的形状，未发布过），重建 SQL 会因缺列报错并中止启动；不会被当作 legacy 清空。
9. 备份必须同时处理 `state.sqlite`、`-wal`、`-shm`，且在 Host 停止时做（单进程写库，`busy_timeout` 只缓解锁竞争）。
10. `wipe()` 不清 `meta`；`initialized` 保留。

## 7. 偏差与冲突

| # | 现象 | 影响 | 建议 |
|---|---|---|---|
| F1 | `users[].online` 只在快照 users 上，`me` 没有 | 契约若定义一个 `User` 形状会自相矛盾 | 契约拆成 `User` 与 `UserWithPresence`；或给 `me` 也补 `online`（改动小） |
| F2 | `changePassword` 旧密码错误返回 401 `bad-credentials`，与“401 = token 无效”冲突 | 契约无法要求客户端“见 401 即登出”；当前客户端只在 `state` 401 时清身份 | 改 403 `bad-credentials`（D1） |
| F3 | 非法 `avatar`/`color` 在 `updateProfile` 静默保留旧值；§7 V15 写的“非法头像 → 400”不成立 | 契约错误表缺少该分支；客户端无法得知未生效 | 契约写明“部分更新、非法值忽略”；若要求 400，需新增错误码 |
| F4 | `participantIds` 顺序来自 SQLite 行序，重启后可能变化 | 头部头像栈顺序会跳动；契约若声明有序则无法兑现 | 契约声明为无序集合（D2） |
| F5 | `openSession` 无客户端调用，仅保留给旧页面 | 契约需要弃用说明；保留即长期维护死代码 | 标注 deprecated，下一版删除（D4） |
| F6 | `claim.text` 超 20,000 字符静默截断 | 长文本精确匹配失败，退回 45 秒唯一候选，可能无作者 | 契约写明上限并由客户端同步截断（D3） |
| F7 | `state` 对非法 `sessionId` 静默忽略，`claim`/`typing` 返回 400 | 同一字段两种失败语义 | 契约按 op 分别写明；建议统一为“忽略/400”其中一种 |
| F8 | 迁移静默丢弃无凭据账号，`wipe()` 不可达 | §9 的破坏性说明与事实不符；用户可能以为“全部清空” | §9 按 §6 改写，并提供备份与影响清单 |
| F9 | 库内 `username UNIQUE` 是 BINARY，Host 唯一性是 lower case | 大小写重复行可被导入，后一个账号无法登录 | 迁移前检测并合并/改名；契约声明唯一性由 Host 保证 |
| F10 | `typing` 可能包含非参与者 | 成员面板只渲染参与者，这些 id 不显示 | 契约说明 typing ⊆ users，不保证 ⊆ participants |
| F11 | `me` 在 200 响应里不可达 null，但类型声明可空 | 客户端多一个不可达分支 | 契约可保留可空以兼容未来，注明当前不会为 null |
| F12 | `users` 无上限，快照随账号数线性增长 | 轮询成本；Q5 的量化基础 | 契约注明无上限，或加显式上限 |
| F13 | README 仍写身份条显示“本会话 N 人 · 在线 M”，实现只剩身份 chip | 用户文档过期 | 改 README（不属于 §8） |

## 8. 需要契约拍板

| # | 问题 | 选项 | 建议 |
|---|---|---|---|
| D1 | 401 是否只表示 token 无效 | 403 `bad-credentials` / 保留 401 并注明例外 | 403；401 唯一化后客户端可统一登出 |
| D2 | `participantIds` 是否有序 | 无序集合 / Host 保证首次归属顺序 | 无序；客户端已有成员面板排序，头部栈可再排 |
| D3 | `claim.text` 上限 | 20,000 并客户端截断 / 提高到消息上限 | 20,000 + 客户端同步截断 |
| D4 | `openSession` 去留 | 保留并标 deprecated / 立即删除 | 保留一个版本，标 deprecated |
| D5 | `updateProfile` 非法值 | 部分更新（现状）/ 400 拒绝 | 部分更新，契约写明 |
| D6 | `me` 是否补 `online` | 补 / 保持两种形状 | 补，统一 `User` 形状（需改 Host 一行） |

## 9. 不在本稿范围

- §8 的契约措辞、错误码命名与兼容承诺；
- §9 的迁移步骤、备份/回滚流程、发布说明；
- §10 的文案与状态矩阵（见 `docs/client-states.md`）。
