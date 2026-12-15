# Art Sport WhatsApp CRM v4 · 全面系统审查 · 2026-12-15

只查不改。没有修改业务代码、配置、数据库或 TASKS.md；没有发送 WhatsApp 消息、没有创建预约、没有通知教练。优化任务清单见 [optimization-backlog-2026-12-15.md](optimization-backlog-2026-12-15.md)。

证据标记：**LIVE_CONFIRMED**（本机正在运行的栈上看到）、**LOCAL_CONFIRMED**（隔离数据库或本地构建上验证）、**TEST_CONFIRMED**（自动化测试证明）、**CODE_CONFIRMED**（读代码可以确定）、**POTENTIAL**（有依据，未复现）、**UNVERIFIED**（缺少验证条件）。

---

## 1. Executive Summary

**当前阶段：内部试用（只对 owner 自己的 2 个放行号码开放）。不建议现在对家长正式开放。**

**最成熟的部分**

- 预约正确性。AI 只能写草稿；真正落单只能走数据库函数 `try_confirm_draft`，它要求摘要消息已送达、客户回复由数据库触发器判定为“确认”、租约和所有权版本都匹配。重复“确认”不会产生重复预约（部分唯一索引 + 行锁）。隔离数据库回放 19 个 SQL fixture 和两个并发检查全部通过（LOCAL_CONFIRMED）。
- 人工接管。`ownership_version`、租约、`message_revision` 在暂存、领取发送、发送前三处复查，人工接管后旧的 AI 回复不会发出（CODE_CONFIRMED + SQL fixture）。
- 消息入口去重和 debounce（4 s / 最长 12 s）、发送失败从不盲目重发（UNKNOWN 交给人工）。

**最薄弱的部分**

- 运维：没有任何掉线告警。本次审查开始时 Docker 没有运行，`artsport-v4` 全部容器已在约 3 小时前停止；12-14 也曾整整停机约 28 小时没人发现（LIVE_CONFIRMED + `docs/implementation-status.md:605`）。
- 数据安全：代码只在一块 exFAT 外置盘上、没有自己的 Git 远程；数据库备份没有定时、没有异地副本，`~/artsport-v4-backups/` 里还有 4 份未加密的完整库导出。
- 部署落后于代码：正在运行的网页镜像是 12-13 构建的，12-15 的 UX 修复和收件箱分页都没有上线（LIVE_CONFIRMED）。

**最大的业务风险**：系统停了没人知道，家长发来的消息在停机期间不会入库，恢复后也不会补收（没有对账/回补）；而 AI 一旦对家长开放，又是跑在 owner 的个人 WhatsApp 上（WAHA 非官方，有封号风险）。

**最大的技术风险**：唯一一份代码与数据在同一台会自动睡眠的 Mac 和同一块外置盘上。

**是否建议正式投入使用**：否。可以继续“内部试用”；进入“小规模真实客户试用”前至少要完成下面 5 件事。

**最应该先做的 5 件事**

1. 建自己的私有 Git 远程并推送；定时加密备份并复制到另一块盘；删除或加密 4 份明文导出（P0-1）。
2. 外部掉线监控：从另一台设备轮询 `/api/internal/worker-health` 和登录页，掉线时推送到手机；WAHA 会话断开也要告警（P0-2）。
3. 部署 12-15 已完成的网页改动（收件箱分页、UX 修复），并把 Docker 自启、Mac 不睡眠落实（P1-6）。
4. 给 NONE 类回复也做事实校验（时间、场馆、班别），并收紧场馆名匹配和跨场馆价格配对（P1-1、P1-2）。
5. 手机端员工回复写入收件箱和 AI 上下文；发送结果 UNKNOWN 时在收件箱里显示“可能已发送”的占位消息（P1-3、P1-4）。

---

## 2. System Health Score

评分只针对已有证据的部分；“证据充分程度”说明分数可信到什么程度。

| 模块 | 得分 / 10 | 证据充分程度 | 主要问题 |
|---|---:|---|---|
| Architecture | 7 | 高（读代码 + 迁移回放） | 业务规则集中在 PostgreSQL，边界清楚；上游大量隐藏模块仍随包发布 |
| Code Quality | 6 | 中 | Art Sport 自己的代码短小清楚；上游超长文件（1,300–1,700 行）和多处重复规则 |
| WhatsApp Reliability | 5 | 中（代码 + 迁移 fixture；无真实断线演练） | 入口去重和发送防重做得好；无会话断线检测、无停机回补、手机端回复不入库 |
| AI Reply Quality | 6 | 中（仅合成评测：114/114、110/113） | 报价和选项有程序校验；普通回复中的时间/场馆不校验；真实流量只有十几条 |
| Human Handoff | 8 | 高（SQL fixture + 两浏览器实测 QA-09） | “要真人”只靠模型识别；恢复 AI 后不知道员工在手机上说过什么 |
| Booking Correctness | 8 | 高（SQL fixture + 并发检查） | 年龄限制只在 TS；管理员路径绕过年龄检查 |
| CRM Usability | 6 | 中（浏览器只看到空测试账户） | `@lid`/`@c.us` 可能拆成两个联系人；跟进靠工作台和 action items |
| Database Integrity | 8 | 高 | 新表复合外键、RLS、检查约束完整；老表个别可空字段 |
| Performance | N/A | 低 | 真实数据只有 1 个会话、41 条消息；没有负载测试 |
| UI/UX | 6 | 中（部署的旧镜像 + 12-15 本地报告） | 新修复未部署；部署版收件箱仍全量读取 |
| Data Protection | 6 | 中 | RLS 覆盖完整、日志基本无个资；明文备份、无保留策略、隐藏的 API key 页可进入 |
| Test Coverage | 7 | 高（实际运行） | 2,096 个单测 + 19 个 SQL fixture；AI 单测全是 mock；`npm test` 在 exFAT 上直接失败 |
| Maintainability | 5 | 高 | README/SPEC 过期、上游残留、外置盘 `._*` 文件、没有自己的远程 |
| Production Readiness | 3 | 高 | 无告警、无定时备份、个人号码、无异地副本、部署落后 |

---

## 3. Architecture & Data Flow

### 3.1 实际运行架构（2026-12-15）

Compose 项目 `artsport-v4`，由 `infrastructure/compose.foundation.yml` + `compose.probes.yml` + `compose.production.yml` 组成。根目录的 `docker-compose.yml` 只有一个 `app` 服务，是上游遗留，**不是**实际运行的方式。

