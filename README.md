# dsh-multiuser-collab

让一个共享的 DSH 实例具备“团队感”：每个人有自己的昵称和头像，会话头部显示创建者与参与者，用户消息上方显示作者。

这是一个本地 bundle（`dsh.bundle.patch` + `dsh.client`），安装后对当前 profile 的所有会话生效，重启后仍然存在。

## 功能

| 位置 | 表现 |
|---|---|
| 首次进入 | 弹出“加入协作空间”对话框：昵称 + 头像 + 颜色；可稍后再说 |
| 新建会话行（空会话 Hero） | 显示当前身份的紧凑头像/昵称，点击可修改身份 |
| 输入框下方 | 常驻一条“以 X 发言 · 本会话 N 人 · 在线 M”细条；有人打字时显示“X 正在输入…” |
| 会话头部标题旁 | 创建者（悬停显示 `创建者`）+ 参与者头像栈，超过 4 个显示 `+N`；点击打开成员列表 |
| 成员列表 | 创建者、参与者、在线/离线、正在输入，并标出“我”；修改身份弹窗里可“退出协作身份” |
| 侧栏空闲会话行 | 创建者的 15px 头像；悬停显示“创建者：X” |
| 用户消息上方 | 已归属消息显示作者头像 + 昵称（右对齐，与气泡一致） |

## 身份与数据

- 身份保存在各浏览器的 `localStorage`（`dsh.multiuser-collab.identity.v1`，含 `userId` 与一个随机 token）。
- Host 端状态默认写到 `$DSH_HOME/multiuser-collab/state.json`，可通过插件行 `config.stateFile` 覆盖。
- 插件不改变认证：所有浏览器仍然以 owner Peer 访问实例；这个 token 只防止成员之间随意冒名，不构成账号体系。
- 在线状态只在 Host 内存中维护（约 75 秒窗口），不落盘。
- 创建者 = 本会话第一条用户消息的作者。打开会话只记录“参与者”，因此共用同一个 New Session 草稿的其他人不会抢到创建者。
- 修改身份弹窗里的“退出协作身份”（需点两次确认）会删除该浏览器的 token、用户记录和参与者身份；如果它是某个会话的创建者，该会话的创建者会变成未知。
- 允许重名：同名成员用头像和颜色区分，成员列表里也会标出“我”。

## 消息归属如何工作

1. 浏览器观察到当前会话输入状态进入 `sending`（即用户按下发送、等待 Host 接收）时，把草稿文本作为一次 claim 发给 Host。
2. Host 监听 `session/event` 的 `user/message`：按同一会话 + 相同文本 + 时间窗匹配 claim，把该消息的 `source.rpcId` 记录到该用户。
3. 客户端轮询 `state`（约 2.5 秒），拿到 `rpcId → userId` 映射后，在 `conversation.chat.user.before` 座位渲染作者行。
4. 草稿非空且处于可输入阶段时，浏览器每 3 秒左右上报一次 `typing`；Host 只保留约 8 秒，收到消息归属时立即清除。

限制：

- 两位成员在同一会话几乎同时发送**完全相同**的文本时，可能归属到其中一人；否则按精确文本匹配。
- 图片/附件消息按空文本和时间窗匹配，准确度低于纯文本。
- 会话正忙时消息可能先进入队列；claim 会保留 12 分钟，等消息真正写入日志后再归属。
- 启用插件之前已经记录的消息没有作者；旧会话的创建者也保持未知。
- 带有非 owner `principal` 的消息（例如 LiveShare 观看者）不会覆盖，作者行留给原有归属逻辑。
- 这是识别层，不是安全边界：任何能打开实例的人都能以新昵称加入。

## 安装

插件已经通过 Plugin Manager 安装到当前 profile（本地目录链接）。后续修改源码后：

- Host 半：在 **Plugins** 里对该行重新启用（或重启 `dsh`）。
- Client 半：客户端 HMR 会推送新的 `client.js`，必要时刷新页面。

手动从目录安装：**Plugins** → **Add plugin** → 选择本目录。

## 配置

```yaml
- id: multiuser-collab
  name: '@local/dsh-multiuser-collab'
  config:
    stateFile: /path/to/state.json   # 可选，默认 $DSH_HOME/multiuser-collab/state.json
```

## 结构

- `index.js` — Host 半：身份注册、会话创建者/参与者、claim 匹配、`/multiuser-collab/rpc` 路由、状态文件持久化。
- `client.js` — 浏览器半：身份对话框、Hero/输入框身份条、头部参与者栈、侧栏创建者标记、消息作者行。
- `locale/{zh,en}.json` — Plugin Manager 的标题/描述。
- `icon.svg` — 插件图标（三个头像 + 对话气泡）。
- `cordis.patch.yml` — bundle patch，插入一行插件。
