# 设计：共享实例协作层（v0.3.4）

> 状态：设计同步草稿（2026-11-28）
> 分工：本文由多人共同维护，各节只写其余设计对它提出的接口与约束，不代写负责人内容。
>
> | 交付物 | 负责人 | 位置 | 依赖 |
> |---|---|---|---|
> | 架构、数据模型、Host 流程、信任边界、系统失败、验证 | lead | §1–7 | — |
> | API 契约 | 合作者 | §8 | §1–3 的约束；Q1/Q2/Q3 |
> | 迁移计划 | 合作者 | §9 | §3 表结构与已知漂移、§6 失败模式 |
> | Client 错误态与空态文案 | 合作者 | §10 | §8 的错误码（唯一来源） |
> | 待决问题 | 共同 | §11 | — |
>
> 当前分工：§8、§9、§10 由同一合作者承担。跨节规则：§8 是错误码唯一来源，§10 只引用不新增；§10 需要新后端字段时先改 §8；§9 只引用 §3 的事实，不重复建模。
>
> 对齐底稿（2026-11-28）：§8/§9 的线上与持久化字段事实见 `docs/api-fields.md`，§10 的状态机、错误映射与空态现状见 `docs/client-states.md`；两份底稿只列代码事实与待定项，不含契约/迁移/文案定稿。
>
> 实现：`index.js`（Host）、`store.js`（SQLite）、`client.js`（Browser）。

## 1. 背景与目标

一个 DSH 实例可能被一个团队共享：所有人用同一套访问令牌、同一个 owner Peer 打开同一个 Web UI。DSH 本身不区分“这是谁”，于是会话没有创建者、成员列表为空、每条消息都像是同一个人说的。

本 bundle 在共享层之上补一个**识别层**（identification layer）：

- 每个浏览器注册/登录一个账号（用户名 + 密码 + 头像/颜色）；
- Host 记录每个 Session 的创建者、参与者，以及每条用户消息的作者；
- Client 在会话头部、侧栏、消息上方、输入框下方渲染这些身份；
- 在线状态与“正在输入”只在内存里短暂保留。

| 编号 | 目标 |
|---|---|
| G1 | 同一实例内成员能互相辨认（头像/用户名稳定、唯一） |
| G2 | 归因准确：正常单人发送不误判，多人并发可解释 |
| G3 | 重启不丢身份与归属；失败可恢复 |
| G4 | 不改变 DSH 认证与权限模型，不引入外部服务/依赖 |

非目标：

- 访问控制、按用户隔离会话、管理员/邀请码/审计——当前所有浏览器仍是 owner Peer；
- 端到端加密、消息编辑历史、附件级归属；
- 跨实例联邦、实时推送（当前是轮询）。

关键约束：

1. **Host 与 Client 可独立更新**（bundle 重装 vs. 客户端 HMR）。契约必须容忍一端先升级：未知 `op` 只影响对应功能，旧页面仍能读 `state`。
2. **单 Host 进程独占一个 SQLite 文件**；不支持多进程写同一库。
3. 客户端 claim 只带文本（发送时未使用消息 `rpcId`），匹配只能发生在 Host。

## 2. 总体结构

```
Browser (React)                         Host (Cordis plugin)
┌──────────────────────────┐   POST    ┌─────────────────────────────┐
│ seats:                   │ /rpc      │ index.js                    │
│  composer strip          │──────────▶│  account ops / state / claim│
│  header creator+stack    │◀──────────│  typing / presence          │
│  sidebar creator mark    │  JSON     │  session/event subscription │
│  message author line     │           │        │                    │
│  dialogs (login/members) │  2.5s     │        ▼                    │
└──────────────────────────┘  poll     │ attribution engine          │
                                       │  claims / recentMessages    │
                                       └────────────┬────────────────┘
                                                    │ debounce 400ms
                                                    ▼
                                       SQLite state.sqlite (WAL, 0600)
```

- 唯一 HTTP 入口：`POST /multiuser-collab/rpc`，body `{ op, payload, token? }`；非 POST 返回 405。
- Host 订阅 DSH 的 `session/event`，只处理 `user/message`。
- Client 每 2.5s 轮询 `state`（页面隐藏时暂停）；归属后额外在 1.2s、3.5s 各补一次刷新。
- 无 WebSocket、无 SSE；在线状态是轮询的副作用。