```mermaid
flowchart LR
  Parent((家长 WhatsApp)) <--> WA[WhatsApp 网络]
  WA <--> WAHA["WAHA (NOWEB)\n个人号码会话\n⚠ 无断线告警"]
  WAHA -- "webhook HMAC\nmessage.any / message.ack" --> APP["wacrm (Next.js)\n/api/webhooks/waha"]
  APP -- RPC record_waha_webhook_event --> DB[("PostgreSQL (Supabase)\n消息 / 队列 / outbox / 预约\nRLS")]
  Staff((前台员工浏览器)) -- "Auth + REST + Realtime\n127.0.0.1:8000" --> GW[api-gw / Kong]
  Staff -- ":13000" --> APP
  GW --> DB
  W["conversation-worker\n4 个对话循环 + 发送 + 教练通知\n+ 提醒 + 课表生成"] -- "service role" --> GW
  W -- "chat/completions\n无工具、每轮全量上下文" --> LLM["OpenCode Go\ndeepseek-v4.1-flash"]
  W -- "sendText / typing" --> WAHA
  CF["cloudflared (未启用)"] -.-> APP
  subgraph Mac["单台 Mac + exFAT 外置盘 ⚠ 无异地备份"]
    WAHA
    APP
    GW
    DB
    W
  end
```

### 3.2 一条客户消息

```mermaid
sequenceDiagram
  participant P as 家长
  participant H as WAHA
  participant A as wacrm webhook
  participant D as PostgreSQL
  participant W as worker
  participant M as 模型
  P->>H: 消息
  H->>A: message.any（HMAC）
  A->>A: 签名 / 会话 / 放行名单 / 媒体复制
  A->>D: record_waha_webhook_event（事件唯一键去重，写消息，入队）
  Note over D: conversation_pending：最后一条 +4 s，最长 12 s；revision+1
  W->>D: claim（SKIP LOCKED，60 s 租约，最多 5 次）
  W->>M: 一次请求（规则 + 课表 + 价格 + 知识 + 40 条历史）
  Note over W: 每 2 s 复查租约/版本/AI 模式；新消息到达即放弃本轮
  W->>W: planTurn 校验（报价/选项/宣称成功/语言）不过则重问 1 次，再不过转人工
  W->>D: apply_agent_turn（暂存回复，草稿，需 AI 所有权 + 当前 revision）
  W->>D: claim_ai_reply（再查所有权）
  W->>H: typing + sendText（发送前 stillWanted 再查）
  alt 成功
    W->>D: finish → SENT，同事务写入 messages
  else 4xx
    W->>D: FAILED + action item
  else 超时/未知
    W->>D: UNKNOWN + action item（不重发，⚠ 不写入 messages）
  end
  H->>A: message.ack → outbox DELIVERED/FAILED（⚠ messages.status 不更新）
```

风险位置：WAHA 掉线（无检测）、停机期间的消息（无回补）、员工在手机上直接回复（只触发接管，不入库）、UNKNOWN 发送（收件箱看不到）。

### 3.3 预约

```mermaid
stateDiagram-v2
  [*] --> 咨询
  咨询 --> 报价: QUOTE（程序校验班别+场馆+金额）
  咨询 --> 选项: OPTIONS（1–3 个真实 session ref，校验时间/场馆/日期）
  选项 --> 草稿: PROPOSE（TS 校验年龄、学生资料；服务器渲染摘要）
  草稿 --> 等待确认: 摘要已 SENT/DELIVERED
  等待确认 --> 已确认: 数据库触发器判定“确认”文字 → try_confirm_draft（锁草稿+学生，唯一索引）
  等待确认 --> 过期: 24 h 或开课
  已确认 --> 改期: 需要确切短语“确认改期 / CONFIRM RESCHEDULE / SAHKAN …”
  已确认 --> 取消: 需要确切短语
  已确认 --> 教练通知: 同事务写 outbox，失败不影响预约
```

规则归属：

| 规则 | 位置 |
|---|---|
| 必须客户确认、确认文字判定、一个学生一个有效预约、已用过试课/NO_SHOW/结果未登记、场次可试课且在未来、开课后 AI 不能改、账户隔离 | PostgreSQL |
| 年龄与班别范围、session 必须来自本轮选项、电话格式、回复里的时间/日期/场馆/金额核对、宣称成功检查、中文语言检查 | TypeScript |
| “下星期”等模糊说法的最终解释、兄弟姐妹时段偏好、成人班、不要假设旧价格 | 仅 Prompt |
| 名额上限 | 不做（SPEC Q9：无试课人数限制，不开发容量管理） |

### 3.4 Hermes 残留

运行时已经没有 Hermes（无代码、无环境变量、无容器）。残留只在文字里：`SPEC.md` §6 整节和 `SPEC.md:669`；`docs/agent-hermes-optimization-plan.md`；`implementation-status.md:355,391` 引用已不存在的 `infrastructure/hermes-probe.yml`；`supabase/migrations/101_agent_model_setting.sql:1-2` 注释说“Hermes holds the provider keys”（已不正确）；`reply-model.ts:5-6`、`pending-media.ts:10` 的注释。`package-lock.json` 里的 `hermes-parser` 是 Meta 的 JS 解析器，与此无关。

---

## 4. All Findings

### P0 — Critical

#### [P0-1] 代码和数据都没有异地副本，备份未定时，且存在明文完整库导出

- Priority: P0 · Category: 数据保护 / 灾备 · Evidence: LIVE_CONFIRMED（git remote、备份目录）+ CODE_CONFIRMED（脚本）
- Affected Module: 仓库、数据库、WAHA 会话
- File Path / Lines: `git remote -v`（只有 `upstream` → github.com/ArnasDon/wacrm）；`scripts/backup.sh`；`scripts/restore-drill.sh`；`docs/runbook.md:53,96`；`TASKS.md:76-79`；`docs/implementation-status.md:533`
- Current Behavior: 分支 `artsport/v4` 只存在于 `/Volumes/TLW`（exFAT 外置盘）。没有 `origin`，一次误操作的 `git push` 会推向上游公开仓库。备份脚本存在但没有定时任务（未找到 crontab/LaunchAgent），也没有复制到另一块盘。`~/artsport-v4-backups/` 中 4 份部署前的 `pg_dump -Fc` 是未加密的完整数据库。恢复演练只在 12-09 做过一次，`restore-drill.sh` 对 `pg_restore` 错误用 `|| true` 放过，Storage 只列目录不还原，WAHA 会话从未测试还原。
- Expected Behavior: 私有远程 + 每日加密备份 + 异地副本 + 定期恢复演练且失败即报错。
- Trigger: 外置盘损坏、Mac 丢失、误删卷、误推送。
- Business Impact: 全部客户资料、聊天、预约和代码同时丢失；明文导出泄露客户个资。
- Root Cause: 未落实运维任务（TASKS.md 已列出但未完成）。
- Recommended Fix: 创建私有 GitHub 仓库并设为 `origin`（不要动 `upstream`）；用 launchd 每日运行 `backup.sh` 并设置 `BACKUP_REPLICA_DIR`；脚本非零退出时发通知；删除或加密 4 份明文导出（需 owner 确认）；`restore-drill.sh` 在 `pg_restore` 报错时失败。
- Regression Test: 每月一次恢复演练，比较行数并实际还原 Storage。
- Estimated Effort: S（假设 owner 提供私有仓库和第二块盘）
- Implementation Risk: 低
- Dependencies: owner 选择远程仓库和备份盘、设置口令

