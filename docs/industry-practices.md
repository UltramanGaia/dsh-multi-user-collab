# 业界实践：多用户共享一个 Agent 的协作设计

> 调研时间：2026-11。范围：**多个真人共用同一个 agent / 同一个工作区**的产品与研究，不含 agent-to-agent 协议（A2A、MCP）本身。本文只回答“业界怎么做、哪些被验证过、哪些是教训”，不代替 `design.md` 做决策。
>
> 证据分级：**产品事实**（官方文档，高）／**研究结论**（论文与综述，中高）／**工程经验**（厂商或从业者博客，中）。所有外链在 §10 汇总。

## 0. 结论先行

共享 agent 的难点不在“多用户”三个字，而在单用户假设被打破后的五件事：**谁在说、谁该看到、指令打架、记忆串门、谁负责**。业界收敛出的十条实践：

| # | 实践 | 一句话 | 主要来源 | 对本项目 |
|---|---|---|---|---|
| 1 | Agent 有自己的身份，代表用户行事时显式署名 | “on behalf of [user]”；AI 生成且未经人审的内容要标注 | Slack agent design | 部分适用（本项目 agent 唯一） |
| 2 | **模型必须知道谁在说话**，不能只让 UI 知道 | 说话人身份要进上下文，不只是进数据库 | MUCA、Slack `event.user` | **关键缺口** |
| 3 | 可见性按“请求者能看到什么”裁剪 | 用户打不开的文件，agent 也不能拿来当上下文 | Microsoft 权限裁剪、Slack 数据边界 | 不适用（全员 owner），但要知道代价 |
| 4 | 私密信息走私密通道 | DM、私有频道、仅自己可见，不落公共流 | Slack agent design | 缺口 |
| 5 | 共享状态用分布式系统原语 | 版本号/乐观锁、事件日志、必要时 CRDT | 工程实践（§5.4） | 部分已有（SQLite 单写者） |
| 6 | 归因是 DAG，不是一个指针 | 指令 ID → 上下文 → 动作，可回溯“跟了谁的话” | 工程实践（§5.5） | 缺 instruction 维度 |
| 7 | 共享记忆默认按 owner 硬隔离 | 只在检索后按所有权过滤才可靠 | MemLeak（2026） | 暂不适用，若引入记忆必读 |
| 8 | 不可逆动作必须显式确认，且记录“谁批准” | 渐进式信任：先窄后宽，Always allow / Allow once / Deny | Slack governance | DSH 有审批，但缺共享语义 |
| 9 | 审计事件结构化 | user_id、agent_id、session、tools_called、outcome、model | Slack governance | 只有归属表 |
| 10 | 一个任务一个空间，产物与对话分离，完成后闭环 | 任务频道 + artifacts 面板 + 回原线程收尾 | Slack code channels | Session 即空间，缺回链 |

如果只记一句：**业界的“多用户 agent”不是给单用户 agent 加个用户名，而是把它当分布式系统 + 多人对话系统重新设计。**

---

## 1. 问题空间：单用户假设在哪里碎掉

