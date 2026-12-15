# 优化任务清单 · 2026-12-15

来源：[全面系统审查](full-system-audit-2026-12-15.md)（commit `a6f03c5`）。本清单只是计划，尚未开始实施；不替代 TASKS.md。
工作量：XS < 1 h，S ≤ 半天，M 1–2 天，L 3–5 天，XL > 5 天。估算假设一人开发、owner 及时给出所需决定。

## Phase A — Critical Reliability

| ID | 任务 | 来源 | 优先级 | 工作量 | 依赖 | 验收 |
|---|---|---|---|---|---|---|
| A1 | 建私有 Git 远程设为 `origin`，推送 `artsport/v4`；`upstream` 只留 fetch | P0-1 | P0 | XS | owner 建仓库 | 本地与远程 SHA 一致 |
| A2 | launchd 每日运行 `scripts/backup.sh`，设置 `BACKUP_REPLICA_DIR`，失败时通知 | P0-1 | P0 | S | owner 定备份盘和口令 | 连续 3 天副本出现在第二块盘 |
| A3 | 处理 `~/artsport-v4-backups/` 中 4 份明文导出（加密或删除） | P0-1 | P0 | XS | **owner 明确同意删除** | 目录中无明文 `.dump` |
| A4 | `restore-drill.sh`：`pg_restore` 出错即失败；真正还原 Storage；记录 WAHA 会话还原步骤 | P0-1 | P1 | S | A2 | 演练报告无忽略的错误 |
| A5 | 外部监控：另一台设备每分钟检查 `/api/internal/worker-health` 和登录页，失败推送手机 | P0-2 | P0 | S | owner 选服务；Cloudflare 通道 | 停 worker 2 分钟内收到通知 |
| A6 | WAHA 会话订阅 `session.status`；非 WORKING 时写 action item、暂停 AI 发送、Dashboard 红色提示 | P0-2, P1-5 | P0 | M | — | 合成事件触发暂停与提示；恢复后自动继续 |
| A7 | worker 错误日志输出 `code`/`message`（不含 details） | P2-1 | P2 | XS | — | 日志中不再出现 `[object Object]` |
| A8 | 长间隔循环出错后 15 s 短退避重试 | P2-2 | P2 | XS | — | 冷启动后 1 分钟内 healthy |
| A9 | 重建并部署 `wacrm` 镜像（12-15 改动） | P1-6 | P1 | S | 备份 | 收件箱请求 `rpc/inbox_conversations`；`/pipelines` 404 |
| A10 | 确认 Docker Desktop 开机自启、Mac 接电不睡眠（`pmset`） | P0-2 | P1 | XS | owner | 重启电脑后栈自动恢复 |

## Phase B — AI & Booking Correctness

| ID | 任务 | 来源 | 优先级 | 工作量 | 依赖 | 验收 |
|---|---|---|---|---|---|---|
| B1 | NONE 回复中的具体时间/星期/场馆必须能在当前课表找到，否则重问一次再转人工 | P1-1 | P1 | M | — | 新增反例单测被拒；agent-eval 通过率不低于 110/113 |
| B2 | 场馆匹配改为全名或别名表；多场馆金额分段核对 | P1-2 | P1 | S–M | owner 提供常用简称 | “Bukit Jambul”不再匹配 “… Bukit Mertajam” |
| B3 | 三语“要真人”关键词直接转人工 | P2-8 | P2 | XS | — | 单测：真人/人工/agent/manusia/staff |
| B4 | 否定句、条件句不算宣称成功（“nothing will be cancelled”“once confirmed”） | P2-10 | P2 | S | — | 三条单测通过，原有拒绝用例仍拒绝 |
| B5 | 马来文/英文回复语言错配检测 | P2-9 | P2 | S | — | 单测 |
| B6 | 管理员建单时检查年龄范围和停用场馆，可覆盖但需填原因 | P2-11 | P2 | S | — | SQL/路由测试 |
| B7 | 评测脚本复用生产的重问逻辑 | P2-19 | P2 | S | — | 评测与生产重试路径一致 |
| B8 | owner 决定是否关闭模型 thinking（p50 5.7 → 2.8 s，通过 110 → 108） | TASKS.md | 决策 | — | owner | 记录决定 |

## Phase C — Message Completeness