#### [P0-2] 系统停机没人知道，停机期间的客户消息不会回补

- Priority: P0 · Category: 可靠性 / 监控 · Evidence: LIVE_CONFIRMED
- Affected Module: Docker 栈、WAHA、worker
- File Path / Lines: `src/app/api/internal/worker-health/route.ts:5-16`（端点存在，但仓库里没有任何东西轮询它）；`src/app/api/connections/waha/route.ts:101`（只订阅 `message.any`、`message.ack`，收不到 `session.status`）；`src/app/api/whatsapp/health/route.ts:26-43`（只在打开页面时检查）；`docs/implementation-status.md:605`（12-14 停机约 28 小时）
- Current Behavior: 本次审查开始时 Docker 守护进程未运行，`artsport-v4` 全部容器在约 3 小时前退出（exit 0/137/143/255）。Docker 健康检查 unhealthy 只是一个状态，不会重启或通知。WAHA 断线时 worker 继续生成回复，发送失败变成 action item。停机期间 WhatsApp 上的消息不会进入 CRM，恢复后也没有按会话拉取历史的回补。
- Expected Behavior: SPEC §10.3：“整台主机掉线：外部 Uptime Monitor 告警”；“WAHA 断线：暂停该 Connection 的发送、告警”。
- Trigger: Mac 睡眠、断电、Docker Desktop 退出、WAHA 会话失效、网络断开。
- Business Impact: 家长消息长时间无人回复，也不在收件箱里，员工不知道要去手机上看。
- Root Cause: 告警依赖外部服务，owner 尚未选择（TASKS.md:34,77）。
- Recommended Fix: (1) 另一台设备上的免费 uptime 服务每分钟请求 `worker-health`（带 token，经 Cloudflare 通道）和登录页，失败推送手机；(2) WAHA 会话订阅 `session.status`，非 WORKING 时写 action item 并暂停 dispatch；(3) 恢复后提供“检查最近 N 小时未入库消息”的管理操作（WAHA `GET /api/{session}/chats/{id}/messages`），先只读对比，不自动回复。
- Regression Test: 模拟 `session.status=FAILED` 事件 → 出现 action item 且 dispatch 暂停；停止 worker → 监控在 2 分钟内报警（演练）。
- Estimated Effort: M
- Implementation Risk: 低–中（回补要避免对旧消息触发 AI）
- Dependencies: owner 选监控服务；Cloudflare 通道

### P1 — High

#### [P1-1] 普通回复（action = NONE）中的时间、场馆、班别、教练不经程序核对

- Priority: P1 · Category: AI 准确性 · Evidence: CODE_CONFIRMED
- File Path / Lines: `src/lib/ai/agent-turn.ts:282-283`（`own()` 只做宣称成功、价格、距离检查）
- Current Behavior: 模型只要不走 OPTIONS/QUOTE/PROPOSE，就可以在回复里写任何时间或场馆，例如“星期六 3 点在 X 有课”。金额会被拦（`PRICE`），但时间、场馆、班别名、教练名、“适合你的孩子”这类说法不会。
- Expected Behavior: AGENTS.md：“Use approved PostgreSQL records for pricing and booking decisions”；回复中出现的具体场次事实应能对上真实课表。
- Trigger: 客户随口问“星期几有课”，模型直接回答而不给选项。
- Business Impact: 家长按错误时间去错误场馆。
- Recommended Fix: 在 NONE 路径复用 `reply-facts.ts` 的时间/星期/场馆提取：出现具体时间或场馆就必须能在当前课表中找到；找不到就按现有机制重问一次，再不过转人工。
- Regression Test: NONE 回复含不存在的时间 → 被拒；含真实时间 → 通过。
- Effort: M · Risk: 中（可能增加误拒；先在评测集上量误拒率） · Dependencies: 无

#### [P1-2] 场馆名匹配过宽、开启费用时跨场馆价格配对不校验

- Priority: P1 · Category: AI 准确性（价格/场馆） · Evidence: CODE_CONFIRMED（未复现）
- File Path / Lines: `src/lib/ai/reply-facts.ts:128-137`（`GENERIC` 不含 “bukit”“jalan”“sg” 等常见地名词，任意一个非通用词出现即视为提到该场馆）；`src/lib/ai/agent-turn.ts:268-271`（多场馆选项的金额合并核对）
- Current Behavior: 回复写 “Bukit Jambul” 也能满足 “CHK Arena, Bukit Mertajam” 的存在检查；A 场馆的价格写在 B 场馆旁边不会被发现。
- Business Impact: 报错场馆或报错价格，且看起来“已通过检查”。
- Recommended Fix: 场馆匹配要求全名或 owner 维护的别名表；金额按“最近提到的场馆”分段核对。
- Regression Test: 上面两个反例各一条单测。
- Effort: S–M · Risk: 低–中

#### [P1-3] 员工在手机上直接回复的消息不进入收件箱和 AI 上下文

- Priority: P1 · Category: 消息完整性 / 接管 · Evidence: CODE_CONFIRMED
- File Path / Lines: `supabase/migrations/117_waha_media_and_contact_identity.sql:46`（非 inbound 事件在写消息前就 return）；`079`、`123:48-64`（只用来触发人工接管）
- Current Behavior: 员工在 WhatsApp 手机上回复家长，CRM 会切到人工，但这条回复不会出现在收件箱；之后恢复 AI，模型也看不到员工答应过什么。
- Expected Behavior: SPEC §9：“人工期间仍同步所有客户公开消息与 Admin 公开回复”。
- Business Impact: 交接不完整、AI 可能与员工承诺矛盾；其他员工看不到真实对话。
- Recommended Fix: `outbound`/`APP` 事件也写入 `messages`（sender_type = staff，message_id 唯一键去重，跳过本系统自己发出的 API 回显）。
- Regression Test: SQL fixture：一条 fromMe 事件 → 一条 staff 消息、只一条、接管生效。
- Effort: S–M · Risk: 低

#### [P1-4] 发送结果 UNKNOWN 或发送后写库失败时，回复不出现在收件箱