| 文件 | 职责 |
|---|---|
| `index.js` | 账号、令牌、限流、归属匹配、快照、HTTP 路由、启动/关闭 |
| `store.js` | 建表、加载、全量 diff 写入、旧表重建、wipe |
| `client.js` | 身份对话框、五个渲染座位、claim/typing 上报、轮询与错误降级 |

## 3. 数据模型与不变量

### 3.1 持久化（SQLite）

| 表 | 主键 | 内容 | 备注 |
|---|---|---|---|
| `meta` | key | `initialized` | 目前没有 schema 版本号 |
| `users` | id | username, password_hash, avatar, color, created_at | username 唯一 |
| `tokens` | token | user_id | 每个设备一枚，明文 UUID |
| `sessions` | session_id | creator_id, updated_at | creator 可为 NULL |
| `participants` | (session_id,user_id) | — | 由归属派生 |
| `messages` | (session_id,rpc_id) | user_id | 只存归属，不存正文 |

密码哈希格式 `scrypt$N$r$p$salt$hash`（base64url）；校验用 `timingSafeEqual`，并对 N/r/p 设上限，防止被篡改的库变成内存炸弹。数据库文件（含 `-wal`/`-shm`）在创建与每次写入后 chmod 0600。

### 3.2 进程内（重启即丢）

| 结构 | 上限 | 过期 | 用途 |
|---|---|---|---|
| `presence` | 用户数 | 75s | 在线判断；任意已认证请求都会刷新 |
| `typing` | 用户数 | 8s | 用户当前正在输入的会话 |
| `claims` | 200 | 12min | 待匹配的“我发了这段文本” |
| `recentMessages` | 200 | 12min（仅未归属） | 等待 claim 的已落盘消息 |
| `loginFailures` | 按用户名 | 5min 窗口 / 60s 锁 | 登录限流 |

### 3.3 线上快照（`op=state`）

`{ me, now, users[], sessions{id:{creatorId,participantIds,updatedAt}}, authors{rpcId:userId}, typing[], onlineCount }`

- `users` 返回全部公开用户（不含哈希），每项附带快照时刻的 `online`；`me` 是不含 `online` 的公开用户，200 响应中不会为 null；
- `now` 是 Host 毫秒时钟（客户端当前不读）；
- `sessions` 只返回最近 400 条（按 `updatedAt` 降序）；
- `authors` 只返回请求所指定会话的映射；
- `typing` 只返回当前会话；
- `onlineCount` 由 Host 依 `presence` 计算。

### 3.4 不变量

| # | 不变量 | 保障点 |
|---|---|---|
| I1 | 用户名 NFKC 后大小写不敏感唯一，2–32 字符，无空白/控制字符 | 注册校验 + 内存 `usernames` 映射；库内 `username UNIQUE` 是二进制比较，不保证大小写唯一 |
| I2 | token 必须指向存在的用户，否则视为未登录 | 加载时过滤、`userOf` |
| I3 | participants ⊆ 有归属消息的作者 | 运行时只增；启动时 `reconcileParticipants` |
| I4 | creator = 会话第一条 `user/message` 的作者，且仅当该消息被本次归属命中 | `claimCreator` 读 live snapshot |
| I5 | 引用不存在用户的创建者/参与者/归属行在加载时被丢弃 | `sanitizeState` / `load` |
| I6 | 无创建者、无参与者、无消息的会话记录 1h 后删除 | `pruneStale` |
| I7 | 每会话归属最多 600 条，超出按插入顺序淘汰最旧 | `recordAuthor` |
| I8 | 快照最多 400 个会话 | `stateSnapshot` |
| I9 | 库文件 0600、WAL、写入单事务 | `store.js` |
| I10 | 同一数据库只有一个 Host 写入者 | 部署约定（`busy_timeout` 3s） |

已知漂移：I7 淘汰旧归属后不会同步移除对应 participant，I3 只在下次启动回算时重新成立。这是可接受的展示层误差，但迁移或巡检脚本不能假设库内 `participants` 与 `messages` 永远一致。