| ID | 任务 | 来源 | 优先级 | 工作量 | 依赖 | 验收 |
|---|---|---|---|---|---|---|
| C1 | WAHA `fromMe` 手机端回复写入 `messages`（staff），排除本系统 API 回显 | P1-3 | P1 | S–M | — | fixture：一条事件只产生一条 staff 消息 |
| C2 | UNKNOWN 发送写占位消息；匹配的 API 回显把它改为 SENT 并关闭 action item | P1-4 | P1 | M | C1 | fixture：无重复消息 |
| C3 | 回执同步到 `messages.status`；SENT 后 FAILED 回执建 action item | P2-7 | P2 | S | — | fixture |
| C4 | 读取引用回复，放进历史 | P2-5 | P2 | S | — | 单测 |
| C5 | 未知消息类型写占位并转人工 | P2-6 | P2 | S | — | 单测 |
| C6 | 管理操作：对比 WAHA 最近 N 小时消息与 CRM，列出缺失（只读，不触发 AI） | P0-2 | P1 | M | A6 | 演练：停机期间消息被列出 |
| C7 | `@lid`/`@c.us` 可能重复联系人提示；合并时迁移 students/trial_bookings/customer_memories | P2-4 | P2 | M | — | 合并后学生与预约仍可见 |

## Phase D — Performance & Database

| ID | 任务 | 来源 | 优先级 | 工作量 | 依赖 | 验收 |
|---|---|---|---|---|---|---|
| D1 | 隔离库造 50k 会话 / 1M 消息，`EXPLAIN (ANALYZE, BUFFERS)` 收件箱分页与计数 | P2-12 | P2 | M | — | 记录计划与耗时 |
| D2 | 若 D1 证实：显式 `account_id` 条件、按 filter 拆查询、计数合并为一次扫描 | P2-12 | P2 | M | D1 | 首屏数据库耗时 < 300 ms |
| D3 | `messages(media_url)` 部分索引 | P2-13 | P2 | XS | D1 | 计划用索引 |
| D4 | 每周导出入队→SENT 分位数（只取时间） | §7 | P2 | S | — | 有 P50/P95 |

## Phase E — Technical Debt & Simplification

| ID | 任务 | 来源 | 优先级 | 工作量 | 依赖 | 验收 |
|---|---|---|---|---|---|---|
| E1 | vitest `exclude`、eslint `ignores` 加 `**/._*` | P2-14 | P2 | XS | — | `npm test`、`npm run lint` 在外置盘直接通过 |
| E2 | 本机 Node 22 LTS | P2-15 | P2 | XS | — | `node -v` ≥ 22.12 |
| E3 | `resolveSection` 对隐藏分区回退；上游 API 按开关 404 | P2-3 | P2 | S | — | `?tab=api` 显示 Overview |
| E4 | README、`docs/docker.md` 改为 Art Sport；SPEC §6 标注现状；QA matrix 重新核对；修正 Hermes 注释 | P2-17 | P2 | S | — | 新人按 README → runbook 能启动 |
| E5 | 合并重复规则：收件箱筛选、相对日期、电话规范化、chat id 正则 | §9 | P3 | M | — | 测试不变 |
| E6 | 评估删除上游 Broadcasts/Automations/Flows/Pipelines/MCP 及其依赖 | §9 | P3 | L | **owner 确认不启用** | 构建与测试通过、包体减小 |
| E7 | `.git` 内 `._*` 清理或改在 APFS 工作副本 | P2-16 | P2 | XS | **owner 执行或明确授权** | git 命令无 non-monotonic 报错 |
| E8 | `middleware.ts` → `proxy.ts` | P3-6 | P3 | XS | — | 构建无警告 |

## Phase F — Production Readiness

| ID | 任务 | 来源 | 优先级 | 工作量 | 依赖 | 验收 |
|---|---|---|---|---|---|---|
| F1 | 独立 WhatsApp 号码（或 Meta Cloud API），更新放行策略 | P1-7 | P1 | 视决定 | owner | QA-03 通过 |
| F2 | PDPA：保留期限、删除与导出流程 | P2-18 | P2 | M | owner | 文档 + 管理操作 |
| F3 | 断线演练：杀 worker、停 WAHA、停数据库（独立号码或隔离栈） | Missing Verification | P1 | M | F1 | QA-07、QA-31 通过 |
| F4 | Cloudflare 通道上线 | TASKS.md | P1 | S | owner 域名 | 外网只暴露 app 与 Supabase API |
| F5 | QA matrix 全部行签核 | QA | P1 | M | A–C | 无 PARTIAL/BLOCKED 未解释 |

## 如果只有 5 个工作日

1. 第 1 天：A1、A2、A3（需同意）、A7、A8、A9、A10、E1。
2. 第 2 天：A5、A6。
3. 第 3 天：B1。
4. 第 4 天：B2、B3、B4、C1。
5. 第 5 天：C2，并在隔离库跑一次 D1 记录基线。

## 暂缓

Notion 写入、Meta Cloud API（除非选它作正式号码）、按钮/列表消息、熔断与大规模评测、多语言后台、名额控制（SPEC Q9 明确不做）、自动销售跟进（SPEC §1.2 不在范围内）。