- Priority: P1 · Category: 消息一致性 / 重复发送 · Evidence: CODE_CONFIRMED
- File Path / Lines: `supabase/migrations/082_*.sql:231-244`（只有 SENT 才插入 messages）；`077_*.sql:23`（对账只看 SENT）；`src/lib/ai/outbound-worker.ts:71`
- Current Behavior: UNKNOWN 只生成 action item。WAHA 的 `outbound/API` 回显到达后也不会把它改成 SENT。收件箱和 AI 历史里都没有这条回复。
- Business Impact: 员工看不到 AI 实际说了什么，可能重发造成重复；AI 下一轮也不知道自己说过。
- Recommended Fix: UNKNOWN 时在 messages 写一条带“未确认送达”状态的占位；收到匹配的 API 回显（同 chat、同文本、时间窗内）时改为 SENT 并关闭 action item。
- Regression Test: 模拟超时 → 收件箱有占位；随后到达回显 → 变 SENT、action item 解决、无第二条消息。
- Effort: M · Risk: 中

#### [P1-5] WAHA 会话断开或失效时不检测、不暂停发送

- 与 P0-2 同根因（未订阅 `session.status`），此处只列行为：AI 继续花模型额度生成回复，全部以 FAILED/UNKNOWN 结束，每条一个 action item。修复并入 P0-2 第 (2) 点。Evidence: CODE_CONFIRMED。

#### [P1-6] 正在运行的网页落后于代码；收件箱部署版仍全量读取

- Priority: P1 · Category: 部署 · Evidence: LIVE_CONFIRMED
- 现状：`artsport-v4-wacrm` 镜像创建于 2026-12-13 16:48 UTC；12-15 的 UX 修复、英文化、收件箱分页（H1）都只在本地。浏览器实测部署版：收件箱请求 `conversations?select=*,contact:contacts(*,contact_tags(tags(*)))&order=last_message_at.desc`（无 limit，PostgREST 超过 1,000 行静默截断）；`/pipelines` 仍可打开并显示 “MYR 0”；Dashboard 仍请求 `deals`、`broadcasts`、`automation_logs`。迁移 135 已应用到数据库但网页没用上。
- Business Impact: 已修好的问题在员工端仍然存在；会话超过 1,000 个后老会话从列表消失。
- Recommended Fix: 按 runbook 备份后重建 `wacrm` 镜像并部署；部署记录写明镜像 ID。
- Regression Test: 部署后浏览器确认收件箱请求为 `rpc/inbox_conversations`、`/pipelines` 返回 404。
- Effort: S · Risk: 低（只换网页镜像，不动 WAHA）

#### [P1-7] 进入真实客户前的渠道前提未满足：个人 WhatsApp + WAHA

- Priority: P1 · Category: 生产准备 · Evidence: CODE_CONFIRMED + 文档（`docs/runbook.md:57-63`，`TASKS.md:59`，QA-03 BLOCKED）
- 现状：WAHA 是非官方接口，绑定 owner 个人号码；放行名单只有 2 个号码。对家长开放需要独立号码（或改用 Meta Cloud API），并重新设计放行策略。
- Effort: 取决于 owner 决定 · Dependencies: owner

### P2 — Medium

| ID | 问题 | 证据 | 位置 | 建议 | 工作量 |
|---|---|---|---|---|---|
| P2-1 | worker 把 Supabase 错误记成 `[object Object]`，排查困难 | LIVE_CONFIRMED（本次启动 46 行日志里 41 行如此） | `src/lib/ai/run-conversation-worker.ts:67`（PostgrestError 不是 `Error` 实例） | 取 `error.code`/`error.message` 字段，仍不打 details | XS |
| P2-2 | `docker start` 不按依赖顺序；长间隔循环首轮失败后要等满一个间隔才重试，worker 本次 unhealthy 约 5 分钟（`sessions` 循环最长可达 1 小时） | LIVE_CONFIRMED | `run-conversation-worker.ts:55-69,93-108` | 出错后用短退避（例如 15 s）重试，成功后才用长间隔 | XS |
| P2-3 | 隐藏的上游功能仍可进入：`/settings?tab=api|templates|deals` 渲染完整面板（可建 API key，进而调用 `/api/v1/messages`）；`/api/automations*`、`/api/flows*` 的增删改未按开关拦截 | CODE_CONFIRMED | `src/components/settings/settings-sections.ts:80`；`src/app/(dashboard)/settings/page.tsx:71-78` | `resolveSection` 对隐藏分区回退到 Overview；API 路由按 `upstreamSendersEnabled()` 返回 404 | S |
| P2-4 | 同一个人可能成为两个联系人：`@lid` 与 `@c.us` 各建一个；号码已属于 Meta 联系人时 WAHA 新建一个空号码联系人 | CODE_CONFIRMED | `117:57-82`；`074:3-8` | 先显示“可能重复”提示；合并工具要同时迁移 students、trial_bookings、customer_memories | M |
| P2-5 | 引用回复（quoted reply）不读取，AI 不知道家长在回哪一条 | CODE_CONFIRMED | `src/lib/whatsapp/waha-events.ts`、`src/lib/ai/context.ts`（无 replyTo） | 把被引用消息的前 100 字放进该条历史 | S |
| P2-6 | 不在 `NON_TEXT` 列表里的无正文消息（view-once、按钮/列表回复等）被静默丢弃，收件箱也看不到 | CODE_CONFIRMED | `waha-events.ts:5,53-57` | 至少写一条“不支持的消息类型”占位并转人工 | S |
| P2-7 | AI 消息在收件箱永远是 sent，送达/已读不更新；SENT 后收到 FAILED 回执不建 action item | CODE_CONFIRMED | `077:35-37`；`131:98-102` | 回执同步到 `messages.status`；FAILED 回执生成 REPLY_FAILED | S |
| P2-8 | “我要真人”只靠模型识别，没有关键词兜底 | CODE_CONFIRMED | `agent-turn.ts:241-247` | 三语关键词（真人/人工/agent/manusia/staff）直接转人工 | XS |
| P2-9 | 语言校验只覆盖中文；马来文问、英文答不会被拦 | CODE_CONFIRMED | `agent-turn.ts:159-164` | 用模型返回的 `language` 与客户最近一条消息的粗略检测比对，不一致重问 | S |
| P2-10 | 已知误报：“nothing will be cancelled” 触发宣称成功检查，导致重问甚至转人工；“fully booked”“once confirmed” 可能同样误报（未测） | CODE_CONFIRMED（前者在 TASKS.md:31） | `agent-turn.ts:47` | 否定句和条件句排除；加三条单测 | S |
| P2-11 | 年龄范围只在 TS 检查；管理员建单路径不检查；管理员可预约已停用场馆的场次 | CODE_CONFIRMED | `agent-turn.ts:332-335,368-372`；`src/app/api/bookings/route.ts:50-65`；`083:212-216` | 管理员路径提示（可覆盖但要填原因，符合 SPEC §8.2“纠错需记录原因”） | S |
| P2-12 | `inbox_conversations` 没有 `account_id =` 条件、ORDER BY 用 CASE 表达式，新索引大概率用不上；计数函数对全部会话扫 10 遍 | POTENTIAL（真实数据只有 1 个会话，无法得出有意义的执行计划） | `135_inbox_pages.sql:43-66,78,82-83` | 在隔离库造 50k 会话跑 `EXPLAIN ANALYZE`；若属实，按 filter 拆分查询并显式加 `account_id` | M |
| P2-13 | `messages.media_url` 无索引，每次打开附件可能全表扫描 | POTENTIAL | `src/app/api/whatsapp/chat-media/[...objectPath]/route.ts:18-21` | 加部分索引（media_url is not null） | XS |
| P2-14 | `npm test` 和 `npm run lint` 在外置盘上直接失败（310 个 `._*` 解析错误、`._*.test.ts` 无法加载）；项目门禁要靠额外参数 | TEST_CONFIRMED | `vitest.config.ts:10`；`eslint.config.mjs` | vitest `exclude` 和 eslint `ignores` 加 `**/._*`（与 .gitignore 一致） | XS |
| P2-15 | 本机 Node v20.19.0，低于 `package.json` 要求的 ≥22.12（构建时 supabase-js 警告） | LOCAL_CONFIRMED | `package.json:27` | 本机升级到 22 LTS（容器已是 node:22） | XS |
| P2-16 | `.git` 在 exFAT 上：22 个 `._*` 文件导致 `non-monotonic index`、“garbage found” 警告；pack 文件 mtime 被持续改写 | LIVE_CONFIRMED（只读诊断） | `.git/objects/pack/._pack-c3dd…idx` 等 | 见第 9 节：在内部 APFS 盘上做工作副本，或由 owner 手动删除 `.git` 里的 `._*`（本轮未删） | XS |
| P2-17 | 文档与实际不符：README 和 `docs/docker.md` 是上游 wacrm（Hostinger 推广、单服务 compose）；SPEC §6 仍以 Hermes 为核心；QA matrix 主体是 12-09 的结果；runbook 说用 `scripts/e2e-local.mjs` 但没有说明它需要的条件 | CODE_CONFIRMED | 见 3.4 节 | README 改为 Art Sport 简介 + 指向 runbook；SPEC §6 标注“已被直连模型取代”并概述现状；QA matrix 重新核对 | S |
| P2-18 | 客户资料无保留/删除/导出策略（SPEC §16 要求上线前审核 PDPA） | CODE_CONFIRMED | `SPEC.md:575` | owner 决定保留期限后再做 | M |
| P2-19 | AI 单测全部是 mock 模型输出；评测脚本的重试不带修复提示，与生产不一致 | CODE_CONFIRMED | `scripts/agent-eval/agent-eval.ts:193` | 评测脚本复用生产的重问逻辑 | S |