## 4. 关键流程

### 4.1 账号与会话

1. **注册**：用户名 + 密码 + 可选头像/颜色；`username-taken` 409，`invalid-username`/`weak-password` 400；成功即签发 token 并返回公开用户。
2. **登录**：同用户名 5 分钟内失败 5 次后锁定 60s（429）；成功清空失败计数并签发新 token。
3. **恢复**：Client 从 `localStorage['dsh.multiuser-collab.identity.v1']` 读取 `{userId, token}`，每次 `state` 带上。401 → 清除本地身份并回到匿名态。
4. **改密**：校验旧密码；成功后吊销该用户除当前 token 外的全部 token。
5. **退出**：删除当前 token，并从 presence/typing 中移除；不改动历史归属。
6. 没有 token 过期、续期、全设备下线、账号删除/改名。

协议要求：Host 对未知/被吊销 token 一律 401；Client 收到 401 必须丢弃本地身份。Client 的状态划分与用户可见文案见 §10。

### 4.2 消息归属（核心）

```
composer.phase: plain ──(发送)──▶ sending
        │                          │
        │ draft 文本               └─ POST claim {sessionId, text}
        ▼                                      │
   POST typing(active)                         ▼
                                     claims[]（12min，最多 200）
                                               ▲
DSH 日志: user/message ──▶ session/event ──────┘
        │                        │
        │ source.kind ∈ {user,retry}
        │ source.principal 存在 → 跳过（其他驱动已归属）
        ▼
   recentMessages（12min，200）
        │
        ├─ 精确文本匹配（最新 claim 优先）
        ├─ 否则：45s 内该会话唯一候选 → 采用
        ▼
   recordAuthor(rpcId→userId) + addParticipant + claimCreator
        ▼
   Client 下一次 poll / refreshSoon 渲染作者行
```

匹配规则：

- 文本取消息中所有 `text` block 拼接并 trim；图片/附件消息文本为空。
- 精确匹配优先；同文本多条 claim 取最新一条。
- 无精确匹配时，仅当 45s 内该会话恰好只有一个候选 claim 才采用（覆盖附件、轻微文本差异）。
- claim 匹配成功即删除；未匹配的保留 12 分钟，以覆盖“会话忙、消息排队”的情况。
- 新 claim 到达时会重扫 `recentMessages`，补匹配先落盘、后到达 claim 的消息。

创建者判定：不把“打开会话”当创建，因为 New Session 草稿是 workspace 级、所有浏览器都会落到同一个草稿；只有第一条用户消息落盘并被归属时，才把其作者记为 creator。若第一条消息早于插件启用（没有 `rpcId` 可匹配），creator 永远为空。

归因失败即“无作者”：消息本身不受影响，UI 不渲染作者行。

### 4.3 在线与正在输入

- 任意带有效 token 的请求都会刷新 presence；75s 无请求即离线。隐藏标签页停止轮询 → 约 75s 后在其他端显示离线。
- “正在输入”：输入阶段为 `plain` 且草稿非空时上报，节流 3s；Host 保留 8s，归属成功立即清除。停止输入后最多 8s 消失（不会持续心跳）。
- 在线/输入都不落盘，重启清空。

### 4.4 Client 渲染座位

| 座位 | 数据来源 | 交互 |
|---|---|---|
| 输入框下方身份条 | `me` | 点击开身份/账号对话框 |
| 会话头部创建者 + 参与者栈 | `sessions[id]` + `users` | 超过 4 个折叠 `+N`；点击开成员列表 |
| 侧栏空闲会话行 | `sessions[id].creatorId` | 悬停显示创建者 |
| 用户消息上方作者行 | `authors[rpcId]` | 仅已归属消息显示 |
| 成员列表 | `users` + `online` + `typing` | 标出“我”；可改资料/改密/退出 |

作者行只在 `authors` 中存在该 `rpcId` 时出现；未归属、空成员、离线等状态如何呈现由 §10 定义。

## 5. 信任边界与安全

**这一层是识别，不是授权。** 所有浏览器仍是 owner Peer；插件 token 只用于“不让同事随手冒用我的名字”，挡不住有意攻击者。任何能打开实例的人都能注册新账号并以任意文本发言。

