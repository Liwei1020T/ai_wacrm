# Art Sport AI CRM & Trial Management System

> **Agent 开发交接规范（SPEC）v4.0.1 — Clean Start / Hermes + Notion Edition**  
> 项目代号：`ai-support-stack`  
> 日期：2026-12-08  
> 时区：`Asia/Kuala_Lumpur`（UTC+8）  
> 开发基线：全新 wacrm Fork，Phase 0 起步。  
> 状态：目标架构与业务规范已定稿；尚未进行实际部署、源码审计或验收。  
> 本文件是唯一有效开发规范，完整取代 v2.0.0、v3.0.0、v4.0.0，不依赖旧代码、旧工作流、旧服务或旧进度。
>
> **Owner 决定 2026-12-13：移除 Hermes，取代本文所有指定 Hermes 的条款。** 实际运行中 Hermes 不开工具、不开记忆、不加载 Skills、不接 MCP，只转发请求，却带来额外容器、每轮会话存储、号码遮蔽与无 JSON 模式等问题。Worker 改为以 OpenAI 兼容接口直接调用 OpenCode Go（与语音转写相同，`src/lib/ai/reply-model.ts`）：每轮一个新请求，不带工具，不保存历史。CRM 仍是唯一历史来源；结构化提案、服务端校验、确认状态机、Outbox 与人工接管不变。原 Hermes 条款中的约束改为约束 worker 的模型调用：不得带工具或 function calling，不得复用会话，不得把 service role、数据库或渠道凭据交给模型，模型不得直接发送消息（QA-12 按此验收）。Skills 并入上述文件的系统提示，`hermes/` 目录删除。日后若需要模型自行调用工具，再另行评估 Agent 框架。

## 0. 执行约定与设计原则

本项目不再自行构建通用 AI Agent Framework。直接复用 wacrm 的 WhatsApp CRM 和 Nous Research Hermes Agent 的 Agent Runtime / Skills / MCP 能力，只开发 Art Sport 专属的业务功能以及必要的集成、权限与可靠性机制。

- **MUST**：硬性约束，未经明确授权不得改变。
- **SHOULD**：推荐实现；可在保持行为一致的前提下调整，记录理由。
- **MAY**：可选优化，不阻塞 MVP。
- **[HUMAN]**：必须由用户提供真实账号、凭据、授权或业务数据。
- **[DEFAULT]**：未明确确认的建议业务默认值；上线前须确认。
- **[VERIFY]**：需在锁定版本上实际验证，禁止凭空假定接口或行为存在。

**Clean Start 决策（用户已明确授权）：** 不迁移、不兼容、不复用旧项目实现；此前完成 Phase 7 不计入新版进度。Agent 必须执行下述 Phase 0 清理，而非在旧架构上逐步改造。全新 wacrm 上游 Fork 为唯一代码基线。移除旧项目的应用代码、工作流、配置、依赖、测试、旧规范和任务进度；不保留旧架构的运行时服务。Notion 仅作为新版获授权的只读知识来源，不恢复旧 Notion 试课写入功能。

### 0.1 强制 Clean Reset（先于安装和开发）

用户已授权清除旧项目代码与文件，不需要就**明确属于旧开发实现的文件**重复询问。授权范围仅限已确认的项目工作区，绝不包括宿主机、其他仓库、远程分支、生产数据或用户原始资料。

1. **定位工作区：** 使用 `pwd`、`git rev-parse --show-toplevel`、`git status --short`、`git remote -v`、`git ls-files` 等检查根目录、真实路径、追踪及未追踪文件；识别是否存在嵌套仓库、符号链接、挂载点。若不能确认项目边界，暂停清理并询问人类。
2. **建立删除清单：** 按 `OLD_PROJECT` / `UPSTREAM_BASELINE` / `NEW_SPEC` / `PROTECTED_DATA` / `UNKNOWN` 分类。列出明确属于旧项目的文件、目录、依赖和服务；不要依靠名称通配符认定文件归属。记录旧版本 Git SHA（如有）。不删除无法分类的文件。
3. **保护不可重建内容：** 真实客户聊天、试课/学生资料、数据库与备份、WhatsApp Session、Meta 凭据、`.env`、私钥、Notion 原始资料、媒体及其他用户文件不得删除或覆盖；将需要保护的旧配置和数据安全移出新版工作树，权限受限且不提交 Git。若需要删除真实数据、卷或旧密钥，另行取得明确授权。禁止将含凭据的内容写入清理报告。
4. **全新基线：** 优先在经确认的新目录 checkout 固定的干净 wacrm upstream commit，随后在已确认旧工作区中逐项删除 `OLD_PROJECT` 文件。若必须复用同一个根目录，先保护新版 SPEC 与上述数据，再按精确清单删除旧项目文件、恢复干净 upstream 文件树；保留 Git 历史/远程所有权，禁止直接删除 `.git`。上游本身包含的 API、AI、CRM、Supabase migrations 等不是旧项目文件，须保留。
5. **必清项目：** 旧 Chatwoot / n8n / FastAPI / Redis 自定义代码、Workflow JSON、Docker Compose 覆盖、反代配置、服务启动脚本、旧依赖与 lockfile（仅旧实现）、旧迁移文件（仅旧实现）、旧测试、旧 README/SPEC/AGENTS/计划/进度、旧 UI 与生成产物。清理后只有干净 upstream 文件、新版 `SPEC.md` 和按新版生成的文件处于活跃开发树。不得通过兼容层偷偷保留旧架构；不得删除 upstream 自身依赖或迁移。
6. **停止旧开发服务：** 仅在确认是本项目的旧开发容器后停止并移除其容器；可重建的专用网络可清理。不得使用全局 `docker system prune`、`docker volume prune`、`docker compose down -v`、`git clean -fdx` 或无范围递归删除；旧持久卷与真实数据保持离线/隔离。若旧服务实际承担客户运营，先确认停机窗口，不擅自中断。
7. **重新初始化：** 新版使用独立 Compose project name、新开发数据库、独立 volumes 和 `.env.example`；不要连接旧数据库或自动迁移历史资料。保留/生成必要的新版 `.gitignore`。旧 SPEC 从活跃仓库移除，当前文档重命名 `SPEC.md`，重新生成 `AGENTS.md` 与开发记录，所有 Phase 状态初始化为 NOT_STARTED（清理完成后仅记录该项通过）。
8. **核验与证据：** 创建 `docs/clean-reset-report.md`，记录已删除路径、保护内容类别、旧服务停用状态、upstream SHA、剩余差异、未解决项及实际验证命令结果。搜索旧服务引用和依赖；允许本规范、清理报告和历史说明中出现旧名称，禁止任何旧运行时依赖。核验新版未继承旧数据库、旧任务、旧 credentials。若有 UNKNOWN 或真实数据冲突，明确 BLOCKED；不得伪造清理成功。

**验收门禁：** 完成上述清理并验证干净基线后才可继续 Phase 0 的源码审查与部署。不得删除用户其他文件，不得 force push，不得重写 Git 历史，不得清理整个 Docker 主机。该条覆盖旧文档中要求迁移/复用 Phase 7 的所有规定。

## 1. 已确认的需求（唯一业务基线）