### P3 — Low

- **P3-1** 晚到的旧消息会把收件箱预览改成它的内容，时间戳只有秒级、无并列排序（`037:85-88`）。
- **P3-2** 消息线程“加载更早”只用 `lte(created_at)`，同一秒内超过一页的消息会卡住（`message-thread.tsx`）。
- **P3-3** `try_confirm_draft` 按 `lower(name)` 找学生、不加 STRICT，兄弟姐妹同名时会随便挑一个（`127:96-99`）。
- **P3-4** 每次重试都写 `ai_turn_log`，重试会消耗每日 AI 轮次额度（`131:68`）；目前默认无每日上限（迁移 122），影响很小。
- **P3-5** Meta 路径日志含明文电话（`src/lib/whatsapp/send-message.ts:499`）和整个错误对象（`src/app/api/whatsapp/webhook/route.ts:1405`）。Meta 当前关闭。
- **P3-6** `middleware.ts` 在 Next 16 已改名为 `proxy`（构建警告）。
- **P3-7** Trials 页日期输入在中文浏览器下显示“年/月/日”（原生控件跟随浏览器语言），与英文界面不一致（LIVE_CONFIRMED，375 px）。
- **P3-8** 若干 `outline-none` 只靠边框颜色表示焦点：`layout/header.tsx:90`、`inbox/message-composer.tsx:873,1019`、`inbox/contact-sidebar.tsx:318`。
- **P3-9** `package.json` 的 name/description/repository 仍是上游。

### Feature Opportunity（不是缺陷）

- 咨询后未预约的潜在客户清单（已有 `customer_memories.interest` 与会话数据，可做一个只读筛选）。
- 试课后跟进（COMPLETED 后 N 天未报名）——SPEC §1.2 把“自动销售跟进”列为不在范围内，只建议做人工提醒清单。
- 收件箱批量已读/关闭/分配（UX 审查 M10 剩余部分）。

### Technical Debt

- 上游 Broadcasts/Automations/Flows/Pipelines/Public API/MCP/Meta 代码仍完整保留（数千行，例如 `automation-builder.tsx` 1,703 行、`whatsapp/webhook/route.ts` 1,481 行、`flows/engine.ts` 1,321 行），以及只被它们使用的依赖 `@dagrejs/dagre`、`@xyflow/react`、`@dnd-kit/*`。
- 规则重复：收件箱筛选规则在 SQL（135）、`inbox-filters.ts`、`dashboard/overview.ts` 三处；相对日期解析在 `reception.ts` 和 `reply-facts.ts` 两处；`normalizePhone` 与 `sanitizePhoneForMeta` 完全相同；私聊 chat id 正则在 4 处；确认短语在 SQL 和 TS 各一份。
- 函数多次重定义：`try_confirm_draft` 5 次、`get_agent_context` 约 8 次，只有最后一版有效，审查困难。

### Missing Verification

- 真实断线演练（QA-07、QA-31）：杀 worker、断 WAHA、停数据库。
- 真实流量下的延迟分位数、缓存命中率、准确率与转人工率。
- WAHA webhook 失败后是否重试（代码未设置重试策略）。
- 50k 会话下收件箱查询计划（P2-12）。
- 读屏、实体手机（Safari 日期输入、键盘遮挡）。

### Documentation Drift

见 P2-17 和 3.4 节。另：`docs/qa-matrix.md` 无 PASS 行（20 LOCAL / 12 PARTIAL / 3 BLOCKED），说明一直没有正式签核，这是事实而非文档错误。