| 面 | 现状 | 风险/说明 |
|---|---|---|
| 传输 | 明文 HTTP（取决于部署） | 密码与 token 明文过网；必须靠 HTTPS/反代兜底 |
| 令牌 | localStorage 明文、无过期、无轮换 | XSS 或共享设备可直接盗用；退出只吊销当前设备 |
| 密码 | scrypt(N=16384,r=8,p=1)，16B 盐，64B 输出 | 参数可调；旧哈希仍可验证 |
| 登录限流 | 进程内、按用户名 | 重启清零；无法防分布式撞库；存在用户名枚举 |
| 注册 | 开放、无配额 | 可无限建号，撑大 users 与快照 |
| 归属欺骗 | claim 只凭文本 | 可预先发送同文本抢归属；空文本（附件）更易命中 |
| 请求体 | 256KiB 上限、JSON 解析 | 响应无上限（全部 users + 400 会话 + 600 归属） |
| 存储 | `$DSH_HOME/multiuser-collab/state.sqlite`，0600 | 含哈希与 bearer token，应按机密文件对待；无静态加密 |
| principal | 已有非 owner principal 的消息跳过 | 为 LiveShare 等驱动保留归属权 |

结论：该设计适合“互相信任的小团队 + HTTPS”，不适合作为对外多租户或权限系统。若需要后者，属于新设计（见 Q1）。

## 6. 失败模式

本表描述 Host 与协议层的事实；其中涉及用户看到什么提示、状态如何呈现的部分，统一由 §10 定义。

| 触发 | 表现 | 恢复 |
|---|---|---|
| Host 重启 | presence/typing/claims 丢失；已归属仍在库中 | 下一次 poll 自动恢复；排队中的 claim 丢失，消息可能无作者 |
| SQLite 写失败 | 日志警告，`dirty=true`；内存继续服务 | 下一次变更或关闭时重试；期间崩溃会丢最后一次成功写之后的归属 |
| Client 401（token 被吊销/库被清） | Host 返回 401；Client 必须丢弃本地身份，呈现见 §10 | 重新登录 |
| 非 401 请求失败/超时 | 快照保留、状态可标记为不可用；呈现见 §10 | 轮询自动重试 |
| 页面隐藏 | 停止轮询 | 切回前台立即刷新 |
| 两条完全相同文本 | 精确匹配取最新 claim | 可能记到后发者；无法完全消除 |
| 附件/空文本 | 仅靠 45s 唯一候选 | 多人同时发附件时可能无作者或错配 |
| 消息排队 >12min | claim 与待匹配消息均过期 | 作者缺失 |
| LiveShare 等非 owner principal | 插件跳过 | 沿用原有归属逻辑 |
| 旧库含无凭据身份 | 启动时整体清空 | 需重新注册；旧归属丢失（详见迁移计划） |
| Client/Host 版本不一致 | 未知 op 返回 400；旧页面按自身字段渲染 | 契约需保证快照字段只增不减 |
| 多 Host 进程共库 | SQLite busy/锁 | 不支持，需单进程部署 |

## 7. 验证

当前仓库没有自动化测试；以下矩阵建议落成 Playwright（两个 browser context）+ Node 单测（store 与匹配函数）。

| # | 场景 | 预期 |
|---|---|---|
| V1 | 空库注册 → 刷新页面 | 身份保持；快照 `me` 正确 |
| V2 | 重启 Host | 账号、token、创建者、参与者、作者行全部保留 |
| V3 | 双浏览器 A/B 先后发言 | 各自作者行正确；A 为创建者；B 进入参与者 |
| V4 | 双人几乎同时发不同文本 | 不串作者 |
| V5 | 双人几乎同时发相同文本 | 可复现的已知误配（取最新 claim），记录而非失败 |
| V6 | 附件消息 | 单人时能归属；双人并发时允许无作者 |
| V7 | 会话忙、消息延迟落盘 | claim 在 12min 内仍能归属 |
| V8 | 隐藏标签页 90s | 其他端显示离线；切回后恢复在线 |
| V9 | 输入中/停止 | 3s 内出现，8s 内消失 |
| V10 | 错误密码 ×5 | 第 6 次 429；60s 后恢复 |
| V11 | 改密 | 其他设备 401 并回匿名；当前设备仍可用 |
| V12 | 数据库权限/损坏 | 文件 0600；损坏时启动失败可见日志，不静默清库 |
| V13 | 归属超过 600 条 | 最旧作者行消失；参与者不回退（已知漂移） |
| V14 | 400 个以上会话 | 快照截断，不报错 |
| V15 | 超大 body / 非法用户名 | 413 / 400，进程不崩；非法头像/颜色静默回落，不报 400 |

