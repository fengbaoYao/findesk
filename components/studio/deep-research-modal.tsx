"use client";

import { useEffect, useState, type FormEvent } from "react";
import { IconCheck, IconChevronDown, IconExternalLink, IconSearch, IconSparkles, IconX } from "./icons";
import t from "./studio.module.css";

type NotebookLmStatus = {
  installed: boolean;
  authenticated: boolean;
  storage_path: string;
  setup_commands: string[];
  usage_steps: string[];
};

type DeepResearchSource = {
  title: string;
  url?: string;
  snippet?: string;
};

export function DeepResearchModal({
  botId,
  defaultSymbol,
  defaultQuery,
  onClose,
  onImported,
}: {
  botId?: string;
  defaultSymbol?: string;
  defaultQuery?: string;
  onClose: () => void;
  onImported: (item: { id: string; title: string }) => void;
}) {
  const [statusInfo, setStatusInfo] = useState<NotebookLmStatus | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [query, setQuery] = useState(defaultQuery || "");
  const [symbol, setSymbol] = useState(defaultSymbol || "");
  const [mode, setMode] = useState<"deep" | "fast">("deep");
  const [running, setRunning] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobMode, setJobMode] = useState<"live" | "demo" | null>(null);
  const [jobStatus, setJobStatus] = useState<"idle" | "running" | "completed" | "failed" | "auth_required">("idle");
  const [summary, setSummary] = useState("");
  const [sources, setSources] = useState<DeepResearchSource[]>([]);
  const [notice, setNotice] = useState("");
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    fetch("/api/notebooklm/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: NotebookLmStatus | null) => {
        if (d) {
          setStatusInfo(d);
          if (!d.authenticated) setShowGuide(true);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!jobId || jobStatus !== "running") return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/notebooklm/deep-research/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        const data = (await res.json()) as {
          status: "running" | "completed" | "failed";
          summary?: string;
          sources?: DeepResearchSource[];
          error?: string;
        };
        if (data.status === "completed") {
          setJobStatus("completed");
          setSummary(data.summary || "");
          setSources(data.sources || []);
          setRunning(false);
        } else if (data.status === "failed") {
          setJobStatus("failed");
          setNotice(data.error || "Deep Research 执行失败，可切换演示模式或检查登录状态。");
          setRunning(false);
        }
      } catch {
        /* keep polling */
      }
    }, 1800);
    return () => window.clearInterval(timer);
  }, [jobId, jobStatus]);

  async function launchResearch(forceDemo: boolean) {
    const q = query.trim();
    if (!q || running) return;
    setRunning(true);
    setNotice("");
    setSummary("");
    setSources([]);
    setJobId(null);
    try {
      const res = await fetch("/api/notebooklm/deep-research/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          mode,
          symbol: symbol.trim().toUpperCase() || null,
          bot_id: botId || null,
          demo: forceDemo,
        }),
      });
      const data = (await res.json()) as {
        status?: string;
        job_id?: string;
        mode?: "live" | "demo";
        message?: string;
      };
      if (data.status === "auth_required") {
        setJobStatus("auth_required");
        setNotice(data.message || "尚未完成 Google NotebookLM 登录。");
        setShowGuide(true);
        setRunning(false);
        return;
      }
      if (!data.job_id) {
        throw new Error(data.message || "未能创建 Deep Research 任务");
      }
      setJobId(data.job_id);
      setJobMode(data.mode ?? (forceDemo ? "demo" : "live"));
      setJobStatus("running");
      setNotice(data.message || "任务运行中…");
    } catch (err) {
      setJobStatus("failed");
      setNotice(err instanceof Error ? err.message : "启动失败");
      setRunning(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await launchResearch(false);
  }

  async function handleImport() {
    if (!jobId || jobStatus !== "completed" || importing) return;
    setImporting(true);
    try {
      const res = await fetch(`/api/notebooklm/deep-research/${encodeURIComponent(jobId)}/import`, {
        method: "POST",
      });
      const data = (await res.json()) as { item?: { id: string; title: string }; detail?: string };
      if (!res.ok || !data.item) {
        throw new Error(data.detail || "导入知识库失败");
      }
      onImported(data.item);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "导入失败");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className={t.modalOverlay} role="dialog" aria-modal="true" aria-label="Google Deep Research 跨源深度调研">
      <div className={t.modalCard}>
        <div className={t.modalHeader}>
          <div className={t.modalBrand}>
            <span className={t.modalEmblem}>
              <IconSearch size={16} />
            </span>
            <div>
              <h3>Google Deep Research（NotebookLM 引擎）</h3>
              <p>多轮自动搜索权威财报与全网机构资料，一键导入 FinDesk 个人知识库</p>
            </div>
          </div>
          <button type="button" className={t.ghostBtn} onClick={onClose} aria-label="关闭">
            <IconX size={16} />
          </button>
        </div>

        <div className={t.nlmStatusStrip}>
          <span className={t.unitPill}>
            SDK：{statusInfo?.installed ? "notebooklm-py 已安装" : "检测中…"}
          </span>
          <span className={t.unitPill} data-tone={statusInfo?.authenticated ? "ok" : "warn"}>
            Google 登录态：{statusInfo?.authenticated ? "已授权" : "未检测到 Cookie（可用演示模式体验）"}
          </span>
          <button type="button" className={t.ghostBtn} onClick={() => setShowGuide((v) => !v)}>
            <IconChevronDown size={13} /> {showGuide ? "收起使用说明" : "Deep Research 使用方法"}
          </button>
        </div>

        {showGuide && (
          <div className={t.nlmGuideCard}>
            <strong>如何接入并使用真实 Google Deep Research：</strong>
            <ol className={t.nlmGuideList}>
              {(statusInfo?.usage_steps ?? [
                "第 1 步：在终端执行 `.venv/bin/notebooklm login` 登录 Google 账号（仅保存本机 Cookie）。",
                "第 2 步：输入研究主题与标的，点击「启动 Deep Research」。",
                "第 3 步：完成后点击「一键导入个人知识库」，即可用于定向勾选问答与盯盘证伪对比。",
              ]).map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            <code className={t.nlmCmdBox}>
              {(statusInfo?.setup_commands ?? [".venv/bin/notebooklm login"]).join("  &&  ")}
            </code>
          </div>
        )}

        <form className={t.modalForm} onSubmit={handleSubmit}>
          <div className={t.field}>
            <label htmlFor="dr-query">研究主题 / 深度调研问题</label>
            <input
              id="dr-query"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="例如：英伟达 Blackwell 放量节奏、毛利率预期差与供应链瓶颈深度调研"
              required
            />
          </div>

          <div className={t.fieldRow}>
            <div className={t.field}>
              <label htmlFor="dr-symbol">关联标的（可选）</label>
              <input
                id="dr-symbol"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder="US.NVDA / 00700.HK"
              />
            </div>
            <div className={t.field}>
              <label htmlFor="dr-mode">检索深度</label>
              <select id="dr-mode" value={mode} onChange={(e) => setMode(e.target.value as "deep" | "fast")}>
                <option value="deep">Deep Research（全网深度多轮研判）</option>
                <option value="fast">Fast Research（快速聚合线索）</option>
              </select>
            </div>
          </div>

          {notice && <p className={t.notice} role="status">{notice}</p>}

          <div className={t.modalFooter}>
            <button type="button" className={t.outlineBtn} disabled={running || !query.trim()} onClick={() => void launchResearch(true)}>
              演示模式体验
            </button>
            <button type="submit" className={t.primaryBtn} disabled={running || !query.trim()}>
              <IconSparkles size={13} />
              {running ? "正在执行 Deep Research…" : "启动真实 Deep Research"}
            </button>
          </div>
        </form>

        {jobStatus === "completed" && (
          <div className={t.nlmResultBox}>
            <div className={t.handoffCardHead}>
              <strong>
                <IconCheck size={14} /> 调研完成（{jobMode === "demo" ? "演示样本" : "Google 真实返回"} · {sources.length} 条来源）
              </strong>
              <button type="button" className={t.primaryBtn} disabled={importing} onClick={handleImport}>
                {importing ? "导入中…" : "一键导入个人知识库 →"}
              </button>
            </div>
            {summary && <p className={t.handoffRationale} style={{ whiteSpace: "pre-wrap" }}>{summary}</p>}
            {sources.length > 0 && (
              <div className={t.nlmSourceList}>
                {sources.map((src, idx) => (
                  <div key={idx} className={t.nlmSourceRow}>
                    <div className={t.handoffCardHead}>
                      <strong>[{idx + 1}] {src.title}</strong>
                      {src.url && (
                        <a href={src.url} target="_blank" rel="noreferrer" className={t.ghostBtn} style={{ padding: "2px 6px" }}>
                          <IconExternalLink size={12} /> 原文
                        </a>
                      )}
                    </div>
                    {src.snippet && <small className={t.muted}>{src.snippet}</small>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