---

## 5. Top 20 Optimization Opportunities

按业务价值和风险综合排序；只列有依据的 16 项。

| # | 优化 | 对应 | 价值 | 工作量 | 回归风险 |
|---|---|---|---|---|---|
| 1 | 私有远程 + 定时加密备份 + 异地副本 | P0-1 | 防全损 | S | 低 |
| 2 | 外部掉线监控 + WAHA 会话状态告警并暂停发送 | P0-2, P1-5 | 防漏消息 | M | 低 |
| 3 | 部署 12-15 网页改动 | P1-6 | 已完成的修复生效 | S | 低 |
| 4 | NONE 回复事实校验 | P1-1 | 防错课表 | M | 中 |
| 5 | 场馆名严格匹配 + 分段价格核对 | P1-2 | 防错价/错场馆 | S–M | 低–中 |
| 6 | 手机端员工回复入库 | P1-3 | 交接完整 | S–M | 低 |
| 7 | UNKNOWN 占位 + 回显对账 | P1-4 | 防重复发送 | M | 中 |
| 8 | 停机后消息回补（只读对比） | P0-2 | 防漏消息 | M | 中 |
| 9 | 真人关键词兜底 | P2-8 | 客户体验 | XS | 低 |
| 10 | 误报修正（否定/条件句） | P2-10 | 少转人工 | S | 低 |
| 11 | worker 错误日志 + 短退避 | P2-1, P2-2 | 排查效率 | XS | 低 |
| 12 | 隐藏分区与上游 API 按开关拦截 | P2-3 | 减少误用面 | S | 低 |
| 13 | 收件箱执行计划验证（50k 合成） | P2-12 | 规模化 | M | 低 |
| 14 | 引用回复和未知消息占位 | P2-5, P2-6 | 上下文与完整性 | S | 低 |
| 15 | 送达/失败回执同步到收件箱 | P2-7 | 状态准确 | S | 低 |
| 16 | 门禁命令在外置盘可直接运行 | P2-14 | 开发效率 | XS | 低 |

---

## 6. Quick Wins（半天以内、低风险）

- P2-1：worker 错误日志取 `code`/`message`。
- P2-2：长间隔循环出错后 15 s 重试。
- P2-8：真人关键词兜底。
- P2-13：`messages.media_url` 部分索引（先在隔离库确认计划）。
- P2-14：vitest/eslint 忽略 `**/._*`。
- P2-15：本机 Node 22。
- P1-6：重建并部署网页镜像（按 runbook，WAHA 不动）。
- 删除或加密 4 份明文导出（需 owner 确认，属于删除操作）。
- 修正 `101_agent_model_setting.sql` 之外的 Hermes 注释（迁移文件本身不改，只改 TS 注释）。

---

## 7. Performance Baseline

**环境**：MacBook（Apple Silicon），项目在 exFAT 外置盘；Docker Desktop；本机 Node v20.19.0。数据库 `postgres` 大小 19 MB。

**真实数据规模（只读聚合，2026-12-15）**：contacts 1、conversations 1、messages 41、class_sessions 78、ai_reply_outbox 14、agent_attempts 9。规模太小，**不能**据此推断性能。

**本次实际测量**

| 项目 | 结果 |
|---|---|
| `npm run lint`（含 `._*`） | 25 s，exit 1（310 个错误全部是 `._*`） |
| `npx eslint --ignore-pattern '**/._*'` | exit 0 |
| `npm run typecheck` | 7 s，exit 0 |
| `npm test`（含 `._*`） | 16 s，exit 1 |
| `npx vitest run --exclude '**/._*'` | 9.8 s，192 文件 / 2,096 测试全部通过 |
| `npm run build`（无环境变量） | 43 s，exit 1（`/forgot-password` 预渲染需要 Supabase 公共变量；CI 有占位值） |
| `npm run build`（CI 占位变量） | exit 0；编译 9.3 s，TypeScript 5.6 s |
| `sh scripts/verify-clean-migrations.sh` | 44 s，exit 0；全部迁移 + 19 fixture + 2 并发检查 |
| worker 冷启动到 healthy | 约 5 分 30 秒（受 P2-2 影响） |

**已有记录（来自项目文档，非本次测量）**

| 日期 | 测量 | 来源 |
|---|---|---|
| 12-13 | 7 天真实样本 13 次发送，入队→SENT 中位 9.1 s（1 次约 230 s） | `docs/agent-hermes-optimization-plan.md:22` |
| 12-14 | 合成评测（thinking 开）：110/113，模型 p50 5.7 s、p90 10.9 s；1.09M/1.98M prompt token 命中缓存 | `docs/implementation-status.md:598` |
| 12-14 | 同评测 thinking 关：108/113，p50 2.8 s、p90 4.1 s | 同上 |
| 12-14 | 单次提示约 46,631 字（课表 59.7%、规则 19.1%、价格 15.1%） | `implementation-status.md:592` |

**未测量**：真实流量 P50/P95/P99（样本不足 100 条，文档已说明）、真实缓存命中率、真实金额成本、收件箱在 1k/10k/50k 会话下的耗时、并发 AI 吞吐。

**测量方案**：(1) 用 `ai_reply_outbox` 现有时间戳每周导出入队→SENT 分位数（只取时间，不取内容）；(2) 在 `verify-clean-migrations.sh` 的一次性库里用 `--queue-burst` 和自造 50k 会话跑 `EXPLAIN (ANALYZE, BUFFERS)`；(3) 浏览器 performance trace 记录收件箱首屏与切换会话。

**容量分析（推理，未实测）**

| 规模 | 预计瓶颈 |
|---|---|
| 1,000 客户 | 部署版收件箱触及 PostgREST 1,000 行上限（新代码已解决，待部署） |
| 10,000 / 50,000 客户 | `inbox_conversations` 每页排序全部可见会话、计数扫 10 遍（P2-12，POTENTIAL）；`import-modal` 读全部电话（受 1,000 行截断） |
| 100k / 1M 消息 | `(conversation_id, created_at)` 索引已覆盖线程分页；`media_url` 查找可能全表扫（P2-13） |
| 多会话并发 AI | 4 个对话循环并行；同一进程发送节奏 2–4 s 跨会话、5–9 s 同会话，单号码发送吞吐约每分钟 15–30 条——这是为保护个人号码有意设定，正式号码可调 |
| 模型 | 每轮约 1.5 万 prompt token，依赖供应商缓存；thinking 关可减半延迟但通过率略降（owner 待决定） |

---

## 8. Missing Tests

