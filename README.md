# FinDesk — 面向严肃金融的 AI 投研工作台

> 可验证、可执行、有状态的跨市场（A 股 · 港股 · 美股）投研 AI 工作台 · [在线体验 ↗](https://8.210.189.72.nip.io/landing?lang=zh) · [产品完整复盘 ↗](https://fengbaoyao.github.io/xingyu-portfolio/cases/financial-bot.html)

> **当前状态（2026-12-25）**：线上版本为 **v4.7.1**（2026-12-25 部署，免登录可试用：[https://8.210.189.72.nip.io/landing?lang=zh](https://8.210.189.72.nip.io/landing?lang=zh)）。本仓库代码停留在 **2026-12-03** 的早期版本，仅作历史结构参考；最新产品设计与架构说明见作品集 [FinDesk 案例页](https://fengbaoyao.github.io/xingyu-portfolio/cases/financial-bot.html)。

---

<p align="center">
  <img src="docs/screenshots/hero-chat-live.webp" alt="FinDesk Chat-Bot 实时问答与右侧原文对照界面" width="96%" />
</p>

## 为什么做 FinDesk

通用 AI 工具在严肃金融研究中有三个结构性断层：**会心算编造财务数字**、**信息源混杂且难核对**、**聊完即走且无法与自选持仓联动**。

FinDesk 围绕「**可验证、可执行、有状态**」拆成双入口与三大核心板块：

| 板块 | 核心定位 | 关键能力 |
|---|---|---|
| **Chat-Bot（秒级工作台）** | 实时查数、多股对比、K 线看板 | 同屏对照原始公告/数据源，指标计算不靠大模型心算 |
| **深度研报 + Studio 工坊** | 几分钟出稿的深度研究与结构化交付 | 研究大纲 → 多轮检索 → 交叉验证 → 整合成稿，交付带来源标注的简报与同业对比表 |
| **Personal-Agent 沙箱** | 事件驱动与定量计算 | 配置价格/异动阈值与早晚报，隔离 Python 沙箱运行回撤/波动率脚本并导出 CSV/代码 |

<p align="center">
  <img src="docs/screenshots/module-desk.webp" alt="FinDesk 投研工作台与行情盯盘" width="48%" />
  <img src="docs/screenshots/module-agent.webp" alt="FinDesk Personal-Agent 隔离沙箱" width="48%" />
</p>

---

## 核心可信边界与工程权衡

1. **算术交代码沙箱**：所有财务指标计算与回测脚本在隔离 Python 沙箱执行，不由大模型“心算”。
2. **信息源强分三档**：`TIER 1` 官方公告与实时行情、`TIER 2` 主流财经媒体保留外链线索、`TIER 3` 非结构化网页与舆情；缺数时显式声明。
3. **快慢分离调度**：简单查数走快速问答，复杂研报进入深度研究后台编排，读研报时可一键携带摘要跳回研究区追问。
4. **自选与观察池联动**：以自选股与观察清单连接「买入前研究 → 持有期盯盘 → 离场复盘」。
5. **三层隔离评测（前身 FinSearch-X）**：在冻结的 **120** 题三层隔离评测集上（A/H/US 各 40 题，Dev 30 / Validation 30 / Blind 60），引入回答契约后，“未授权数字输出”指标在 Dev 集由 **8/30（26.67%）** 降至 **0/30**、Validation 集由 **14/30（46.67%）** 降至 **3/30（10%）**、Blind 集保持 **3/60（5%）**（说明表达层契约不能替代取数与计算可靠性）；该指标不等于财务数字错误率，详情见作品集复盘。

---

## 目录结构

```text
findesk/
├── app/               # Next.js (App Router) 前端页面（/landing, /chat, /desk, /agent, /studio, /watch）
├── components/        # Chat-Bot / Stock-Desk / Studio / Deep-Research / Personal-Agent 组件
├── lib/               # 状态机、工作流类型、引用核验与 API 客户端
├── api/               # FastAPI 后端服务、Deep Research 引擎、Python 沙箱执行器与多数据源路由
├── ashare/            # A 股 / 港股 / 美股行情与财务数据适配层
├── supabase/          # 数据库迁移脚本
└── tests/             # 后端与前端单元及集成测试
```

---

## 本地快速启动

需要 Python 3.12+ 与 Node.js 20+：

```bash
# 1. 配置环境变量
cp .env.example .env
# 按需填入 DEEPSEEK_API_KEY / LLM_API_KEY 等配置

# 2. 启动 Python 后端（默认 :8000）
python3 -m venv .venv
.venv/bin/pip install -r requirements_api.txt
.venv/bin/uvicorn api.main:app --host 127.0.0.1 --port 8000

# 3. 启动 Next.js 前端（默认 :3000）
npm install
npm run dev
```