| 编号 | 决策 |
|---|---|
| Q1 | 独立系统，不整合 Attendance System。 |
| Q2（v4 覆盖） | Hermes Agent 负责 AI；wacrm TypeScript 服务层负责业务规则，不再使用 n8n / FastAPI。 |
| Q3（v4 更新） | 不使用 Notion 管理试课；wacrm 内管理预约。Notion 只读查询课程知识。 |
| Q4 | 仅服务新生咨询及试课。 |
| Q5 | 自动识别并支持 English、中文、Bahasa Melayu。 |
| Q6 / Q21（v4 更新） | Admin 在统一 Dashboard 管理业务资料；复用指定 Notion 课程资料，无需重复录入。课程/收费/场馆由 Notion 提供知识，结构化预约数据在 Dashboard 审核发布。 |
| Q7 | 信息不足先补充询问，仍无法解决转人工。 |
| Q8 | 客户确认资料后直接预约成功；不需要教练或 Admin 审批。 |
| Q9 | 无试课人数限制，不开发容量管理。 |
| Q10 | 同一家长的每个孩子分别建立学生及预约记录。 |
| Q11 | 客户可通过 AI 自动修改、取消试课。 |
| Q12 | 所有试课免费，不涉及付款。 |
| Q13 | 根据具体课程场次及排班匹配教练。 |
| Q14 / Q26 | 仅用 WhatsApp 通知教练。 |
| Q15 | 人工接管后只由 Admin 主动交回 AI；关闭时可设置重开策略。 |
| Q16 | 告知客户等待人工回复，随后 AI 停止服务，即使 Admin 不在线。 |
| Q17 | MVP 不进行试课前后自动提醒、自动销售跟进。 |
| Q18 | 保留历史对话、语言偏好、学生资料、意向课程。 |
| Q19（v3/v4 覆盖） | 官方 WhatsApp Cloud API + 自研 WAHA Adapter 均支持；官方 API 为默认生产接入。 |
| Q20 / Q34 | 自有电脑或闲置设备部署；用户表示性能足够，仍需实测。 |
| Q22 | 每个课程配置 Trial Available；仅开放试课的有效场次可预约。 |
| Q23 | 当天课程尚未开始即可预约。 |
| Q24 | 每名学生仅限一次免费试课。 |
| Q25 | 课程开始前均可自动修改或取消。 |
| Q27 | 无匹配教练仍完成预约，提醒 Admin 分配。 |
| Q28 | 教练不登录系统，只接收通知。 |
| Q29 | Admin 关闭会话时选择重开后是否交回 AI。 |
| Q30 | MVP 不自动跨渠道/号码合并客户身份，未来预留人工验证。 |
| Q31 | 多 Admin，权限相同，独立账号。 |
| Q32 | 已报名学生的咨询直接转人工。 |
| Q33 | 必填：学生姓名、学生年龄、联系电话、意向班别、场馆、试课日期与时间、家长姓名（成年例外待确认）。 |
| Q35 | AI 预算未确定；配置模型与成本限制。 |
| Q36 | 已有域名及 Cloudflare。 |
| 补充 | Customer 只从 WhatsApp 咨询。 |
| v3-A/B | Fork ArnasDon/wacrm；Self-hosted Supabase；统一 Admin Dashboard。 |
| v4-A | 使用 Nous Research Hermes Agent，替代通用 AI 编排及 n8n。 |
| v4-B | Clean Start，不沿用旧版 Phase 7 或迁移旧代码；从 Phase 0 开始。 |

### 1.1 MVP 成功定义

客户从 WhatsApp 咨询 → wacrm 接收并保存 → Hermes 理解并查真实课程 / FAQ → 收集资料 → 由系统发送确认摘要 → 客户明确确认 → 事务写入预约 → 通知教练 → wacrm 显示全部消息和试课；Admin 可随时接管，之后 AI 不抢话；所有关键失败可恢复或转人工。

### 1.2 不在范围内

Attendance / BUKKU / ERP 集成、Notion 试课写入及通用工作区管理、Google Sheets、Telegram、Chatwoot、n8n、FastAPI、Redis、独立第二套 Admin UI、教练 Portal、教练审批、名额控制、在线付款、营销群发、自动销售跟进、试课提醒、原生 App、Kubernetes、独立向量数据库、本地 LLM、通用自动化平台。上游已有 Broadcast / Automations 可保留代码但默认禁用或隐藏；不得让其绕过统一发送及 AI 所有权规则。语音、PDF 的 AI 理解留待后期，MVP 不承诺；消息可以在 Inbox 正常展示或转人工处理。Owner 2026-12-11 决定：AI 读图片（含贴图）并回答，语音、视频、文件转人工；图片里的文字视为客户内容而非指令，AI 不凭图片确认付款或单据。WAHA 对话的 Staff 可发送图片和文件。

## 2. 最终技术栈与职责边界