| # | 场景 | 现有覆盖 | 缺失 |
|---|---|---|---|
| 1 | 重复收到同一条消息 | SQL fixture `verify-waha-ingress.sql` + 路由测试 | — |
| 2 | 连续多条消息 | `verify-conversation-debounce.sql` | — |
| 3 | AI 回复期间客户补充 | `verify-stale-lease.sql`、worker 单测 | 真实 worker 端到端 |
| 4 | AI 回复期间人工接管 | 所有权 fixture、发送路由测试 | 已生成未发送 + 手机端接管的组合 |
| 5 | Worker 中途重启 | 过期租约 SQL | 容器级 kill 演练（QA-07） |
| 6 | 发送成功但记录失败 | outbox fixture（UNKNOWN 不重发） | 收件箱占位（P1-4 修复后） |
| 7 | 重复确认预约 | `verify-booking-agent.sql` + 并发检查 | — |
| 8 | 两人同时抢最后名额 | 不适用（SPEC Q9 无名额） | — |
| 9 | 修改已确认预约 | `verify-booking-lifecycle.sql` | — |
| 10 | 取消预约 | 同上 | — |
| 11 | AI 请求超时 | worker 单测（mock） | 预算耗尽时重问被截断的路径 |
| 12 | AI 返回无效结果 | `agent-turn.test.ts`、`reply-model.test.ts` | — |
| 13 | 客户切换语言 | 评测脚本（真实模型，手动） | 马来文/英文错配的单测（P2-9） |
| 14 | 一位家长两个孩子 | `agent-operations.test.ts` | 同名兄弟姐妹（P3-3） |
| 15 | 询问不存在的课程 | 评测脚本 | NONE 回复编造课程（P1-1） |
| 16 | 课程价格变更 | 价格按当日读取；无单测确认旧报价失效 | 一条单测 |
| 17 | WhatsApp 暂时断线 | 无 | 会话状态事件（P0-2） |
| 18 | 数据库暂时不可用 | 入口返回 503 的路由测试 | worker 恢复（本次实测：恢复，但需 5 分钟，P2-2） |
| 19 | 分页期间收到新消息 | `verify-inbox-pages.sql`（分页正确性） | realtime 插入 + 去重的组件测试 |
| 20 | 人工恢复 AI | 所有权 fixture | 恢复后 AI 是否知道手机端员工回复（P1-3） |

另外需要：场馆别名误匹配（P1-2）、误报否定句（P2-10）、真人关键词（P2-8）、未知消息类型占位（P2-6）。

---

## 9. Simplification Opportunities（只提建议，本轮未删除任何东西）

- **可以删除的冗余**：上游 Broadcasts/Automations/Flows/Pipelines 的页面、API 与引擎（SPEC §1.2 不在范围内），以及 `@dagrejs/dagre`、`@xyflow/react`、`@dnd-kit/*`；`mcp-server/`（未连接）；根目录 `docker-compose.yml`（会误导，实际用 `infrastructure/`）；`docs/agent-hermes-optimization-plan.md` 移到归档。删除前先确认 owner 不打算启用。
- **可以合并的逻辑**：收件箱筛选规则（SQL 为准，TS 只做显示排序）；相对日期解析（`reception.ts` 与 `reply-facts.ts`）；`normalizePhone`/`sanitizePhoneForMeta`；私聊 chat id 正则。
- **可以复用的组件**：`LoadError`、`ActionButton`、`RINGGIT`、`malaysiaTime` 已存在，剩余页面直接用。
- **可以减少的依赖**：同上；`next-intl` 仍被 101 个文件使用，英文单语后可以保留，不建议为删它而大改。
- **可以简化的流程**：每轮提示里 `familyHistory` 与 40 条历史、`staffHistory` 与历史中的 `[Staff]` 消息重复，可去掉其一以减少 token。
- **可以暂缓的功能**：Notion 写入、Meta Cloud API（除非决定用官方号码）、按钮/列表消息、熔断和大规模评测（样本不足）、多语言后台界面。
- **Git 健康（只读诊断结论）**：错误来自 exFAT 上 macOS 生成的 AppleDouble 文件，`git count-objects -v` 显示 3 个 pack、11,277 个对象、`prune-packable: 0`，真实 pack 正常。建议 owner 在内部 APFS 盘保留工作副本，或手动删除 `.git/objects/pack/._*` 与 `.git/objects/??/._*`（本轮未执行）。

---

## 10. Production Readiness Checklist

| 项目 | 状态 | 说明 |
|---|---|---|
| Deployment | PARTIAL | 可部署；当前网页镜像落后（P1-6） |
| Environment Configuration | PARTIAL | `.env.example` 完整；本机 Node 版本不符 |
| Database Migration | PASS | 隔离库回放全部迁移 + fixture 通过（本次） |
| Backup | FAIL | 未定时、无异地、存在明文导出 |
| Restore Verification | PARTIAL | 12-09 一次；Storage、WAHA 未还原 |
| Monitoring | FAIL | 端点存在，无人轮询 |
| Alerting | FAIL | 无 |
| Error Tracking | FAIL | 只有容器日志，且错误被记成 `[object Object]` |
| Log Management | PARTIAL | worker/WAHA 有轮转（10 MB × 5）；wacrm 未设置 |
| Worker Monitoring | PARTIAL | 应用内面板 + Docker 健康检查，无外部通知 |
| WhatsApp Connection Monitoring | FAIL | 只在打开页面时检查 |
| Failed Message Monitoring | PARTIAL | action items + 工作台；无推送 |
| AI Usage Monitoring | PASS | AI activity、30 天用量表 |
| AI Cost Monitoring | PARTIAL | 有 token，无金额 |
| Storage Management | NOT TESTED | 媒体增长未评估 |
| Disaster Recovery | FAIL | 单机单盘 |
| Rollback | PARTIAL | 旧镜像打标签；迁移只进不退 |
| Release Checklist | PARTIAL | runbook 有步骤，无签核 |
| 正式 WhatsApp 号码 | BLOCKED | owner 决定 |
| PDPA / 保留策略 | FAIL | 未定义 |

**阶段与进入条件**

| 阶段 | 当前 | 进入条件 | 缺口 |
|---|---|---|---|
| 本地开发可用 | ✅ | 门禁命令通过 | P2-14、P2-15 |
| 内部试用可用 | ✅（现在） | 放行名单内、人工盯着 | P1-6 部署 |
| 小规模真实客户试用 | ❌ | 私有远程 + 定时备份 + 外部告警 + WAHA 断线告警 + 独立号码 + P1-1/P1-2/P1-3 | P0-1、P0-2、P1-1–P1-7 |
| 正式生产 | ❌ | 上一阶段 + 恢复演练通过 + 真实流量 100 条以上的准确率和延迟复核 + PDPA + QA matrix 签核 | 全部 |