多数 agent 框架的隐含架构决策是：**agent state 是一个可变对象，session 是隔离单元**。这个假设在单用户下完美，在共享下会静默失效——两个人在同一秒给出矛盾指令，后写的覆盖先写的，agent 不报错，甚至不知道自己覆盖了谁（[TianPan, 2026-04](https://tianpan.co/blog/2026/04/16/multi-user-shared-agent-state)）。

共享之后暴露的五个问题：

| 问题 | 单用户时 | 共享时 |
|---|---|---|
| 身份 | 只有“我” | 谁说的？agent 能不能区分？ |
| 可见性 | 我能看的=agent 能看的 | A 的私密上下文会不会被 B 看到？ |
| 并发 | 串行 | 矛盾指令、丢失更新、谁赢？ |
| 记忆 | 一份记忆属于一个人 | 跨用户语义串味（向量检索天然会） |
| 责任 | 我做的 | agent 代表谁做的？谁批的？ |

---

## 2. 三种产品形态，借不同的经验

| 形态 | 代表 | agent 的位置 | 可见性边界 | 身份模型 |
|---|---|---|---|---|
| **频道型** | Slack、飞书、钉钉 | 群里的一个成员，@ 触发 | 频道/线程/DM | 每个成员 + 每个 app 都有 ID |
| **会话型** | 本项目（共享 DSH）、ChatGPT Team 项目、Claude 项目 | 整个工作区就是一个 agent | 会话 | 人类账号，agent 唯一 |
| **工作台式** | Microsoft 365 Copilot、Agent 365 | agent 嵌在既有权限体系里 | 继承 Graph/Entra 权限 | agent 是一等身份（Agent ID） |

本项目属于**会话型 + 共享 owner**：所有浏览器都是 owner Peer，插件补的是识别层。这决定了不能照搬频道型产品（它们有真正的成员权限），但可以借两样东西：**频道型的“可见性分区 + 听众意识”**，和**工作台式的“委托身份 + 权限裁剪”**。

---

## 3. 产品层：已经写进官方文档的做法

### 3.1 Slack：目前最完整的一套 agent 设计准则

Slack 的 [Agent design](https://docs.slack.dev/concepts/agent-design/) 把原则写成了可执行条款，值得逐条对照：

- **别让人分不清人和 agent**：名字按职能起（“Recruit Assistant”而不是拟人名），头像明显非人类，描述写“做什么”而不是“是什么”。
- **数据边界 = 用户边界**：“agent 不应该读取、访问或使用调用者本人无法访问的信息”；打不开的文件、听不到的会议转录，都不能拿来生成回答。
- **听众意识**：在频道里回答要意识到“可能有 DM 或其他频道的上下文不适合公开”；私密信息只走私密通道（DM、私有频道、ephemeral 消息）。
- **回复进线程**：频道里默认在线程里回，通知要合并，避免刷屏。
- **代表用户行事要留痕**：动作标注 “on behalf of [user]”；未经人审的自主产出要标注“AI 生成、未审阅”；App Home 提供“它替我做了什么”的复查面。
- **渐进式信任（bounded autonomy）**：默认收紧，随信任扩张；“Always allow / Allow once / Deny”三态授权是标准交互。
- **过程可见**：thinking steps、plan block、task card，把“在做什么、卡在哪”变成可读的 UI；工具调用按系统说人话（“查你的日历”而不是 `events.list`）。
- **失败要能续**：保留已完成的部分，给 2–3 个明确下一步（重试/改需求/升级），不要只丢一句“出错了”。

其中“**bounded autonomy**”这个词值得借用：给 agent 目标与自由度，但把“不需要问就能做什么”划清楚，并允许随信任扩大。

### 3.2 Microsoft：权限裁剪与 agent 一等身份

Microsoft 的路线不是“给 agent 加账号”，而是**让 agent 继承既有权限体系**：

- **权限裁剪（permission trimming）**：Copilot API 与 Graph 用同一套认证授权模型，响应只包含“登录用户有权访问”的内容；用户没权限的文件、会议转录，即使与问题高度相关也不会出现。敏感度标签、条件访问、Purview 审计默认生效（[Microsoft Learn](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/copilot-apis-security-authentication)）。
- **Agent 是一等身份**：Entra Agent ID 给每个 agent 独立身份，代表用户时走 OBO（on-behalf-of）令牌交换，令牌同时表达“用户是谁、哪个 agent 在代办”（业界通用的 `sub` + `act` 结构，见 §5.1），权限可按 blueprint 继承，且继承只在租户内生效（[Entra Agent ID OBO](https://learn.microsoft.com/en-us/entra/agent-id/agent-on-behalf-of-oauth-flow)）。
- **统一清单**：Agent 365 的 agent registry 把组织内所有 agent 收进一个清单，每条带身份、owner、权限、使用记录，用于观察、治理、隔离（[Microsoft](https://techcommunity.microsoft.com/blog/microsoftmechanicsblog/new-agent-365-controls-for-microsoft-admins/4552315)）。

这三件事合起来是一个判断：**多用户场景下，“agent 是谁、代表谁、能碰什么”必须由平台回答，不能由 prompt 回答。**

### 3.3 国内 IM 生态：机器人作为群成员的形态

飞书（智能伙伴 / aily）、钉钉、企业微信的通用形态是：**机器人是群成员，@ 触发，复用群与文档的既有权限**（形态观察，中置信度；飞书把智能伙伴定位为可对话访问数据、编排技能的应用平台，见[飞书智能伙伴文档](https://www.feishu.cn/hc/zh-CN/articles/318505042260)）。

这类形态的价值不在技术，而在**约定**：用户已经习惯“@ 一下 = 请它介入”“群 = 可见范围”“私聊 = 只有我俩”。共享工作区如果要降低理解成本，最好沿用这些约定，而不是发明新的。

### 3.4 代码协作型：一个任务一个空间

Slack 的 code channels 是“多人 + 一个 agent 做同一件事”的成熟样板（[Agent design §Code channels](https://docs.slack.dev/concepts/agent-design/)）：

- 从提出需求的那条消息**派生**出频道，提问者自动加入，隐私级别跟随原频道；
- **一个任务一个频道**，同一任务复用已有频道，不重复开；
- 产物进 **Artifacts 面板**（diff、PR、预览），消息只留问题、决策、进度；
- 有歧义就在频道里问、等人答；
- 完成后回**原线程**发一句摘要，再归档频道。

对本项目的映射很直接：Session 就是那个“任务空间”，但缺“产物与对话分离”和“回原处闭环”两件事。

---

## 4. 研究层：多用户对话 agent 的已知结论

### 4.1 3W：What / When / Who

MUCA（[arXiv:2401.04883](https://arxiv.org/abs/2401.04883)）把多用户 chatbot 与单用户 chatbot 的差别拆成三个设计维度：

- **What to say**：说什么（对谁有用、是否重复别人已说的）；
- **When to respond**：什么时候说（群聊里抢话是主要失败模式）；
- **Who to answer**：回答谁（addressee 判定）。

它的三个模块（Sub-topic Generator、Dialog Analyzer、Conversational Strategies Arbitrator）分别对应这三问，并配了一个多用户模拟器来加速调参。这个框架的价值是：**它把“群聊里 agent 该不该说话”从产品直觉变成了可分解的子问题。**

### 4.2 什么时候开口是有代价的

Multi-Party Chat（[arXiv:2304.13835](https://arxiv.org/abs/2304.13835)）用 MultiLIGHT 数据集评测模型在多人对话里的表现，指出成对训练的模型缺两样本领：**决定何时开口**，以及**产出同时 grounded 在多个角色上的连贯发言**。换句话说，群聊里的主要失败不是“说得不好”，而是“不该说时说 / 不知道在跟谁说”。同一时期 CHI 的研究（[Single or Multiple Conversational Agents?, CHI'18](https://dl.acm.org/doi/10.1145/3173574.3173765)）发现：单/多 chatbot 在对话内容上没有显著差异，但**多 chatbot 让用户更困惑**，用户会自发发明轮流发言的策略来组织对话。

→ 推论：如果未来在同一会话里放多个 agent（或让 agent 主动插话），先解决“谁在说、现在轮到谁”，否则用户会用“@”来自救。

### 4.3 群体级目标，不是单用户最优

2026 年的综述把这类系统命名为 **Group Conversational Agents（GCA）**，定义是“感知并干预群体级互动过程的对话系统，其逻辑针对群体互动属性，而不是为任何单个用户优化回答”（[Group Conversational Agents](https://hal.science/hal-05559067v1/file/Group_Conversational_Agents__formerly__Multi_party_Conversational_Agents_.pdf)）。这句话对共享工作区是个提醒：**agent 的优化目标应该是“这群人把事推进了”，不是“提问者满意”。**

### 4.4 共享心智模型：人也需要知道 agent 知道什么

人-AI 团队的综述一致认为，共享心智模型（SMM）质量与团队绩效相关；当前研究的障碍是术语不一致、缺少测量方法（[The role of shared mental models in human-AI teams](https://www.tandfonline.com/doi/full/10.1080/1463922X.2022.2061080)）。

落到产品上就是两句话：**人要能推断 agent 掌握了什么上下文**（Slack 的“基于这个线程……”“我只能看到这个频道”就是这个作用），**agent 要能推断团队里谁是谁、谁负责什么**。后者正是本项目最缺的。

---

## 5. 基础设施层：可直接借的六块

### 5.1 委托身份：`sub` + `act`

代表用户行事时，令牌必须同时表达“用户是谁”和“agent 是谁”。OAuth 的 on-behalf-of 模式用嵌套 claim（`sub` = 用户，`act.sub` = agent，见 RFC 8693）实现；IETF 已有针对 AI agent 的扩展草案，在授权请求里加 `requested_actor`、在令牌请求里加 `actor_token`，让“哪个 agent 在替谁做事”在同意、签发、审计三处都可见（[draft-oauth-ai-agents-on-behalf-of-user-01](https://www.ietf.org/archive/id/draft-oauth-ai-agents-on-behalf-of-user-01.html)）。

对本项目的意义：即使现在不做授权，“作者”也不该只是一个 userId，而应是 `{userId, principalKind, onBehalfOf?}` 的形状。**现在把字段留出来，比以后迁移便宜。**

### 5.2 权限裁剪（security trimming）

模式固定为三步：**以请求者身份取令牌 → 检索 → 在返回前按 ACL 再过滤一遍**。Microsoft 的“permission trimming”就是第三步的官方名字：没权限的内容不出现在响应里，哪怕它更相关。

对本项目的意义：现在全员 owner，所以“裁剪”无处可裁；但一旦引入任何“按人分区”的东西（私聊、个人草稿、个人记忆），就必须在**返回前**过滤，而不是指望检索阶段不召回。

### 5.3 共享记忆：只有“检索后按 owner 硬过滤”可靠

MemLeak（[arXiv:2610.04195](https://arxiv.org/abs/2610.04195)，NeurIPS-PALM 2026）测了多租户 agent 共享向量库的跨用户泄漏：

- **非对抗**情况下，同团队 pooled 检索的意外泄漏率 **70–100%**；
- 对抗性构造的记忆可达 **90–100%** 的 top-k 命中；
- 端到端回答污染在 5 分制下到 **5.00/5**，且被污染的回答常常被评为“更有帮助”；
- 三种缓解里**只有检索后按所有权硬门控**能恢复干净基线（1.00/5），代价约 **1.4ms/query**。

对本项目的意义：如果以后加“团队记忆/共享知识”，**不要用同一个向量空间 + 元数据过滤来假装隔离**；要么物理分库，要么检索后硬门控。语义相似度和“该不该被这个人看到”是两件事。

### 5.4 并发：乐观锁、事件溯源、CRDT 分层用

同一篇工程分析给了一套可落地的分层（[TianPan](https://tianpan.co/blog/2026/04/16/multi-user-shared-agent-state)）：

- **乐观锁**：状态带 `version`，写入带 `WHERE version = ?`；版本冲突时**回到上下文构建重来**，而不是只重试写入（只重试写入 = 把旧决策套到新状态上，比丢失更新更糟）。
- **事件溯源**：每次状态变更 append 一个事件（`author`、`timestamp`、`payload`），当前状态由回放得出；冲突因此**可见、可推迟、可交给人裁决**；出问题能回放定位“是谁的哪次写入覆盖了谁”。
- **CRDT**：只用于天然可合并的累加结构（任务列表、计数器），不用于“把任务派给 Alice 还是 Bob”这类语义互斥的字段。
- **事件日志要有界**：定期快照 + 只回放最近段，否则回放开销爆炸。

对本项目的意义：现在的 `messages`（归属表）+ `participants`（派生表）是**双写派生状态**，这正是 I7 漂移的根因。业界做法是**派生状态不落库，或落库但只由事件回放生成**。

### 5.5 归因是 DAG，不是指针

共享会话里，“这个动作是谁让做的”往往不唯一：A 在第 5 轮定的约束、B 在第 8 轮改的方向，共同导致第 12 轮的动作。可落地的做法：

1. 每条用户指令一个 **instruction id**；
2. 组装上下文时，给每个历史轮次标注 instruction id + 作者；
3. agent 产出动作时，记录“上下文里哪些 instruction 被判定为因果相关”；
4. 动作日志里存这组 id。

这样能回答审计问题：“B 的指令和 A 的计划冲突时，agent 跟了谁、为什么？”

### 5.6 可观测性：先定字段，再谈面板

Slack 给了一张每响应必采的指标表（[Managing governance and trust](https://docs.slack.dev/ai/agent-governance/)）：`user_id`、`agent_id`、`outcome`（success/partial/failure，按“是否真办成”而非“是否回了话”）、`tools_called`、`model`、`retry_attempts`、`total_tokens`、`token_efficiency`、`error_type`、`total_latency_ms`。

对本项目的意义：现在只存了 `session_id/rpc_id/user_id`。哪怕先补 `outcome` 和 `tools_called` 两个字段，排障能力就会不一样。

---

## 6. 对照表：13 条检查项 × 本项目现状

§0 的十条在这里展开成可勾选的 13 项。

✅ 已具备　⚠️ 部分/打折　❌ 缺失　— 不适用

| # | 实践 | 现状 | 说明 |
|---|---|---|---|
| 1 | agent 独立身份与署名 | — | 本实例只有一个 agent，人类是共享 owner；不需给 agent 建号，但“AI 产出”的标注仍缺 |
| 2 | 代表用户行事标注 on-behalf-of | ❌ | 没有“委托”概念，作者即用户 |
| 3 | **模型知道谁在说话** | ❌ | 归属只到 SQLite 与 UI；模型上下文里仍是匿名的 `user/message` |
| 4 | 按请求者裁剪可见性 | ❌ | 全员 owner，没有可裁的边界（设计上已知） |
| 5 | 私密内容走私密通道 | ❌ | 同一 Session 内所有消息对所有参与者可见 |
| 6 | 回复进线程 / 降噪 | ⚠️ | 有会话粒度，无会话内子线程；频道型产品的“线程”在这里缺位 |
| 7 | 不可逆动作显式确认 + 记录批准人 | ⚠️ | DSH 有审批机制，但共享场景下“谁批的”没进数据模型 |
| 8 | 结构化审计字段 | ⚠️ | 只有归属；无 tools/outcome/model |
| 9 | 并发控制（版本/事件日志） | ⚠️ | SQLite 单写者保证不损坏，但归属与参与者是双写派生 |
| 10 | 记忆按 owner 硬隔离 | — | 暂无共享记忆；引入时必须按 §5.3 |
| 11 | 委托身份（`act`/`sub`） | ❌ | owner-only；DSH 自身有非 owner principal 的 remote-access 策略可接 |
| 12 | 一任务一空间 + 产物分离 + 闭环 | ⚠️ | Session 即空间；无“产物面板”，无回原处收尾 |
| 13 | 在线 / 正在输入 | ✅ | presence 75s、typing 8s，已可用 |

---

## 7. 对本项目的建议

按“改动成本 × 收益”排序，与 `design.md §11` 的 Q1–Q8 对齐。

### P0：不动架构，先把“归属”做对

1. **claim 带客户端生成的 message id（Q2）**。现在用文本匹配，同文本并发必然误配（V5），附件必然靠 45s 唯一候选（V6）。业界做法是发送时生成唯一键、服务端按“会话 + 键”幂等匹配——Slack 给每条消息一个 per-channel 唯一的 `ts`，再用客户端去重键兜住重发（[message event](https://docs.slack.dev/reference/events/message/)）；共享 agent 的工程实践则把它推广成 instruction id（§5.5）。Host 侧按 `rpcId` 精确匹配，文本匹配降级为 fallback。这是**单位成本最低、消除已知缺陷最彻底**的一步。
2. **作者身份进入模型上下文**。这不只是 UI 问题：现在的 agent 收到的是一串没有署名的消息，无法回答“Alice 刚才说的那个约束是什么”，也无法执行“只有 Bob 能批准”。Host 已有 `rpcId → userId` 映射，可用 `ctx.systemPrompt.section()`（或等效的上下文贡献点）在每轮注入“参与者 + 当前发言人 + 该发言人此前的要求”。**这是本项目与业界实践差距最大的一条。**
3. **派生状态只由事实派生**。`participants` 不该与 `messages` 双写（I7 漂移的根因）。要么查询时从 `messages` 派生，要么保留物化表但只由回放/启动 reconcile 生成，并写进不变量。
4. **用户名与 userId 分离（Q4）**。显示名可变，身份不可变；历史归属只存 userId。业界（Slack、Entra）都是这个结构，改名/删除才不会撕裂历史。

### P1：可见性与审计

5. **引入“仅自己可见”的消息/草稿通道**。共享会话里最现实的需求不是权限系统，而是“这句话只想让 agent 知道”。最小实现：消息带 `visibility: shared | private`，private 只回给作者本人（等价于 Slack 的 ephemeral）。这比做 RBAC 便宜得多，也直接覆盖 §3.1 的“私密信息走私密通道”。
6. **审批语义显式化**。不可逆动作（改文件、跑命令、发外部请求）在共享会话里要记录 `requestedBy` 与 `approvedBy`；默认“发起者批准”，owner 可代批。DSH 已有审批机制，缺的是把这两个字段带进审计。
7. **审计最小集**：`session_id / rpc_id / author_id / instruction_id / outcome / tools_called / at`。先落库，后做面板。
8. **token 生命周期（Q3）**：至少“每设备可吊销 + 绝对过期”。共享实例里 token 泄露 = 身份被冒用，而这一层本来就没有授权兜底。
9. **快照增量（Q5）**：全量 users + 400 会话的轮询在 10 人以上就会明显；给 `state` 加 `etag`/`since`，或改推送（SSE）。频道型产品普遍用长连接推送事件，轮询只适合兜底。

### P2：走向真正的多用户语义

10. **接 DSH 的非 owner principal 策略，而不是把所有人当 owner（Q1）**。DSH 的 remote-access 支持按 principal kind 绑定角色（见安装包 `docs/subsystems/typert.md`）；LiveShare 观众的轮次会带 `source.principal`（本插件在 `onSessionEvent` 里正是对这种情况让路），说明平台侧已有“调用者身份”这一层。先把 `author = {userId, principalKind, onBehalfOf?}` 的形状定下来，再逐步把“能做什么”从 owner 令牌挪到 principal 策略。
11. **共享记忆（若有）= 物理隔离或检索后硬门控**，参考 §5.3 的数字：同池检索的意外泄漏率是 70–100%，不是边角风险。
12. **任务空间与产物分离**：Session 里区分“对话”和“产物”（文件、diff、导出），完成后提供回原处的摘要。参考 Slack code channels 的闭环。

### 对 Q1 的判断

Q1 问“只是把现状文档化，还是演进为真实访问控制”。业界的答案是分阶段的，但有一个前提不能省：**识别层必须先做到“模型也知道谁在说话”，否则它只是化妆**。建议的路线是 **P0 归属正确 → P1 可见性分区 → P2 委托身份**；不要在 P0 阶段宣称“多用户协作”，也不要跳过 P0 直接做 RBAC——没有可靠归属的权限系统，审计是假的。

---

## 8. 反模式

| 反模式 | 为什么会发生 | 后果 |
|---|---|---|
| 把“加了用户名”当成多用户支持 | 单用户架构上打补丁最省事 | 模型仍不知道谁在说话；冲突静默丢失 |
| 用文本匹配做消息归属 | 客户端拿不到 rpcId，觉得“差不多够用” | 同文本并发误配、附件无作者；无法解释 |
| 共享向量库 + 元数据过滤当隔离 | 以为 `where user_id = ?` 就够了 | MemLeak 式的语义串味，且被污染的回答常被评为“更有帮助” |
| 全员 owner 却宣传“权限” | 识别层容易做，授权层难做 | 一次冒名就击穿信任；合规上无法交代 |
| 每次动作都弹确认 | 想显得安全 | 确认疲劳，用户闭眼点“允许” |
| 把参与者/创建者当独立事实双写 | 查询方便 | 与归属漂移，越跑越不一致（本项目 I7） |
| 频道里直播 agent 的每一步 | 以为透明=信任 | 刷屏；Slack 的建议是折叠、成组、进线程 |

---

## 9. 验证清单（怎么证明做到了）

| 能力 | 可验证的现象 |
|---|---|
| 模型知道谁在说话 | 问“刚才 Alice 要求的是什么”，agent 能指名回答；不同人问同一句话，回答能区分称呼与上下文 |
| 归属精确 | 两人同时发相同文本，作者行仍正确（替换 V5 的“已知误配”） |
| 可见性分区 | A 的 private 消息不出现在 B 的快照与 UI；B 追问时 agent 不泄露 |
| 并发安全 | 两人同时改同一状态，冲突可见（提示/排队/拒绝），不静默覆盖 |
| 审批可追溯 | 任一不可逆动作能回答“谁发起、谁批准、依据哪条指令” |
| 记忆不串门 | 跨用户检索测试：B 的查询不返回 A 的记忆（构造语义相邻样本） |
| 审计可回放 | 给定 session，能重建“谁在何时说了什么、触发了哪些工具、结果如何” |

研究界的做法值得借用：MUCA 配了一个**多用户模拟器（MUS）**，用脚本化用户批量跑“抢话、同文本、迟到指令”等场景（[arXiv:2401.04883](https://arxiv.org/abs/2401.04883)）；本仓库 `design.md §7` 的 V 矩阵可以用两个 browser context + 脚本化并发来落地，把 V5 从“记录已知误配”改成“断言归属正确”。

---

## 10. 参考资料

**产品文档**

1. Slack, *Agent design* — <https://docs.slack.dev/concepts/agent-design/>
2. Slack, *Managing governance and trust* — <https://docs.slack.dev/ai/agent-governance/>
3. Microsoft Learn, *Security and authentication for Microsoft 365 Copilot APIs*（权限裁剪、敏感度标签、Purview）— <https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/copilot-apis-security-authentication>
4. Microsoft Learn, *Agent OAuth flows: On behalf of flow*（Entra Agent ID）— <https://learn.microsoft.com/en-us/entra/agent-id/agent-on-behalf-of-oauth-flow>
5. Microsoft Tech Community, *New Agent 365 controls for Microsoft admins*（统一 agent registry）— <https://techcommunity.microsoft.com/blog/microsoftmechanicsblog/new-agent-365-controls-for-microsoft-admins/4552315>
6. 飞书, *智能伙伴使用说明书* — <https://www.feishu.cn/hc/zh-CN/articles/318505042260>

**标准与草案**

7. IETF, *OAuth 2.0 Extension: On-Behalf-Of User Authorization for AI Agents*（`requested_actor` / `actor_token`）— <https://www.ietf.org/archive/id/draft-oauth-ai-agents-on-behalf-of-user-01.html>

**论文**

8. Mao et al., *Multi-User Chat Assistant (MUCA): a Framework Using LLMs to Facilitate Group Conversations*, arXiv:2401.04883 — <https://arxiv.org/abs/2401.04883>
9. *Multi-Party Chat: Conversational Agents in Group Settings with Humans and Models*（MultiLIGHT）, arXiv:2304.13835 — <https://arxiv.org/abs/2304.13835>
10. *Single or Multiple Conversational Agents?*, CHI 2018 — <https://dl.acm.org/doi/10.1145/3173574.3173765>
11. *Group Conversational Agents*（综述）— <https://hal.science/hal-05559067v1/file/Group_Conversational_Agents__formerly__Multi_party_Conversational_Agents_.pdf>
12. *The role of shared mental models in human-AI teams: a theoretical review* — <https://www.tandfonline.com/doi/full/10.1080/1463922X.2022.2061080>
13. Mudgal et al., *MemLeak: Cross-User Semantic Leakage in Multi-Tenant AI Agent Memory*, arXiv:2610.04195 — <https://arxiv.org/abs/2610.04195>

**工程经验**

14. Tian Pan, *Multi-User Shared Agent State: The Concurrency Primitives You Actually Need*（2026-04）— <https://tianpan.co/blog/2026/04/16/multi-user-shared-agent-state>

**本仓库**

15. `design.md` §3 不变量、§5 信任边界、§11 待决问题；`README.md` 已知限制