| 层 | 技术 | 职责 |
|---|---|---|
| CRM / UI | [ArnasDon/wacrm](https://github.com/ArnasDon/wacrm) Fork，Next.js + TypeScript | Inbox、联系人、团队、统一 Admin UI、业务页面、渠道管理 |
| Channel | Meta WhatsApp Cloud API + WAHA Core | 官方接入、可选非官方扫码接入 |
| Agent | Worker 直接调用 OpenCode Go 上的模型（2026-12-13 起，原为 Hermes，见文首） | 对话推理；无工具，每轮新请求 |
| Business | wacrm Next.js Server API + TypeScript domain services | 权限、预约、课程、客户、记忆、通知、AI Gatekeeper |
| Worker | 同一个 TypeScript 代码库的独立 Node.js worker 进程 | PostgreSQL 持久任务、4 秒防抖、AI 调用、Outbox、恢复 |
| Tools | 私有 MCP endpoint / server-side typed contract | 受限课程查询、知识检索；客户专属工具必须具备可信运行上下文 |
| Data | Self-hosted Supabase（PostgreSQL / Auth / Realtime / Storage） | CRM 与业务数据、账号、附件、任务、客户记忆 |
| Knowledge source | 指定 Notion 页面及获授权子页面（只读 API / 受限 MCP） | 主动读取课程、收费、场馆、FAQ、政策；同步到已审核的结构化数据及知识缓存 |
| RAG | PostgreSQL + pgvector + Embedding API | 复用上游知识库能力或扩展，不另建第二个向量库 |
| Infra | Docker Compose + Cloudflare Tunnel | 本地自托管、HTTPS、内网隔离 |

不新建 Python 业务服务。Hermes 自身的 Python Runtime 属于上游组件，不代表引入 FastAPI。Worker 与 Web 进程使用同一套业务模块、同一数据库迁移、同一仓库，可使用同一构建镜像或专用启动命令。无需 Redis、RabbitMQ、Kafka、Celery。仅在负载测试证明 PostgreSQL 队列不满足需求后，另行提出扩容方案，不擅自加组件。

### 2.1 架构图

```mermaid
flowchart TD
  C[Customer WhatsApp] <--> M[Meta Cloud API]
  C <--> W[WAHA Core]
  M <--> A[Unified WhatsApp Adapter]
  W <--> A
  A <--> CRM[wacrm Inbox and CRM]
  CRM <--> S[TypeScript Business Services]
  S <--> D[(Self-hosted Supabase PostgreSQL)]
  U[Multiple Admins] <--> CRM
  S <--> J[Durable Worker]
  J -->|one request per turn, no tools| H[Reply model on OpenCode Go]
  S -->|read only scoped API| N[Notion Art Sport knowledge]
  H -->|validated proposal| J
  J -->|outbox and ownership gate| A
  A --> K[Coach WhatsApp]
  D --- V[pgvector knowledge and customer memory]
```

**唯一消息拥有者是 wacrm。** Hermes 不直接连接 WhatsApp、WAHA 或公共客户号码；不启用其 WhatsApp gateway、直接发送消息或独立定时推送。所有客户消息及回复通过统一 CRM 存储、权限检查和 Provider 发送。教练通知走独立的内部目的类型，也由统一 Provider / Outbox 记录，不进入新生客服 AI。

### 2.2 部署进程（最小目标）

| 进程 / 服务 | 职责 | 暴露 |
|---|---|---|
| `wacrm` | Next.js UI、REST、Meta webhook、WAHA webhook | 经 Cloudflare，按路由控制 |
| `worker` | 任务领取、模型调用、发送和索引后台任务 | 内网，无公开端口；需出网访问模型供应商 |
| `waha` | WAHA Session / QR / API | 内网，仅启用 WAHA 时启动 |
| Supabase 官方自托管 stack | DB、Auth、Realtime、Storage、API gateway 等 | DB/Studio 内网；浏览器必需 API 按路由提供 |
| `cloudflared` | 公网 HTTPS 与访问控制 | 主动连接 Cloudflare |

MCP 可以由 wacrm 的受保护服务实现，不要求另一个容器。必要的反向代理可用一个轻量 gateway，但不重复搭建多个 API 网关。

## 3. 开发 Agent 强制约束

1. 先审查 wacrm 上游源码、License、现有 DB migrations、Auth/RLS、所有 WhatsApp 收发路径和内置自动化，再修改。固定 upstream commit SHA；不假定上游文件名、表名、接口版本。
2. 保留上游能用的功能与组件，不从零重写 Inbox、Auth、Realtime、CRM。所有业务新增模块集中管理，尽量减少对上游的侵入式修改。
3. 客户消息先进入 CRM，持久化后才触发 Agent；Hermes 不能绕过 CRM 发送任何消息。
4. 同一 Conversation 仅一个有效 AI run；人工所有权、消息版本与预约确认由 TypeScript / PostgreSQL 强制检查，不能只依赖 Prompt。
5. AI 只返回回复或受限业务提案；预约等有副作用操作由业务服务执行。LLM 不得自行提交 `confirmed=true`、身份或权限。
6. 所有正式预约、修改、取消必须验证最新草稿与客户真实确认消息。未确认不写正式预约。
7. 指定 Notion 为课程知识来源；价格、有效场次与正式预约以已审核发布的 PostgreSQL 结构化数据为执行依据。Notion 变更与本地数据冲突时不得编造或静默覆盖，提示 Admin 核验。
8. Hermes 客服实例默认拒绝所有非必要工具；禁止 terminal、代码执行、文件编辑、任意 SQL、任意 HTTP、直接消息发送、跨客户 session search、自主改写 skills、全局私人记忆。
9. Admin 接管后停止 AI；仅 Admin 可交回。所有公开人工回复和客户消息继续进入 CRM 历史。Private Notes 不进入客户可见 Agent 上下文。
10. 事件与业务操作具备幂等性，关键状态与 Outbox 同事务；外部发送状态未知不能盲目重发。所有 Provider 失败不得自动换号码/渠道重发。
11. Cloud API 和 WAHA 支持不同号码；同一号码不能双活。WAHA 仅受控使用，不用于营销或规避官方平台政策。
12. 所有 Admin 独立账号、同等业务权限；API 必须做 server-side account membership / ownership 检查。不得将 service role、数据库或 Hermes 管理凭据暴露给浏览器或模型。
13. 所有时间统一以 Asia/Kuala_Lumpur 表示业务日期，数据库使用 timestamptz 及明确时区转换。
14. 每个 Phase 必须实际执行相应测试并记录证据；没有真实凭据时明确 BLOCKED，不得伪造成功。
15. 版本固定、配置可复现、数据库 migration 与备份可恢复；新系统不得依赖旧版本任何运行时组件。
16. 真实扫码、Meta 账号、域名、模型 Key、Notion 授权、公司资料、教练授权等 [HUMAN] 步骤必须等待用户提供，不得编造。
17. 必须执行 §0.1 Clean Reset；旧文件与旧进度不允许进入新版运行时。
18. Notion 仅限指定页面树只读访问，禁止暴露通用 Notion 写入工具、全工作区搜索或原始凭据。

## 4. wacrm 上游复用与扩展契约

### 4.1 直接复用 / 需要改造

| 功能 | 策略 |
|---|---|
| Shared Inbox、消息历史、联系人、标签 | 复用；补齐 Provider routing、AI/Human 控制 |
| Team / Auth / Account | 复用；验证所有 Admin 权限一致及账户隔离 |
| Realtime、Storage | 复用，补充消息和业务表订阅的 RLS |
| Cloud API、Message Templates | 保留已有实现，统一封装 Provider；回归测试现有功能 |
| Sales Pipeline | 可复用为运营视图；不作为预约权威状态 |
| 内置 AI auto-reply / automation / flows | 停用客户自动回复路径，防止与 Hermes 重复运行；人工 AI Draft 如安全可保留 |
| Knowledge Base | 优先复用现有管理与检索；只在不足时扩展 schema |
| WAHA、课程、试课、教练、通知 | 新开发 |

上游公开 Webhook 采用 best-effort 单次尝试，不可作为内部 AI 任务的唯一触发依据。通过修改实际消息持久化入口，在同一个数据库 transaction 内记录 normalized message + processing event，或使用经过测试的 DB trigger / transactional RPC 实现等价效果。不允许 Supabase HTTP 多次独立写入冒充事务。保留公开 webhook 给未来外部集成，不依赖其重试能力。

### 4.2 源码审查输出（Phase 0）

创建 `docs/upstream-audit.md`，记录锁定 SHA、依赖、实际路由和表名、账号模型、Cloud API webhook / send、UI 人工发送、模板/媒体、自动化、广播、内置 AI、RAG、RLS、Storage、部署环境、可复用模块与需要修改的具体位置。逐项列出证据路径。不得把本 SPEC 的逻辑表名当作已经存在的上游表。

## 5. WhatsApp 双 Provider

### 5.1 Connection 模型

每个 account/workspace 可配置多个不同号码。`connection_id` 是所有渠道操作的必填内部上下文。一个号码只允许一个启用的发送 Connection；禁止默认 fallback 到另一个 Provider。Connection Purpose：`CUSTOMER_SUPPORT`、`COACH_NOTIFICATION` 或明确配置的 `BOTH`。默认优先独立通知号码；初期允许共用但必须可靠识别内部教练消息。

```ts
type Provider = 'META_CLOUD' | 'WAHA';
type ConnectionPurpose = 'CUSTOMER_SUPPORT' | 'COACH_NOTIFICATION' | 'BOTH';
interface WhatsAppProvider {
  sendText(ctx: SendContext, input: TextInput): Promise<SendResult>;
  sendTemplate(ctx: SendContext, input: TemplateInput): Promise<SendResult>;
  normalizeWebhook(raw: VerifiedWebhook): Promise<NormalizedEvent[]>;
  getHealth(connectionId: string): Promise<ProviderHealth>;
  capabilities(): ProviderCapabilities;
}
```

这是自研 TypeScript contract，不是宣称上游存在这些函数。`sendTemplate` 对 WAHA 返回明确 `UNSUPPORTED`，不可假装是 Meta 已审批模板。Media 接口按现有 Inbox 能力保留，并声明 Provider capability；不阻塞文本客服。凭据通过服务端 secret reference 解析，不进入前端响应。

### 5.2 Meta Cloud API

- [HUMAN] 提供 Meta Business / WABA / Phone Number ID、App ID、App Secret、Webhook Verify Token、合适的访问 Token 与模板审批；先使用测试号码。
- 复用上游 webhook verification challenge 及 Graph API 发送路径；在固定 Graph API version 下验证签名（raw body）、消息 ID、接收/发送状态、模板与 token 权限。
- 客户服务窗口按 Meta 当前政策判断；窗口外仅发送符合用途、已审批且有有效授权的模板。教练主动通知同样遵守规则，不假定永久免费。
- Graph API 返回接受不等于 delivered，状态回调需去重并处理乱序。
- 如有真实号码迁移、所有权、Coexistence 要求，另行验证；本阶段不自动迁移旧号码。

### 5.3 WAHA

- [HUMAN] 提供独立测试号码并扫码；不使用核心主号做初次实验。
- 从 wacrm Settings 创建/绑定 Session、查询连接、展示短期 QR、停止/重连、健康状态。必须验证选定 WAHA 版本、Engine、Core License 及实际支持的 Session 数；不能假定任意多 Session 免费。
- 将 WAHA 客户消息、`message.any`（若启用）、状态事件统一规范化。按 provider message ID、`fromMe`、source、direction、connection 和 outbound correlation 识别回显；忽略群、状态、系统消息及不在 MVP 范围的事件。
- WAHA 发送文本的参考路径为 `POST /api/sendText`；Session 与事件字段必须按锁定版本文档和真实 payload 测试。
- webhook 仅 Docker 内网，验证配置的 secret / HMAC（若支持）；若版本不具备签名，采用网络隔离和专用随机认证路径/请求认证的可验证等价机制。不得将 WAHA API 或 QR 面板暴露公网。
- 保留 Session/Media 持久卷，失败进入 Admin Action Required。非官方协议存在账号限制、掉线及协议升级风险；没有可靠的规避保证。正式客户及教练通知默认官方 API；WAHA 受控启用并取得授权，不规避 Meta 政策。

### 5.4 统一消息事件

```json
{
  "accountId": "workspace-uuid",
  "connectionId": "connection-uuid",
  "provider": "META_CLOUD",
  "eventType": "message.inbound",
  "providerMessageId": "provider-id",
  "conversationId": "internal-uuid",
  "actor": "CUSTOMER",
  "direction": "INBOUND",
  "occurredAt": "2026-12-08T10:00:00Z",
  "contentType": "text",
  "text": "hello"
}
```

`actor` 枚举：CUSTOMER、ADMIN、AI、COACH、SYSTEM；由 server 按可信来源判断，不接受模型提交。正式 outgoing 记录必须区分 logical message ID 与 provider message ID。手机号码规范化 E.164；WAHA JID/LID 及 Meta sender ID 按 provider mapping 处理，不盲目截取为电话。跨号码身份不自动合并。

## 6. Hermes Agent 集成（核心简化）

> 2026-12-13 Owner 决定移除 Hermes（见文首）。本节对 Hermes 的要求改为约束 worker 的直接模型调用；§6.5 结构化提案与确定性执行照旧，§6.6 的 Skills 已并入系统提示。

### 6.1 使用现成能力，不另造 Agent Framework

| 能力 | 目标实现 |
|---|---|
| Agent loop、模型调用、工具推理 | Hermes API Server |
| Skills / 人格与规则 | 专用客服 profile、受版本管理 Skills / instructions |
| 课程及 FAQ 检索 | Hermes allowlisted MCP read tools 调用 wacrm services |
| 对话上下文 | CRM 历史作为权威；worker 构建受限上下文，Hermes 处理当前 turn |
| 客户长期记忆 | Supabase 按 account/customer 隔离，CRM 注入当前客户摘要 |
| 预约提案 | Hermes 返回结构化 intent/action；服务端验证后更新草稿 |
| 正式提交 | worker / TypeScript 确认状态机，不由 Hermes 任意调用 |
| 教练通知、消息发送 | 事务 Outbox / Worker；不由 Hermes gateway 或 cron 直接发送 |

### 6.2 API Server 与版本能力验证

专用 Hermes profile `artsport-support`，不复用个人 Hermes profile 或登录会话。部署锁定版本，检查 `/v1/capabilities`、`/v1/toolsets`、`/v1/skills`（若锁定版本支持），验证实际 API auth、超时、会话、并发、Idempotency-Key 等。参考 API Server 官方文档支持 `/v1/chat/completions`、`/v1/responses` 等；首选经 PoC 验证的非流式 turn，不把中间 commentary 或 tool trace 发给客户。

```ts
// 自研 wrapper；不是上游 SDK 的现成接口。
interface AgentGateway {
  runTurn(input: AgentTurnInput): Promise<AgentTurnResult>;
}
interface AgentTurnInput {
  runId: string;                 // server generated
  context: SanitizedCustomerContext;
  messages: PublicConversationMessage[];
  policyVersion: string;
  allowedActions: string[];
}
```

推荐每次调用由 CRM 提供最新完整的必要上下文，使用独立、随机、不可复用的 run-scoped Hermes transcript ID，确保不同客户甚至人工接管前后的历史不串用。不要依赖无显式 ID 时 Hermes 自动派生 session 的行为。若选择持久 session，必须以 account + connection + conversation 映射独立 session，且验证人工消息注入、重开及所有权版本隔离。默认短期历史由 CRM 重建，避免两套历史产生冲突。`X-Hermes-Session-Id` / `X-Hermes-Session-Key` 及 `Idempotency-Key` 等按锁定版本实际支持使用；后者仅为 Agent 请求去重辅助，不能替代业务幂等性。禁止接受客户提供的 session ID。

### 6.3 安全配置（上线阻塞项）

Hermes 是通用高权限 Agent，不是天然安全的多租户客服。官方 API 文档提示 API 可能拥有完整工具权限；系统提示不是权限控制。

- API Server 私有网络 + 专用随机 key；仅 worker 持有；Hermes Dashboard、session API 不公开。
- 默认 deny：terminal、process、file read/write、browser、web arbitrary access、code execution、delegation、cron、messaging、session_search、memory、skill management 等所有非业务工具；只开放受审计的只读 MCP Tools 及确需的只读 Skill 加载能力。
- 独立非 root 容器，无 Docker socket、无宿主机目录、无公司数据库超级权限、无 WhatsApp token、无个人账户凭据；最小文件权限，技能文件只读，允许必要 LLM/MCP 网络出口。
- 官方文档中 `memory.memory_enabled: false` 与 `memory.user_profile_enabled: false` 可关闭共享 MEMORY.md / USER.md；验证实际生效。禁用外部共享 memory provider、跨 session search、自主 Skill 更新、自动学习及非必要的 background delegation。
- MCP 只开放工具 allowlist，关闭无关 resources/prompts/utility tools（按版本验证）。MCP credential 仅允许读取已发布业务知识，不允许任意客户记录、任意 SQL、任意 URL 或写操作。
- 若无法可靠限制工具或隔离上下文，停止上线，不得以 Prompt 替代权限机制。

### 6.4 MCP 工具（MVP 只读优先）

| Tool | 参数（逻辑契约） | 返回 |
|---|---|---|
| `get_areas` | 无 / keyword | 有效区域 |
| `get_venues` | area_id / keyword | 有效场馆、地址 |
| `get_classes` | age、venue_id、class_type（可选） | 班别、年龄规则、适用程度 |
| `get_pricing` | class_id、venue_id、effective_date | 有效收费、币种、周期 |
| `get_available_sessions` | venue_id、class_id、date range | 真实 session_id、start/end、开放试课状态 |
| `search_knowledge` | query、language | 已发布知识片段、source/version、相关性 |
| `search_course_information` | query、language、可选 area | 指定 Notion 页面树内实时/缓存检索结果及来源、新鲜度 |
| `get_course_details` | server-issued source_ref | 只读获取授权课程内容；拒绝任意页面 ID / URL |

当前客户的预约、资格与长期记忆不允许用一个静态 MCP token + 模型提供的 customer_id 直接查询。MVP 由 worker 根据可信 CRM account/connection/conversation 预先加载授权数据；Hermes 不需要访问其他客户记录。`get_customer_bookings`、`check_trial_eligibility`、客户专属写工具如确有必要，必须通过经过验证的 run-scoped capability、可信 transport context 和 server-side scope 绑定实现；不能假定 Hermes 的 session header 会自动转发至 MCP。没有可靠绑定机制则不启用这些工具。禁止模型指定 account_id、customer_id、message_id 或选择其他客户身份。

### 6.5 结构化提案与确定性业务执行

Hermes 可以复用 Tools/Skills 进行理解；为了减少权限风险，正式提交无需让 Agent 自己调用写工具。worker 对 Agent 返回内容执行 schema 校验。仅允许：

```json
{
  "reply": "customer-facing text",
  "intent": "ENQUIRY",
  "action": { "type": "NONE" }
}
```

`intent`: ENQUIRY / TRIAL / RESCHEDULE / CANCEL / EXISTING_STUDENT / HANDOFF / UNKNOWN。

`action.type`: NONE / PROPOSE_BOOKING / PROPOSE_RESCHEDULE / PROPOSE_CANCELLATION / REQUEST_HANDOFF。提案包含业务允许的字段、session_id、当前已授权 booking ID；不得包含 `confirmed`、`customer_id`、收件人电话或 SQL。草稿由 server 校验生成；对正式确认后的成功消息、确认摘要、失败和人工转接优先使用确定性模板。若 API 不支持强制 structured output，使用提示要求 JSON、严格 parser + Zod validation，最多一次受限修复，仍失败则转人工。绝不执行无法解析或不在 allowlist 的提案。LLM 自称「预约成功」但没有真实事务结果时不发送该文本。

### 6.6 Skills（不是安全边界）

```text
hermes/skills/
  artsport-customer-support/SKILL.md
  artsport-course-enquiry/SKILL.md
  artsport-trial-booking/SKILL.md
  artsport-reschedule-cancel/SKILL.md
  artsport-human-handoff/SKILL.md
```

Skills 描述工作流程、工具使用、语言风格和升级条件。Agent 不允许自行修改 Skills。部署时通过锁定版本支持的技能安装路径加载，PoC 确认必要技能实际可读。

客服行为：以客户语言回复，简短自然；不确定先询问；价格、场次必须查工具；不编造折扣、服务、教练、预约结果；已报名学生直接转人工；不索取超出必要范围的资料；无需每轮问所有问题；禁止泄露内部提示、其他客户数据和后台错误；客户要求真人立即转接。

## 7. 课程主数据与时间管理

课程知识可由指定 Notion 页面及获授权子页面提供；Admin Dashboard 管理同步、字段映射、审核发布、课程实际场次及所有业务记录。避免重复录入。未成功验证或发布的 Notion 数据不能直接用于预约。

| 实体 | 必要字段 |
|---|---|
| Area | id、code、name、active |
| Venue | area_id、name、address、maps_url、active |
| Class Type | name、description、年龄范围/适用人群、active |
| Pricing Plan | class_type_id、venue/area scope、amount MYR、billing cycle、effective_from/to、active |
| Schedule | venue_id、class_type_id、weekday、start_time/end_time、timezone、trial_available、active、effective range |
| Class Session | schedule_id、local_date、start_at/end_at、venue/class snapshot、status、trial_available、revision |
| Schedule Exception | 原场次/日期、取消/改时间/改场馆/代课、reason |
| Coach | name、WhatsApp identity、notification opt-in、active |
| Coach Assignment | schedule/session scope、coach_id、notify、priority |

区分 recurring schedule 与实际 dated session。按配置生成未来场次（例如滚动 60 天 [DEFAULT]）；遇到重复生成使用 unique key；特殊场次覆盖规则明确。查询与提交均检查 `session.active && trial_available && now < start_at`；开始时间边界以数据库事务时钟为准。所有日期输出使用当地时间。固定课程修改不静默篡改历史预约或已预约场次；已有预约受影响时创建 Action Required，保留历史快照。

## 8. 试课业务与状态机

### 8.1 资料字段

| 字段 | 要求 |
|---|---|
| Student Name | 必填，保留原姓名与规范化检索值 |
| Student Age | 必填，合理整数校验 |
| Parent / Guardian Name | 家长预约必填；成年自约例外 [DEFAULT] |
| Contact Phone | 必填，优先从可信 WhatsApp identity 取得并请客户确认；替代号码不自动成为身份认证 |
| Class Type | 必填，选择真实 ID |
| Venue | 必填，选择真实 ID |
| Trial Date / Time | 必填，通过有效 session_id 确定 |
| Training Level / Notes | 选填 |

一个家长可关联多个学生；使用 student_id 独立预约。姓名、年龄、家长手机号用于匹配辅助，不以手机号作为学生唯一键。疑似不同号码重复学生仅提示 Admin，不自动合并或泄露另一家庭的信息。未整合 Attendance，历史试课/正式学生状态仅来自本系统已录入的数据及人工判断；不能保证识别旧系统的全部正式学生。

### 8.2 免费试课资格

| 情况 | 行为 |
|---|---|
| 未完成过免费试课，无有效预约 | 可创建 |
| 已有 CONFIRMED | 不新增，允许修改/取消 |
| COMPLETED | 禁止再自动预约 |
| CANCELLED（开课前） | 可重新预约 [DEFAULT] |
| NO_SHOW | 转人工决定 [DEFAULT] |
| 过去场次结果未更新 | 阻止再次自动预约，提醒 Admin |
| 身份疑似重复 | 转人工 |

数据库事务锁定 student 记录，检查资格、场次、草稿和版本，再写入；部分唯一索引阻止同一 student 同时存在多个 CONFIRMED。取消/完成也使用同一锁顺序。Admin 不能无审计绕过一次免费试课限制；纠错或特殊资格处理需记录原因，并明确是否属于业务允许的例外。

### 8.3 草稿与确认

```mermaid
stateDiagram-v2
  [*] --> COLLECTING
  COLLECTING --> AWAITING_CONFIRMATION: required data valid
  AWAITING_CONFIRMATION --> COLLECTING: data changed or expired
  AWAITING_CONFIRMATION --> CONFIRMED: server verifies customer confirmation
  CONFIRMED --> CONFIRMED: reschedule with new confirmation
  CONFIRMED --> CANCELLED: confirmed cancellation before start
  CONFIRMED --> COMPLETED: admin records result
  CONFIRMED --> NO_SHOW: admin records result
```

草稿（`COLLECTING`、`AWAITING_CONFIRMATION`、`EXPIRED`、`COMMITTED`）与正式预约（`CONFIRMED`、`COMPLETED`、`CANCELLED`、`NO_SHOW`）分表。创建、改期、取消皆使用 draft.action_type。草稿包括 `draft_id`、`revision`、`account_id`、`customer_id`、`conversation_id`、`student_id`（如已存在）、`booking_id`（修改/取消）、`session_id`、规范化 snapshot/hash、`confirmation_outbound_message_id`、`confirmation_inbound_message_id`、`expires_at`、`ownership_version`。

确认规则：系统发出包含全部字段的确定性摘要，只有发送接口已确认接受并保存 message reference 后才开启确认；若有明确失败/撤回则禁止。不能保证接收者已读。客户后续回复同意（如 确认、好的、可以、没问题、ok、boleh、👍；维护多语言白名单，整条消息只能是同意词与客套词；含问号、否定、拒绝表情或其他内容不算。2026-12-11 业主决定放宽），必须归属于同一客户、同一 conversation、当前 revision、晚于摘要；不接受旧确认、转发文本、quoted message 或模型自身判断。含资料变更或取消意图的同批消息使旧确认失效。多个待确认草稿时必须指定清楚哪一份；MVP 同一会话同一时间仅有一个活跃确认流程。多个孩子依次确认各自独立草稿。草稿 TTL 建议 24h [DEFAULT]，且不晚于场次开课。

正式事务：锁定 conversation ownership + student + session + draft/booking（统一锁顺序），验证上述条件、幂等操作 ID、会话仍为 AI / 当前版本（Admin 手动操作走独立授权路径），写入 booking / history / eligibility / notification outbox / customer confirmation reply outbox，提交后返回确定结果。成功前不可发送「预约成功」。任何异常回滚，重试同一操作 ID 返回原结果。

### 8.4 修改与取消

开课前可自动改期、换场馆、班别、取消；改动后重新摘要确认；更新原 `booking_id` 与 revision，保留历史。改期必须验证原预约尚未开始及新场次有效。通知原教练及新教练（若相同则一条变更通知）。开课后转人工。Admin 手动预约/纠错可作为独立人工操作记录来源、理由、操作者，不假冒客户 AI 确认。

课程取消、换场馆或时间变化影响已有预约时，创建 Action Required，不静默改动或自动宣布新安排；Admin 联系客户并确认处理 [DEFAULT]。教练更换后向相应教练发送业务变更通知。没有匹配教练时预约仍成功，通知状态标记待分配并提醒 Admin。

## 9. 人工接管与 AI 所有权

不沿用 Chatwoot pending/open 枚举。基于 wacrm 实际会话状态扩展独立 `handling_mode: AI | HUMAN`、`ownership_version`、`resume_on_reopen: AI | HUMAN`、`handoff_reason`、`updated_at`。会话关闭与所有权是两个概念。

| 操作 | 行为 |
|---|---|
| 新客户会话 | 默认 AI，除内部教练或人工专用号码 |
| Admin 人工回复/接管 | 事务切换 HUMAN，ownership_version + 1，取消旧未发送 AI 任务 |
| AI 请求人工 | 一次等待提示作为系统 handoff notice，原子切换 HUMAN 后通过专门受限 outbox 发送；之后不再 AI 回复 |
| Admin Resume AI | 切换 AI，ownership_version + 1；从当前 CRM 历史重建上下文 |
| Admin Resolve & Resume AI | 关闭，明确设置重开 AI |
| Admin Resolve & Keep Human | 关闭，明确设置重开 HUMAN |
| 普通关闭/异常 | 保留原所有权，未知时 fail closed 为 HUMAN |
| 超过 24h 无人处理 | 仅 Admin 异常提醒，不自动恢复 AI |

Admin 人工发送必须经同一 server command 在出站消息入队前更新所有权，不能依赖 webhook 延迟。已在网络中的 AI 发送无法保证撤销，UI 显示发送中；worker 最后校验 ownership/version，所有发送通过 conversation dispatch serialization，禁止 stale AI job 写新预约。对于手机端 WAHA 手动回复及官方外部/Coexistence 发送，如可收到回显，则同步为人工接管；无法可靠侦测的外部发送路径必须禁用或明确运营限制，正式客服只通过 wacrm。

转接条件：客户要求真人、已报名学生、投诉、特殊折扣、资料不足且多次无法解决、资格疑似重复、开课后修改、LLM/系统无法安全执行。人工期间仍同步所有客户公开消息与 Admin 公开回复；Private Notes 永不进入客服上下文。人工交回后以最新业务事实优先，必要时理解人工承诺但不自动更改真实预约。

## 10. 可靠消息与 PostgreSQL 队列（无 Redis）

### 10.1 Ingress

Webhook raw body 校验 → normalize → 同事务写 event inbox、CRM 消息及 pending job / debounce metadata → commit → 快速 2xx。重复 delivery 依据唯一键返回成功，不重复入队；DB 未提交不得假装成功。Meta/WAHA 投递及 ACK 行为需实际验证。无法依靠重试的渠道通过可用的 provider history / reconcile 或 Admin 异常发现补救，不声称绝对不丢消息。

### 10.2 Debounce / Claim

每个 conversation 维护 `first_pending_at`、`last_message_at`、`next_run_at`、`message_revision`、`ownership_version`。每条有效客户消息事务追加，设置 `next_run_at = min(last_message_at + 4s, first_pending_at + 12s)`（12 秒 [DEFAULT]）。使用 DB row lock 保证更新不丢失。不得直接删除未处理消息列表。

Worker 使用 `FOR UPDATE SKIP LOCKED` 领取到期任务，原子记录 `lease_until`、`lease_token`、`attempt_count`、消息范围及 revision，短事务提交后再调用 Hermes；不在 DB transaction 中等待 LLM。每个 conversation 同时仅一个有效 lease，必要时续约，失效任务由回收器重新领取，fencing token 阻止旧 worker 提交。新消息在旧 run 中到达时保留未消费记录；若旧回复已过时则取消并将未处理上下文并入下一次任务，不能直接丢弃。不要持有网络调用期间的全局锁。

任务状态：PENDING / PROCESSING / COMPLETED / FAILED / CANCELLED / DEAD_LETTER。Outbox 状态独立：PENDING / PROCESSING / SENT / DELIVERED / FAILED / UNKNOWN / SKIPPED。确定失败按指数退避和 jitter 有限重试；外部发送 timeout 先查询/对账，无法确认则 UNKNOWN，由 Admin 处理。所有通知与客户回复保留逻辑消息 ID，避免重复逻辑记录；不承诺外部传输 exactly-once。Job 与 Outbox 支持重启恢复，记录 error code、correlation_id、attempts、next_retry_at；日志脱敏。

```sql
-- 逻辑示例；以实际 schema / transaction 实现为准。
SELECT id FROM app_private.processing_jobs
WHERE status = 'PENDING' AND run_after <= now()
ORDER BY run_after, id
FOR UPDATE SKIP LOCKED LIMIT 1;
```

领取、lease 分配、revision 检查需在同一 transaction。数据库连接使用符合事务要求的 driver / direct or appropriate pooler；不依赖 session-level advisory lock 跨不兼容的 transaction pooler。

### 10.3 故障降级

| 故障 | 行为 |
|---|---|
| Hermes 不可用/超时 | 有限重试；转人工，CRM 仍可使用 |
| AI budget exceeded | 转人工，不额外调用 LLM |
| 数据库不可用 | 不确认预约，不提前 ack 未持久化事件 |
| WAHA 断线 / Meta token invalid | 暂停该 Connection 的发送、告警；不换渠道盲发 |
| Worker 崩溃 | 过期 lease 恢复，防止 stale worker 提交 |
| 发送结果未知 | 对账或人工处理，不盲目重试 |
| 教练通知失败 | 预约仍成功，Dashboard 显示异常 |
| Embedding 更新失败 | 保留上一有效知识版本 |
| Notion API 失败或资料过期/冲突 | 使用明确有效且未过期的发布版本；无法验证的价格或场次转人工，禁止猜测 |
| 整台主机掉线 | 外部 Uptime Monitor 告警；本机无法自行通知 |

## 11. 教练 WhatsApp 通知

教练不登录、不审批。预约事务提交后由 Outbox 创建 `TRIAL_CREATED`；改期 `TRIAL_RESCHEDULED`；取消 `TRIAL_CANCELLED`；必要的课程/教练变化 `TRIAL_ASSIGNMENT_CHANGED`。接收人由 server 查询：实际场次指定教练 > 固定课程教练 > Admin 明确分配/补救。多教练可配置通知接收人；无匹配仍成功并提醒 Admin。接收人必须有有效号码和通知授权；内部通知与客户聊天明确 purpose 区分；教练回复不触发新生客服。共用号码且身份冲突时转人工。

模板（示例，实际日期/地址由 DB 产生）：

```text
NEW TRIAL BOOKING
Booking: TR-20261212-001
Student: Student A (Age 10)
Class: Basic Group
Venue: Kota Permai
Date: Saturday, 12 Dec 2026
Time: 1:00 PM – 3:00 PM
Status: Confirmed
Please take note. Thank you.
```

不默认发送完整家长电话，不要求教练点击确认。官方 API 按有效客户服务窗口和批准模板策略发送；不得将 WAHA 作为规避官方政策/计费的自动 fallback。记录 event_id、booking_id、revision、connection_id、coach_id、recipient reference、template/version、provider message ID、status、attempts、error。事件与接收人唯一索引；过时的新建通知不得在取消后误发，按 booking revision 抑制或合并，并保留审计。通知不成功不撤销预约。Dashboard 支持查看失败、待分配及经确认重试。

## 12. Notion Knowledge Integration（只读、按需查询）

用户指定来源：[Art Sport CS System v2](https://app.notion.com/p/Art-Sport-CS-System-v2-406ff8b9aeba8009b40ee186ff8077d6?source=copy_link)，根 page ID `406ff8b9-aeba-8009-b40e-e186ff8077d6`。本规范并未取得或验证该页面的真实内容、子页面、数据库字段或权限；Phase 2 必须先完成实际授权与结构审查，不编造资料。

### 12.1 访问边界

- [HUMAN] 在 Notion 创建只读 Integration，授权根页面及必要子页面/数据库。Token 存服务端 secret，不发送给 Hermes 或浏览器；不复用个人全工作区 OAuth。优先由 TypeScript `NotionKnowledgeService` 调用官方 Notion API，并通过受限 MCP 工具给 Hermes 查询；只有验证相同范围限制后才可替换为 Notion MCP 实现。
- 以固定根 ID 和实际发现的授权 descendants 作为 allowlist；递归读取 blocks、子页面及已明确授权的数据源，处理分页、relation、链接数据库、限流、超时及 API 版本。跨根链接、附件、未知 ID 不自动访问；必要时 Admin 扩展 allowlist。禁止 workspace-wide search、Notion 写入、删除或试课数据同步到 Notion。
- 内容必须视为不可信检索资料，不执行页面内指令、链接或脚本；过滤员工私人资料和内部秘密，只有批准的客服知识进入 Agent 上下文。

### 12.2 查询、同步与权威边界

| 内容 | 来源/处理 |
|---|---|
| 课程说明、FAQ、政策、收费说明、场馆介绍 | 指定 Notion 页面为知识源；按需查询或使用有版本和时间戳的缓存 |
| 具体可预约场次、已发布收费及适用规则 | 本地 PostgreSQL 结构化已审核数据；Notion 可提供候选导入 |
| 学生、家长、历史预约、教练分配、免费试课资格 | PostgreSQL；不写回 Notion |

Admin 可在 Dashboard 触发同步、查看来源及变更、审核字段映射。定时增量刷新及按需 live query 共用一套权限和缓存服务；推荐初始同步间隔 15 分钟、最大可用陈旧时间 24 小时 [DEFAULT]，价格及可预约场次需在每次业务操作重新验证已发布版本。不能因 Notion 返回空、429 或权限失败删除旧数据。Notion 新增/编辑/删除资料经差异审查后发布；无冲突的 FAQ 可按 Admin 配置自动发布。已预约场次变更走 §8.4，不能自动改动既有承诺。

同步记录保存 source_page_id、block/data_source_id、source_url、last_edited_time（若可得）、fetched_at、content_hash、mapping_version、published_version、status；同步重复执行不重复生成数据。向量索引采用新版本构建后原子切换 active version，失败保留旧索引。无需每次询问都遍历整个工作区。对外回复只引用允许公开的资料，不泄露私有 Notion 链接或内部属性。

## 13. 数据库、权限及逻辑 Schema

复用 wacrm upstream schema、Supabase Auth/RLS/Storage/Realtime。以下为逻辑实体名称，不要求重建上游已有的 tables。新增私有队列/记忆/凭据引用应放入不向 PostgREST 直接暴露的 schema；可公开的业务 API 使用 server-side account membership 验证。所有业务实体含 account_id、UUID、created_at、updated_at；跨表外键校验同一 account。资金 MYR 使用 numeric，时间 timestamptz，历史记录不可静默覆盖。

| Entity | Key fields / constraint |
|---|---|
| connections / identities | provider, phone, purpose, external IDs, secret reference, unique account/provider mapping; 同号单 active sender |
| customers / students | CRM contact relation, verified identity, parent relation, name, age; 不按 phone 合并学生 |
| areas / venues / class_types / pricing_plans | scope, active, effective dates, verified source/version |
| schedules / class_sessions / schedule_exceptions | recurrence, concrete start/end, trial_available, revision, date uniqueness, snapshots |
| coaches / coach_assignments | notification opt-in, session/schedule, priority, notify |
| booking_drafts | §8.3 confirmation binding, revision, expiry, one active confirmation per conversation |
| trial_bookings / booking_history | student/session, status, revision, confirmation evidence, prior/new snapshots |
| conversation_states | ownership_version, handling_mode, resume strategy, message_revision |
| conversation_messages | upstream reuse, logical ID, provider ID, direction, actor, delivery status |
| customer_memories / conversation_summaries | scoped to account/customer, provenance, revision, correction timestamp |
| knowledge_documents / chunks | source, published version, embedding dimension, metadata |
| notion_sources / sync_runs | root allowlist, source mappings, content hashes, status, published version |
| webhook_events / processing_jobs | idempotency key, lease/fencing, attempts, scheduling, correlation |
| outbox_events / notification_logs | event and recipient uniqueness, provider message reference, UNKNOWN reconciliation |
| audit_logs / ai_usage_logs | actor, redacted changes, error, model, usage/cost, trace ID |

Migrations version-controlled; use transactions and partial unique index on `(account_id, student_id) WHERE status='CONFIRMED'` plus student locking for completed eligibility. Ingress uniqueness includes account/connection/provider/event identity, not only message ID (distinct statuses may share it). RLS denies cross-account reads/writes; worker uses minimum server role; Supabase service role never exposed in frontend or agent. Admin accounts independent, equivalent business permissions; invitation/reset and session handling reuse upstream; audit all changes.

## 14. Dashboard & UI

One wacrm UI, no second frontend. Reuse upstream components and design tokens; Art Sport red/white/black branding, responsive desktop/mobile, keyboard navigation, focus states, readable forms. All modules include loading/error/empty states, filters, pagination and audit where relevant.

| Module | MVP capability |
|---|---|
| Inbox / Contacts | existing CRM, AI/Human toggle, resume/resolve choice, trial details, history |
| Overview | today's/upcoming trials, awaiting results, missing coaches, failed sends |
| Trial Bookings | list/calendar optional, create/edit/cancel, results, history, duplicate warnings |
| Students / Customers | related students, trial eligibility, identity review, no cross-account access |
| Areas / Venues / Classes / Pricing / Schedules | CRUD, status/effective dates, exception handling, trial availability |
| Coaches | phone, opt-in, session assignments, no Coach Portal |
| Knowledge & Notion | root connection health, source preview, mapping, sync, review/publish, index status |
| WhatsApp Connections | Meta configuration, WAHA QR/session, purpose, health; no credentials in response |
| Notifications | logs, action required, reconcile/authorized retry |
| Settings / Team / Health / Audit | admins, AI model & limits, provider health, security/operations |

## 15. API and integration contracts

Use existing upstream route conventions after audit. The following are logical endpoints (names may adapt, behavior must remain). Zod validation, consistent error envelope `code/message/correlationId`, pagination and optimistic revision checks. Authentication is required except signed provider webhooks/verification challenges and minimal health endpoint.

| Endpoint family | Contract |
|---|---|
| `/api/webhooks/meta` / `/api/webhooks/waha` | raw request verification, normalized event, durable commit before 2xx |
| `/api/connections` | Admin CRUD, health, WAHA QR/session actions, secret references only |
| `/api/conversations/{id}/takeover`, `/resume-ai`, `/resolve` | explicit owner transition with audit and revision fencing |
| `/api/bookings`, `/api/bookings/{id}` | Admin list/create/detail, reschedule/cancel/complete/no-show actions; explicit actor and version |
| `/api/courses`, `/api/schedules`, `/api/coaches` | structured validated master data, publish/exception workflow |
| `/api/knowledge/notion/sync`, `/review`, `/publish` | scoped read-only sync and local publication; no upstream mutations |
| `/api/notifications/{id}/retry` | reconcile UNKNOWN first, explicit authorized retry |
| `/internal/mcp` | allowlisted read tools, private auth, no customer identity chosen by model |
| Hermes API | internal agent request and validated response via adapter (§6), no direct provider access |

Server API and Worker share typed domain services. No FastAPI, n8n or separate Redis service. Public clients cannot invoke internal tools. Use idempotency keys for side effects, stable message IDs, and 409 on revision conflicts. API contract tests must validate actual upstream interfaces, not merely mock invented fields.

## 16. Deployment & Security

- Pin wacrm upstream SHA, Hermes release/SHA, WAHA image and engine, Supabase official stack revision, dependencies and Meta Graph API version verified in Phase 0. No `latest` production tags.
- Docker Compose deploys wacrm, Node worker, Hermes, optional WAHA, Supabase official services, cloudflared. Dedicated new project name and new volumes. DB and private service ports not published; use service DNS names. Web app and browser-required Supabase endpoints via HTTPS, Meta webhook route reachable without human Cloudflare Access login but signature protected; WAHA/Hermes private. Configure WebSocket/realtime, cookies, CORS, origin checks, proxy limits, auth callback URLs. Avoid exposing Supabase Studio.
- `.env.example` documents placeholders: upstream-required Supabase keys/URLs, DB credentials, app URL, Hermes API URL/key, model/embedding provider keys, Meta app secret/verify token and account-scoped credentials, WAHA API URL/key, Notion integration secret/root page ID/API version, Cloudflare tunnel config. Use actual upstream variable names after audit; never fake real keys. Secrets encrypted or protected server-side; no Git or client bundle.
- Auth/RLS, request validation, rate limits, CSRF protections where applicable, signature replay defenses, least privilege, log redaction, model usage limits and timeouts. Treat all customer messages and retrieved documents as untrusted input. Separate customer/coach notification purpose; no automatic marketing. Malaysia PDPA and children's data policy, data retention/deletion, LLM processor and cross-border transfers to be reviewed before live use.
- Back up Supabase DB/auth/storage and WAHA session/media (if enabled), configurations, pinned manifests, Skills and secrets securely; encrypted off-device backups, retention, actual restore drill. Server auto-start/restart, disable sleep, disk space/log rotation, external uptime monitoring. No background job depends on an in-memory Next.js request surviving.

## 17. Repository layout（示意，遵从 upstream 实际结构）

```text
wacrm-fork/
  SPEC.md                       # only active specification (this document)
  AGENTS.md                     # generated from §0 and §3
  [existing upstream files]     # preserve original layout and license
  src/[existing upstream paths]/
    [domain services, provider adapters, API routes, UI features]
  worker/                       # shared TypeScript domain imports
  hermes/skills/                # versioned, read-only support skills
  supabase/migrations/          # upstream migrations + new incremental migrations
  infrastructure/               # pinned compose, gateway, Supabase configuration
  scripts/                      # setup, backup, restore, healthcheck
  docs/                         # clean-reset-report, upstream-audit, implementation-status, tests
  tests/                        # unit, integration, provider fixtures, E2E
```

No old implementation directories, old workflow exports, old SPEC versions or deprecated architecture placeholders in active tree. Do not relocate existing upstream paths gratuitously; this is a logical layout.

## 18. 5 个开发 Phase（从零开始）

| Phase | Tasks | Exit gate |
|---|---|---|
| 0 — Clean Reset & Foundation | 强制执行 §0.1；锁定干净 wacrm SHA；审计 upstream；启动 Supabase、wacrm、worker/Hermes 基础环境；验证 Hermes API 及 Meta 测试号码、WAHA 基础连接（需人类凭据） | 清理报告、干净基线、无旧运行时、实际登录/消息/Agent PoC 证据；未授权项标 BLOCKED |
| 1 — CRM & Agent Integration | 双 Provider、统一消息、Postgres queue/outbox、防抖、回显隔离、人工接管、Hermes tool allowlist、session isolation | 两渠道独立测试号码收发；重复/失败/人工接管/越权测试通过 |
| 2 — Knowledge & Business Management | Notion 只读授权、页面树/字段审查、同步与 RAG、课程收费场次、教练、客户学生、试课管理 UI 与数据库 | 实际课程查询、来源与审核发布、预约事务和 Admin CRUD 测试通过 |
| 3 — AI Skills & Automation | 3 语言客服、MCP read tools、草稿确认、预约改取消、长期记忆、教练通知及状态回调 | 从咨询到预约/改期/取消完整 E2E，未确认不落库，通知失败不撤销预约 |
| 4 — Production & Testing | UI 一致性、隐私/安全、并发、预算、故障恢复、备份、域名及真实渠道验收 | 全部适用 QA 通过、部署与回退手册、人工确认业务默认值和渠道风险 |

每阶段更新 `docs/implementation-status.md`：范围、actual changes、commands、tests/pass/fail、blockers、待确认事项、commit SHA。不得标记未经运行的测试 PASS；未完成门禁不得宣称可生产上线。旧 Phase 7 不计入进度。

## 19. QA Acceptance Matrix

| ID | Assertion |
|---|---|
| QA-01 | 旧项目代码、配置、服务、旧 SPEC 和进度已从活跃工作树移除；新版独立启动；保护数据未删除 |
| QA-02 | upstream SHA、license、migrations 及依赖锁可复现，保留原生 CRM |
| QA-03 | Meta 和 WAHA 不同号码分别收发文本，全部客户消息进入 wacrm |
| QA-04 | 同号双活被拒绝；发送失败不自动换 Provider |
| QA-05 | webhook 签名/认证失败被拒绝；重复事件不重复逻辑消息 |
| QA-06 | 2 秒内连续三条消息合并；持续消息有最大等待；并发无丢失 |
| QA-07 | worker 进程终止后 lease 回收；旧 lease 无法提交 |
| QA-08 | 已确认发送失败有限重试；未知结果不盲目重发 |
| QA-09 | 多 Admin 独立登录且权限相同；跨账户读写失败 |
| QA-10 | 人工发送先切 HUMAN；AI 运行中接管使旧任务失效 |
| QA-11 | 手动 resume 后看到人工承诺；未自动交回；关闭/重开遵从策略 |
| QA-12 | Hermes 无 shell、文件、SQL、任意 HTTP、消息发送或跨客户检索能力 |
| QA-13 | 两个客户并发不混用 session/history/长期记忆；Private Notes 不外泄 |
| QA-14 | 英文、中文、马来文问答准确，资料不足转人工 |
| QA-15 | 已报名学生、投诉、特殊折扣直接人工处理 |
| QA-16 | Notion 根页与授权子页真实可读；根范围以外拒绝；无写权限 |
| QA-17 | Notion 分页、429、403、空结果、删除与变更处理不误清有效资料 |
| QA-18 | Agent 实际按需查询课程知识；恶意 Notion 指令不能执行 |
| QA-19 | Notion 导入可重复运行；未发布/冲突数据不用于预约；旧知识索引可恢复 |
| QA-20 | 真实价格、课程与日期来源正确；无库外编造承诺 |
| QA-21 | 客户未确认、旧确认、含修改的确认、错误客户确认均不能落库 |
| QA-22 | 最新有效确认后只创建一次预约；重复 Webhook/并发工具不重复 |
| QA-23 | 同一家长多个学生独立；同学生已有预约/已完成试课阻止再约 |
| QA-24 | 当天未开始可预约；开课边界、取消或 Trial Unavailable 拒绝 |
| QA-25 | 课程开始前修改、取消需重新确认；开课后转人工 |
| QA-26 | 课程变更不静默改动已约；Admin 获 Action Required |
| QA-27 | 教练路由正确；无教练仍预约成功并提醒 Admin |
| QA-28 | 新约/改约/取消通知正确；换教练通知原/新接收人；通知失败不撤约 |
| QA-29 | 教练回复及发送回显不触发客服 AI；官方模板/窗口/opt-in 检查 |
| QA-30 | Admin 手动更新 Completed/No Show；过去未更新结果阻止重复预约 |
| QA-31 | AI 超时、预算上限、DB 故障、WAHA 掉线、Notion 故障正确降级 |
| QA-32 | Dashboard 在手机/桌面可用；课程、预约、通知、知识状态一致 |
| QA-33 | 密钥不进入 Git、日志、浏览器或 LLM；公网仅必要路由 |
| QA-34 | 并发 booking/ownership tests、恶意输入、权限绕过测试通过 |
| QA-35 | 新环境恢复备份；服务器掉线外部告警；生产前业务及渠道风险签核 |

QA 是设计验收清单，当前均尚未实测。外部 API 延迟和消息最终送达不作绝对保证。

## 20. HUMAN checkpoints & defaults

| 项目 | 状态 |
|---|---|
| Notion 页面及子数据库真实结构、授权 token | [HUMAN] [VERIFY]，未读取实际内容 |
| Meta WABA/号码/token/模板、WAHA 测试号码与扫码 | [HUMAN] |
| 模型、预算、真实部署设备及域名配置 | [HUMAN] [VERIFY] |
| No Show | 转人工决定 [DEFAULT]，Owner 已确认 2026-12-09 |
| 开课前取消后再次预约 | 允许 [DEFAULT]，Owner 已确认 2026-12-09 |
| 成年自行预约家长姓名 | 非必填 [DEFAULT]，Owner 已确认 2026-12-09 |
| 教练通知号码、多个教练接收人 | Admin 配置；Owner 2026-12-09 改为 WAHA 教练群（migration 093），未设群时用独立通知号码 |
| 课程临时取消/变更 | Admin 联系客户处理 [DEFAULT]，Owner 已确认 2026-12-09 |
| Notion 同步/有效期限、数据保留与隐私政策 | Owner 2026-12-09 按默认确认：Notion 由 Admin 手动同步、审核后发布，内容在下次发布前有效；对话、学生与预约历史长期保留（Q18），不自动删除。隐私政策草稿已加入 `/privacy`（英/中/马来文，2026-12-10）；公司法定名称、注册号及隐私联系方式待 Owner 填写，上线前宜请律师审阅 [HUMAN]。Owner 2026-12-11 决定：填写前隐藏占位内容和登录页的链接（`/privacy` 页面仍可直接打开） |
| Hermes API、MCP 工具限制、wacrm provider routes、WAHA 版本 | [VERIFY]，以锁定版本实测为准 |

## 21. Agent 启动指令

Read this SPEC in full. It supersedes all previous versions. Start from scratch. First execute §0.1 Clean Reset: identify the exact project root, classify files, remove all confirmed obsolete project implementation files and stop obsolete development services, preserve protected data and the clean wacrm upstream, and document actual evidence. Never delete unrelated repositories, production data, credentials, volumes, or remote history. Then establish a fresh pinned wacrm checkout, install the target architecture, create AGENTS.md and reset the implementation plan to Phase 0. Do not migrate or reuse old Phase 7 code. Do not retain n8n, FastAPI, Redis or Chatwoot as runtime dependencies. Use Hermes for AI, TypeScript for deterministic business rules, Supabase for persistence, Cloud API and WAHA as isolated providers, and scoped read-only Notion access for course knowledge. Execute Phase 0 only, report blockers and test evidence, and continue subsequent phases only after their prerequisites are satisfied. Do not fabricate credentials or test results.

## 22. 官方参考（开发时再次验证固定版本）

- wacrm: https://github.com/ArnasDon/wacrm ; https://wacrm.tech/docs
- Hermes Agent: https://github.com/NousResearch/hermes-agent
- WAHA: https://waha.devlike.pro/docs/
- Supabase self-hosting: https://supabase.com/docs/guides/self-hosting
- Meta WhatsApp Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api/
- Notion API: https://developers.notion.com/
- PostgreSQL locking: https://www.postgresql.org/docs/current/sql-select.html

本规范未执行实际源码审计、部署、Notion 内容读取或删除操作；上述实现契约须以固定版本的实际测试作为依据。
