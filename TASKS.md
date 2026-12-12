# Checklist

## Standing goal

Keep advancing SPEC v4.0.1 Phases 1–4 until every [QA matrix](docs/qa-matrix.md) row is LOCAL or verified live. Each round: pick the highest-risk open row, fix it, run `tsc`, `vitest`, `eslint` and `scripts/verify-clean-migrations.sh`, update the matrix and `docs/implementation-status.md`. Never claim a gate that was not run. WAHA is connected to the owner's personal WhatsApp: protect it (allow-list, pacing) before any new automation.

只列还没做完的事。做过的事和检查结果见 [implementation status](docs/implementation-status.md)；2026-12-12 整理前的完整清单在 git 提交 `9232b2d`。

## 上线前

- [ ] 正式号码：现在用的是个人 WhatsApp，放行名单只有 2 个号码；对家长开放要换独立号码并改名单。
- [ ] 手机实测：语音；发文字后“正在输入”是否一直显示；发图片和 PDF；收到附件后收件箱能看到、联系人有名字；完整走一遍订课。
- [ ] 管理员打开 Settings → WhatsApp，确认显示 Connected 和自己的号码。
- [ ] 挑时间重建 WAHA 容器，让 `waha-egress` 网络隔离生效。
- [ ] 域名和 Cloudflare 通道。
- [ ] QA matrix 里剩下的 PARTIAL / BLOCKED 行；QA-31 断线演练需要另一个号码；最后签核。

## 可靠性

- [ ] 每天自动备份数据库，并复制到另一块盘（`scripts/backup.sh` 已有，还没定时；备份密码由 owner 自己设）。
- [ ] 系统掉线时发告警。
- [ ] 电脑用电池时 1 分钟就睡眠，睡了就不回复；确认 Docker 会开机自启。
- [ ] 建一个自己的远程仓库（现在只有上游 `upstream`，不能往那里推）。
- [ ] OpenCode Go 停用或额度用完时没有备用模型，AI 就回不了消息。

## 要 owner 填

- [ ] 6 份知识模板（填完勾选 “AI uses it”）。
- [ ] 19 个场地的地址和 Google 地图链接。
- [ ] 班级说明和年龄范围。
- [ ] 教练通知：设教练群，或给同意的教练勾选 “Agreed to notifications”；群和号码还要在放行名单里。
- [ ] 隐私页的公司名称、注册号和联系方式（`src/app/privacy/page.tsx`，填好前隐藏）。

## 小改进（还没决定做）

- [ ] 订课确认里带预约编号（要改 `try_confirm_draft`，编号在订课提交时才生成）。
- [ ] 订课摘要只显示开始时间，没有结束时间。
- [ ] `scripts/e2e-local.mjs` 可能跑不通：它用的邀请豁免会被迁移 097 拒绝（未验证）。

## 暂停（owner 决定）

- Meta（Cloud API）界面已隐藏（`META_ENABLED`），相关验收暂停。
- 订课写进 Notion：需要有写权限的 token 和目标数据库。Notion 导入页从菜单隐藏。
- 按钮、列表、投票消息暂不做（2026-12-12）。
- Hermes 不开任何工具，只读 MCP 不接。
- Notion 页面自动对应到价格和课表：没做。
- 按 `@lid` 查电话号码需要开 WAHA 的 NOWEB store（要重建会话）：为保护个人 WhatsApp，没做。
- 提示缓存只部分命中：用量很小，不处理。
- OpenCode Go 的 key 放在服务器上，网页不设输入框（2026-12-12）。