## 8. API 契约（合作者负责）

本节待补。为保证其余设计可落地，契约至少需要明确：

1. **认证与错误**：token 放在 body 还是 header；401 的语义；完整错误码集合（尤其 `too-many-attempts`、`username-taken`、`unknown-identity`）——§10 的文案表以这里为唯一来源。
2. **操作集与幂等**：注册/登录/改密/改资料/state/claim/typing/logout/openSession 的请求与响应 schema；`claim` 是否接受客户端幂等键（见 Q2）。
3. **快照契约**：`state` 必须一次返回五个座位所需全部数据；`authors` 以 `rpcId` 为键、仅当前会话；截断上限与顺序是契约的一部分；字段只增不减，未知字段客户端忽略。
4. **归属语义**：claim 的生命周期、精确/模糊匹配规则由 Host 拥有；契约需允许未来增加 `rpcId` 而不破坏旧客户端。
5. **在线语义**：presence 是 `state` 的副作用，没有独立心跳；契约需说明“多久算离线”。
6. **版本兼容**：Client 与 Host 独立升级；未知 `op` 必须安全失败；旧客户端遇到新字段不崩。
7. **限制与状态码**：256KiB body、用户名/密码/头像边界，以及 400/401/405/409/413/429/500 的触发条件。
8. **弃用路径**：`openSession` 当前仅为旧页面保留，契约需标注只读/将移除。

## 9. 迁移计划（合作者负责）

本节待补。现有启动路径与迁移相关的事实（供计划引用）：

- 启动时 `store.load()` → 若存在无凭据的旧身份，`store.wipe()` 清空 users/tokens/sessions/participants/messages，账号从零开始（刻意破坏性，不回填）。
- `users` 表若含旧 `name` 列，会在一个 `BEGIN IMMEDIATE` 事务里重建为 `users_v2`（username 回退到 name），再 rename；失败回滚。
- 加载后 `reconcileParticipants` 会剔除“没有归属消息的参与者/创建者”，并删除完全空白的会话记录；这可能改写旧数据。
- 目前没有 schema 版本号；`meta.initialized` 只标记“已初始化”。
- token 是长期 bearer 凭据，迁移必须决定是否保留（保留则旧设备免登录，泄露面延续）。
- 迁移必须保持：用户名唯一性（NFKC + lower）、引用完整性（I2/I5）、文件 0600、单事务、可备份/可回滚。
- 破坏性步骤需在 README 与发布说明中写明“会丢什么”，并提供迁移前备份指引。

## 10. Client 错误态与空态文案（合作者负责）

本节待补：五个座位在“非正常”和“无数据”下的状态定义、触发/恢复条件，以及 zh/en 文案。

现状事实（供改写，不必保留）：

- `client.js` 的 `status` 只有 `boot | anonymous | ready | offline`；非 401 失败会写入 `lastError`，但当前没有任何座位读取；`locale` 中的 `window.offline` 键未被使用。
- 401：`refresh()` 清空 localStorage 并回到 `anonymous`；身份对话框在 `status === 'anonymous' && !dismissed` 时自动打开。
- 账号错误码目前映射在 `AUTH_ERROR_KEYS`（`username-taken`、`invalid-username`、`weak-password`、`bad-credentials`、`too-many-attempts`）；未知错误回落 `join.error` / `editor.error`。
- 已有空态：成员面板 0 行时显示 `members.empty`；身份条在 `me === null` 时显示 `bar.join`。其余空数据（创建者未知、作者未归属、`typing` 为空、`onlineCount === 0`）直接不渲染。
- 座位渲染：`SessionParticipants`、`SessionRowCreator`、`MessageAuthor` 在无数据时返回 `null`，不占位。

