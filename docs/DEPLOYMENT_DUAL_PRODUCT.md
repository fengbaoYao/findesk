# 双产品架构线上部署与清理指南（Chat-Bot + Personal-Agent · GrokBot 沙箱版）

> 本文档为代码仓库同步版本（位于 `redesign/docs/DEPLOYMENT_DUAL_PRODUCT.md`），对应包含 **GrokBot 式沙箱长程任务执行器**、**Chat-Bot 定时任务收口与一键委派** 以及 **`@aora-bot/react` + `@aora-bot/engine` 动态角色头像** 的最新双产品架构发布要求。所有敏感密钥在本文中均仅以环境变量名占位展示。

---

## 1. 本次上线核心基础设施变化

1. **新增前端依赖（务必运行 `npm ci`）**：
   - `@aora-bot/react`（`0.3.0`）
   - `@aora-bot/engine`（`0.3.0`）
2. **新增数据库迁移**：
   - 需在 `0035_personal_knowledge.sql` 之后顺序执行 **`supabase/migrations/0036_agent_roles_sandbox.sql`**（为 `fb_bots`、`fb_monitors`、`fb_tasks` 扩展角色预设、Aora 头像配置、自动派单开关与执行模式字段）。
3. **新增受控沙箱目录与子进程执行**：
   - 后端 `api/financial_bot/sandbox_executor.py` 会在 `FINANCIAL_BOT_SANDBOX_DIR`（未设置时默认 `<db_dir>/sandboxes`）下为长程任务创建隔离工作区，并运行本地 Python 脚本产出图表（如 SVG）与报告。运行用户需具备目录读写权与 Python 执行权。
4. **去重删减文件**：
   - 已删除冗余组件 `components/personal-agent/monitors-panel.tsx` 与 `components/personal-agent/inbox-panel.tsx`，定时任务中心统一收敛于 Chat-Bot `components/chat-bot/schedule-panel.tsx`。

---

## 2. 废弃文件清理清单

使用增量压缩包（例如 `scripts/deploy-sv.sh` 中的 `tar -xzf`）覆盖服务器目录时，不会自动删除旧版本中已废弃的文件，部署同步前请在 `redesign/` 目录执行以下清理：

```bash
rm -rf \
  app/api/mausbot \
  app/bot \
  app/work \
  app/dashboard \
  app/stocks \
  app/charts \
  app/news \
  app/hotspots \
  app/portfolio \
  app/v2 \
  app/v3 \
  v2-mock \
  app/v4/notebook/page.tsx \
  app/v4/notebook/notebook-desk.tsx \
  components/financial-bot \
  components/v2 \
  components/workspace-shell.tsx \
  components/agent-chat.tsx \
  components/agent-lab-bar.tsx \
  components/workspace-tools.tsx \
  components/workspace-panel-resizer.tsx \
  components/personal-agent/monitors-panel.tsx \
  components/personal-agent/inbox-panel.tsx \
  scripts/bundle-financial-bot-css.mjs \
  .next \
  .next-dev
```

### 必须保留的目录与资产（勿删）

- **公开笔记本**：`app/v4/notebook/public/**`、`api/notebook/**`、`deploy/public_notebook/**`
- **双产品前端与 Aora 组件**：`app/chat/**`、`app/agent/**`、`app/landing/**`、`components/chat-bot/**`、`components/personal-agent/**`、`components/aora/**`、`lib/aora/**`、`components/product-nav.tsx`、`components/research-trace.tsx`
- **兼容库与类型**：`lib/v2/api.ts`、`lib/findesk-v3.ts`、`lib/financial-bot/**`、`lib/bot-transcript-scroll.ts`
- **后端核心模块**：`api/v3_bot.py`、`api/chat_studio.py`、`api/financial_bot/**`（含 `sandbox_executor.py`、`executor.py`、`monitors.py`、`routes.py`）
- **重定向规则**：`next.config.ts`（确保 `/bot`、`/v2/bot`、`/v3/bot` -> `/chat`；`/work`、`/v2/work`、`/v3/work` -> `/chat/desk`；`/v4/notebook` -> `/agent` 返回 307）

---

## 3. 数据库迁移

### Supabase / Postgres 生产环境