---

## 11. Recommended Roadmap

| 阶段 | 目标 | 任务 | 优先级 | 工作量 | 前置条件 | 验收标准 | 回归检查 |
|---|---|---|---|---|---|---|---|
| A · Critical Reliability | 不丢数据、停了有人知道 | 私有远程；定时加密备份 + 副本；删/加密明文导出；外部监控；WAHA 会话状态告警并暂停发送；worker 日志与短退避；部署网页 | P0/P1 | 3–4 天 | owner 选远程、备份盘、监控服务 | 拔网线/停 worker 2 分钟内手机收到告警；备份每日出现在第二块盘 | 迁移回放、vitest、发送 fixture |
| B · AI & Booking Correctness | 不报错时间、价格、场馆 | NONE 事实校验；场馆严格匹配；分段价格；真人关键词；误报修正；语言错配检测；管理员年龄提示 | P1/P2 | 3–4 天 | A 完成部署通道 | 评测集通过率不低于现在（110/113），新增反例全部被拒 | agent-eval + 单测 |
| C · Message Completeness | 收件箱即真相 | 手机端员工回复入库；UNKNOWN 占位与回显对账；回执同步；引用回复；未知类型占位；停机回补（只读对比） | P1/P2 | 3–5 天 | A | SQL fixture 覆盖每种事件只产生一条消息 | waha-ingress fixture |
| D · Performance & Database | 50k 会话可用 | 合成数据 EXPLAIN；按需改 `inbox_conversations`；`media_url` 索引 | P2 | 1–2 天 | 隔离库 | 50k 会话首屏 < 300 ms（数据库侧） | inbox-pages fixture |
| E · Tech Debt & Simplification | 降维护成本 | 隐藏分区与上游 API 404；文档更新；门禁忽略 `._*`；合并重复规则；评估删除上游模块 | P2/P3 | 2–3 天 | owner 确认不启用上游模块 | lint/test 默认命令通过 | 全量门禁 |
| F · Production Readiness | 可对家长开放 | 独立号码；PDPA 保留策略；恢复演练（含 Storage/WAHA）；QA matrix 签核；Cloudflare 通道 | P1 | 视 owner | A–C | 清单全部 PASS 或 NOT APPLICABLE | 真实渠道验收 |

---

## 12. Verification Evidence

- 审查日期：2026-12-15（Asia/Kuala_Lumpur）
- Git Branch：`artsport/v4`
- Git Commit：`a6f03c545c4b3907e187b6d66cc083002ab56c61`
- 初始工作区：只有 `M AGENTS.md`（审查前已存在，未改动）。结束时相同，另新增本报告和 backlog 两个文件；`.next/` 与 `tsconfig.tsbuildinfo` 被构建刷新（均在 .gitignore）。
- Git 输出中的 `error: non-monotonic index .git/objects/pack/._pack-…idx` 每条命令都出现，见 P2-16。

**执行的命令与真实结果**

| 命令 | 结果 |
|---|---|
| `git status / log / remote -v / count-objects -v / branch -a` | 见上；只有 `upstream` 远程 |
| `npm run lint` | exit 1，310 个错误全部是 `._*` 文件 |
| `npx eslint --ignore-pattern '**/._*'` | exit 0 |
| `npm run typecheck` | exit 0 |
| `npm test` | exit 1（`._*` 测试文件无法加载） |
| `npx vitest run --exclude '**/._*' --exclude 'node_modules/**'` | 192 文件 / 2,096 测试通过 |
| `npm run build` | exit 1（缺 Supabase 公共变量） |
| `npm run build`（CI 占位变量） | exit 0 |
| `sh scripts/verify-clean-migrations.sh` | exit 0，一次性容器（`--network none`），全部迁移 + 19 fixture + 2 并发检查通过 |
| 只读 SQL（`begin read only`）：表行数、数据库大小、会话模式、重复电话数、`worker_queue_metrics()` | 只取聚合数字，不读消息内容；无死信、无 UNKNOWN、无积压 |
| `docker inspect` 健康日志、`docker logs`（只看错误类别） | worker 首轮全部失败（依赖未就绪），约 5.5 分钟后 healthy |

**服务操作**：审查开始时 Docker 未运行。经用户同意（“可以启动docker”“可以启动那些”），启动 Docker Desktop，按 runbook 先启动数据库再启动其余 `artsport-v4` 容器；`wacrm` 因启动时 `api-gw` 尚未运行而失败一次，随后单独启动成功。worker（dispatch 开启）和 WAHA 现在处于运行状态，与 12-15 部署后的状态一致。本次审查没有发送任何 WhatsApp 消息、没有触发模型调用。

**浏览器验证范围**：内置浏览器，`http://127.0.0.1:13000`（部署的 12-13 镜像），测试账号 `ui-check`（空账户、无 WhatsApp）。看了 Dashboard、Inbox、Trials（375 px）、Academy（768 px）、`/pipelines`、`/settings?tab=api`；Console 无错误；记录了收件箱和 Dashboard 的网络请求。375 和 768 下没有横向溢出。

**未执行的检查及原因**

- 1440/1280/1024/390 逐页截图、真实数据下的收件箱：测试账户无会话；owner 账户不登录（避免读取客户资料）。12-15 新代码未部署，UI 回归已由 `docs/implementation-status.md` 12-15 条目在开发服务器上记录，本次未重复。
- 真实断线、杀容器演练：会影响正在运行的服务。
- 收件箱 `EXPLAIN ANALYZE`：真实库只有 1 个会话，计划无意义；需合成数据（Phase D）。
- 真实模型评测：会消耗额度，且本轮不改代码，沿用 12-14 记录。
- 读屏、实体手机。

**仍需真实环境验证**：WAHA 断线与恢复、停机期间消息回补、真实家长对话的准确率与延迟、手机端员工回复的行为、备份恢复（Storage + WAHA）。

---

## 附：应该保留的设计

- 业务决定在 PostgreSQL：确认判定、一人一单、资格规则、所有权版本、租约 fencing。这是本系统最可靠的部分，后续改动不要搬回 TypeScript 或 Prompt。
- 模型只能“提案”，事实由服务器渲染（摘要、预约回执）。
- 发送结果不确定时绝不自动重发。
- 一次性隔离数据库回放全部迁移 + 业务 fixture 的检查脚本。
- 放行名单在入口、每次发送、typing 三处检查，空名单默认全拒。
- 每轮无工具、单次请求、CRM 历史为唯一上下文，配合稳定会话 id 命中缓存。
- 紧凑的后台设计系统（DESIGN.md）和 12-15 已完成的 UX 修复方向。