必须覆盖的输入：

| 类别 | 输入 |
|---|---|
| 客户端状态 | 首次加载、匿名、已登录、轮询失败/离线、401 被登出、提交中、提交失败、提交成功 |
| 表单错误 | 5 个账号错误码 + 未知错误 + 网络失败 + 413/500 |
| 空数据 | 新会话无成员、creator 未知、有创建者但参与者为空、消息未归属、无人在线、无人输入、全新实例无用户 |
| 数据语义 | `creatorId === null` = 未知/未归属，不是“没有创建者”；`participantIds: []` = 尚无归属消息，不是“没有参与者”；`authors[rpcId]` 缺失 = 未归属，不是“匿名” |

约束：

- 不新增后端字段；若状态机需要新信息，先改 §8。
- 文案 zh/en 成对，沿用 `locale` 的 key 风格；错误要能区分凭证错误、限流、网络失败、服务端错误。
- 401 目前是静默回匿名（无提示）；是否提示、提示放在哪个座位，由本节决定。
- §7 的 V8/V10/V11 只验证行为；每个状态的文案与可达性断言由本节补充。

交付物：座位 × 状态矩阵、zh/en 文案表、现有 key 的增删/改名清单、每个状态的触发与恢复条件。

## 11. 待决问题

| # | 问题 | 影响 |
|---|---|---|
| Q1 | 目标只是“把现状设计文档化”，还是要演进为真实访问控制（登录门禁/角色/邀请）？ | 决定本文是基线还是 v0.4 设计 |
| Q2 | 是否让 Client 在 claim 中带上客户端生成的 `rpcId`/幂等键（需 Host RPC 暴露）？ | 可从根上消除同文本误配与重复 claim |
| Q3 | token 是否加过期/轮换/全设备吊销？ | 安全边界与契约、迁移都受影响 |
| Q4 | 是否需要账号改名/删除？用户名同时是登录名与显示名 | 涉及唯一索引与历史归属展示 |
| Q5 | 快照全量 users + 400 会话在多大团队/多少会话下仍可接受？ | 轮询成本；可能需要增量接口 |
| Q6 | 归属 600 条上限淘汰后 participant 不回退，是否要在巡检/启动时统一？ | 数据一致性 vs. 展示稳定 |
| Q7 | `loginFailures` 只增不减（失败的陌生用户名永久占内存），是否加定期清理？ | 长时间运行的 Host 内存 |
| Q8 | SQLite 写失败只在下次变更时重试，是否加退避重试？ | 崩溃窗口内的归属丢失 |

## 12. 参考

- `README.md`：面向使用者的行为说明与限制
- `docs/industry-practices.md`：业界多用户共享 agent 的实践调研（2026-11），§6 有与本设计的逐条对照
- `index.js` / `store.js` / `client.js`：实现
- `.review/contact.html`：README 截图审视页

## 13. v0.5：账号成为第二凭据（已实现）

### 决策

保留 DSH 的访问令牌，不替换、不禁用；账号密码作为**第二套准入凭据**注册到 DSH 的凭据链上。两者都能把浏览器送进同一个实例，令牌优先。