按顺序执行迁移：

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0035_personal_knowledge.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0036_agent_roles_sandbox.sql
```

- `0035_personal_knowledge.sql`：创建 `fb_knowledge_items`、`fb_knowledge_index` 并为 `fb_bots` 增加晨报配置字段。
- `0036_agent_roles_sandbox.sql`：扩展 `fb_bots`（`role_preset`、`avatar_config_json`，应用层支持 `preset`/`shape`/`color`/`face`/`nose`/`style`/`variant` 扩展 JSON 并向后兼容旧记录）、`fb_monitors`（`auto_dispatch_agent`、`target_bot_id`）及 `fb_tasks`（`execution_mode`）。

### SQLite 单机模式

`api/financial_bot/schema.py` 与 `api/financial_bot/db.py` 已内置幂等建表与 `ALTER TABLE` 列补全逻辑，服务启动时自动完成升级。

---

## 4. 环境变量核对

| 变量名 | 用途说明 |
| :--- | :--- |
| `BACKEND_BASE_URL` | Next.js 服务端反代后端地址（如 `http://127.0.0.1:8000`） |
| `NEXT_PUBLIC_API_BASE_URL` | 同域代理部署时置空 `""`；分离部署时填后端公网 Origin |
| `FINANCIAL_BOT_DB_BACKEND` | `sqlite` 或 `postgres` / `supabase` |
| `DATABASE_URL` / `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Postgres / Supabase 连接与权限凭证 |
| `FINANCIAL_BOT_SANDBOX_DIR` | 可选，GrokBot 沙箱工作目录根路径（未配置时默认 `<db_dir>/sandboxes`）；需保证进程具备可写权限 |
| `OPENROUTER_API_KEY` / `OPENAI_API_KEY` | 模型推理 API 密钥 |
| `BOT_ADMIN_SECRET` / `PUBLIC_NOTEBOOK_ADMIN_KEY` | 管理员操作与公开笔记本鉴权密钥 |

---

## 5. 发布前验证（CI / 本地门禁）

```bash
cd redesign

npm ci
npm run verify
node --test tests/*.test.mjs
npm run build

.venv/bin/python -m pytest \
  tests/test_sandbox_and_delegation.py \
  tests/test_dual_product_backend.py \
  tests/test_v3_bot.py \
  tests/test_memory.py \
  tests/test_memory_deletion.py \
  tests/test_monitor_service.py \
  tests/test_task_routes.py \
  tests/test_notification_regressions.py \
  tests/test_financial_bot_limits.py -q
```

---

## 6. 服务器构建与启动

1. 清理废弃目录及旧构建缓存（第 2 节 `rm -rf`）。
2. 安装最新前后端依赖，并准备沙箱目录：
   ```bash
   npm ci
   .venv/bin/pip install -r api/requirements.txt
   mkdir -p /var/lib/findesk/sandboxes
   ```
3. 执行后端模块 Import 冒烟检查：
   ```bash
   .venv/bin/python -c "import api.main, api.chat_studio, api.v3_bot, api.financial_bot.routes, api.financial_bot.sandbox_executor; print('backend imports ok')"
   ```
4. 构建并重启服务：
   ```bash
   npm run build
   pm2 restart ecosystem.config.cjs --update-env
   ```
5. **Nginx 与部署脚本注意事项**：
   - 检查 `deploy/oracle/financial-bot-nginx.conf` 中的 `/api/` 反代关闭缓冲（`proxy_buffering off;`）以保障 SSE 流式输出与沙箱实时播报不超时中断；
   - 若使用 `scripts/deploy-sv.sh`，注意 `/bot` 与 `/work` 已变更为 **307 重定向**，需把健康检查 URL 更新为 `/chat`、`/chat/desk`、`/agent`、`/v4/notebook/public`（预期 `200`）。

---

## 7. 上线后验收清单

- [ ] `GET /chat` 与 `GET /chat/desk` 返回 `200`，右侧三栏（证据/Studio/定时任务）与跨端委派入口正常
- [ ] `GET /agent` 返回 `200`，直接渲染无边框裁切的官方 `<CharacterMark>`（含 `haloBackground` 光晕）、`Powered by Aora Bot` 署名及 `沙箱产物 | 长期记忆 | 知识库` 三栏；「配置」弹窗可正常展开 71 位官方角色库、画风/质感切换及 `<CharacterSelector>` 并保存 `preset`/`style`/`variant`
- [ ] `GET /v4/notebook/public` 返回 `200`，公开笔记本正常使用
- [ ] `GET /bot`、`/work`、`/v4/notebook` 返回 `307` 并分别跳至 `/chat`、`/chat/desk`、`/agent`
- [ ] `GET /api/bots`、`GET /api/knowledge`、`GET /api/monitors` 返回 `200`，新字段 `rolePreset`、`avatarConfig`、`autoDispatchAgent` 完整
- [ ] 端到端链路验证：`POST /api/chat/delegate` 委派 -> 实时 `progress` 播报 -> `waiting_user` 弹窗确认后提交 `POST /api/tasks/{id}/respond` -> `GET /api/tasks/{id}/sandbox/files` 正常预览下载生成文件（如 `.svg` / `.md`）
- [ ] `POST /api/monitors/{id}/run-now` 手动触发定时检测且开启自动派发时，可向目标 Personal-Agent 会话推入任务