| 项 | 决定 | 理由 |
|---|---|---|
| 凭据位置 | `ctx.connection.authentication.register()` | DSH 唯一受支持的认证接缝；插件拿不到进程 token，也无法铸造 token |
| 与令牌的关系 | 令牌 provider 先注册先匹配；账号 provider 只在前者返回 `undefined` 时命中 | 零改动保留令牌、`/connect`、扫码配对与启动 URL |
| Peer | 账号请求共用一个 owner Peer（`createPeer({principal:{kind:'owner'}})`） | 与令牌插件的浏览器 Peer 同构；账号不改变权限模型 |
| 门禁 | `webserver/request` 拦截 `/` 与 `/index.html`；`?token=`、`?login=qr` 直接放行；其余请求先 `connection.admit()` 探测，只有 401 才渲染账号页 | `/` 已被 remote-connection 精确占用，不能重复注册路由；403/503 必须保留 DSH 自己的语义 |
| 页面 | `/multiuser-collab/login`（匿名，GET 页面 + POST 登录） | 页面必须在准入之前可达；也是 `?invite=` 链接的落地页 |
| 表单端点 | `POST /multiuser-collab/register`、`POST /multiuser-collab/logout`（均匿名） | 注册/登出在“还没有账号”时也必须可用 |
| 凭据形态 | `HttpOnly; SameSite=Lax` cookie `dsh-collab-session`，服务端只存 SHA-256 | 页面不接触凭据；Lax 让外链首访仍带 cookie（令牌是 Strict） |
| 有效期 | 默认 30 天绝对有效，`sessionMaxAgeDays` 可调；签发时清理过期会话 | 与令牌 cookie 对齐 |
| 注册 | 默认 `registration: open`：任何能访问端口的人都能建号并登录。`registration: invite` 时首个账号用终端打印的首次设置码，之后凭一次性邀请码（7 天，最多 200 个） | 账号是准入与识别而非权限分级；开放注册的边界是网络暴露面，收紧时切换为 invite |
| 登出 | 删会话行 + 过期账号 cookie + 过期本浏览器的 `dsh-auth-*` cookie | 让“退出登录”真的退出，而不只是丢掉账号身份 |
| 身份解析 | RPC 按 cookie 解析；401 = “没有账号身份”，准入失败由门禁处理 | 区分“进不来”与“进来了但没登录协作账号” |

### 已知坑

- **表单 Origin**：Chromium 在文档 `referrer-policy: no-referrer` 下把表单 POST 的 `Origin` 序列化成 `null`，会被 DSH 的信任栅栏判 403。页面因此使用 `same-origin`（响应头与 meta 一致）。
- **注册节流**：注册尝试按来源地址计数；`invite` 模式下邀请码错误也计数，避免把邀请码当口令爆破。用户名枚举仍然存在（`username-taken`）。
- **策略下发**：状态快照与 401 `no-account` 响应都带 `registrationOpen`，否则只持令牌的浏览器看不到该标志，会继续显示邀请码输入框。
- **令牌不可吊销**：登出只清浏览器 cookie；进程 token 存活到 Host 重启。
- **多入口**：令牌 URL、`/connect`、扫码配对、账号密码四扇门并存；认证强度取最弱的一扇。
- **跨站导航**：DSH 的信任栅栏对 `Sec-Fetch-Site: cross-site` 一律 403（包括匿名页面），所以从聊天软件点开邀请链接会被拦。邀请码可以手输，链接需要粘贴；这是既有策略，插件不绕过。

### 成员目录与按人筛选（v0.6）

| 项 | 决定 |
|---|---|
| 入口 | 侧栏底部 `sidebar.footer.action`（与 Settings 同排）+ 会话成员面板里的「成员」按钮 |
| 目录内容 | 所有账号，按在线优先、用户名排序；每人是「创建 N · 参与 M」，展开列出会话标题（取自 `ctx.sessions.list.byId[id].displayTitle`），点击用 `ctx.uiWorkspace.openSession` 打开 |
| 筛选 | 目录里按人切「创建 / 参与」，结果写进 store 的 `sessionFilter` |
| 生效方式 | 侧栏是单个 single slot（外部只读），因此不改它的渲染：给不匹配的 `[data-row-key="session:<id>"]` 行加 `data-muc-hidden`，用一行 CSS 隐藏；`MutationObserver` 监听列表区重渲染后重标 |
| 清除 | 目录里的筛选条「清除筛选」；侧栏按钮显示该成员名字 + 一个活动点 |
| 退化 | 若 `data-row-key` 或列表容器改名，筛选静默失效（行不隐藏），不影响其他功能 |

### 未做（留待后续）

- 按账号创建独立 Peer（可用于真实作者归属）。
- 角色与按账号的权限（DSH 的 `Principal` 目前只有 `owner`）。
- 删号、改名、找回密码、全设备下线界面。
- 未归属会话的归属补录（筛选时它们不可见）。
- 会话列表/管理页（当前邀请只能在身份 chip 里生成）。
