"""Controlled per-task sandbox executor for GrokBot-style Personal-Agent runs.

Each sandbox task receives an isolated workspace directory under
`<db_dir>/sandboxes/<owner_id>/<task_id>/` (or `FINANCIAL_BOT_SANDBOX_DIR`).
All script execution strips secret environment variables and bounds runtime
and output size, while streaming conversational narration + Aora Bot state
markers (`searching`, `thinking`, `working`, `writing`, `waiting`, `happy`)
back to the conversation thread.
"""

from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)

_SECRET_ENV_RE = re.compile(r"(KEY|SECRET|TOKEN|PASSWORD|DATABASE|SUPABASE|SMTP|CREDENTIAL)", re.IGNORECASE)
_CODE_RE = re.compile(r"\b(?:00\d{3}\.HK|\d{6}\.(?:SS|SZ|SH)|(?:sh|sz|bj)\d{6}|US\.[A-Z]{1,5}|[A-Z]{2,5})\b")
_TEXT_EXTS = {".py", ".md", ".txt", ".csv", ".json", ".svg", ".log", ".html"}
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}


def _sanitize_segment(raw: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_.-]+", "_", str(raw or "anon")).strip("._")
    return (cleaned or "anon")[:80]


def task_workspace_dir(store: Any, owner_id: str, task_id: str, *, create: bool = True) -> Path:
    root = os.getenv("FINANCIAL_BOT_SANDBOX_DIR")
    if root:
        base = Path(root)
    else:
        db_path = getattr(getattr(store, "db", None), "path", None)
        base = (Path(db_path).resolve().parent if db_path else Path("data").resolve()) / "sandboxes"
    ws = (base / _sanitize_segment(owner_id) / _sanitize_segment(task_id)).resolve()
    if create:
        ws.mkdir(parents=True, exist_ok=True)
    return ws


def safe_resolve_workspace_path(workspace: Path, rel_path: str) -> Path:
    raw = str(rel_path or "").strip().lstrip("/")
    if not raw or raw in {".", ".."} or "\x00" in raw:
        raise ValueError("invalid_path")
    ws_root = workspace.resolve()
    target = (ws_root / raw).resolve()
    if not target.is_relative_to(ws_root):
        raise ValueError("path_escapes_workspace")
    return target


def list_workspace_files(store: Any, owner_id: str, task_id: str) -> list[dict[str, Any]]:
    ws = task_workspace_dir(store, owner_id, task_id, create=False)
    if not ws.exists() or not ws.is_dir():
        return []
    files: list[dict[str, Any]] = []
    for item in sorted(ws.rglob("*")):
        if not item.is_file():
            continue
        rel = item.relative_to(ws).as_posix()
        if rel == "sandbox_state.json":
            continue
        ext = item.suffix.lower()
        mime, _ = mimetypes.guess_type(item.name)
        mime = mime or ("image/svg+xml" if ext == ".svg" else "application/octet-stream")
        preview_text = None
        if ext in _TEXT_EXTS and item.stat().st_size <= 120_000:
            try:
                preview_text = item.read_text(encoding="utf-8", errors="replace")[:4000]
            except OSError:
                preview_text = None
        files.append(
            {
                "name": rel,
                "size": item.stat().st_size,
                "mime": mime,
                "is_image": ext in _IMAGE_EXTS,
                "preview_text": preview_text,
                "download_url": f"/api/tasks/{task_id}/sandbox/files/{quote(rel, safe='/')}",
            }
        )
    return files


def run_sandbox_python(
    workspace: Path,
    code: str,
    *,
    filename: str = "analysis.py",
    timeout_seconds: int = 25,
) -> dict[str, Any]:
    workspace.mkdir(parents=True, exist_ok=True)
    script_path = safe_resolve_workspace_path(workspace, filename)
    script_path.parent.mkdir(parents=True, exist_ok=True)
    script_path.write_text(code, encoding="utf-8")

    safe_env = {k: v for k, v in os.environ.items() if not _SECRET_ENV_RE.search(k)}
    safe_env["MPLBACKEND"] = "Agg"
    mpl_dir = Path(tempfile.gettempdir()) / "findesk_mpl"
    mpl_dir.mkdir(parents=True, exist_ok=True)
    safe_env["MPLCONFIGDIR"] = str(mpl_dir)
    safe_env["PYTHONIOENCODING"] = "utf-8"

    before = {p.relative_to(workspace).as_posix() for p in workspace.rglob("*") if p.is_file()}
    try:
        proc = subprocess.run(
            [sys.executable, str(script_path)],
            cwd=str(workspace),
            env=safe_env,
            capture_output=True,
            text=True,
            timeout=max(2, min(60, int(timeout_seconds))),
        )
        ok = proc.returncode == 0
        stdout = (proc.stdout or "")[:6000]
        stderr = (proc.stderr or "")[:4000]
        exit_code = proc.returncode
    except subprocess.TimeoutExpired as exc:
        ok = False
        stdout = ((exc.stdout or b"").decode("utf-8", errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or ""))[:3000]
        stderr = f"Execution timed out after {timeout_seconds}s"
        exit_code = -1

    after = {p.relative_to(workspace).as_posix() for p in workspace.rglob("*") if p.is_file()}
    created = sorted(f for f in (after - before) if f != "sandbox_state.json")
    return {
        "ok": ok,
        "exit_code": exit_code,
        "stdout": stdout,
        "stderr": stderr,
        "script": filename,
        "created_files": created,
    }


def _build_trend_chart_script(market_filename: str, symbol: str, out_png: str = "trend_chart.png") -> str:
    return f'''import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

plt.rcParams["font.sans-serif"] = ["Heiti SC", "Hiragino Sans", "PingFang SC", "Arial Unicode MS", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False

data = json.loads(Path({market_filename!r}).read_text(encoding="utf-8"))
rows = data.get("rows") or []
if len(rows) < 2:
    raise SystemExit("insufficient rows for chart")

closes = [float(r["close"]) for r in rows]
dates = [str(r.get("date") or "") for r in rows]
ret_pct = ((closes[-1] / closes[0]) - 1.0) * 100.0 if closes[0] else 0.0
peak = max(closes)
trough = min(closes)
peak_idx = closes.index(peak)
trough_idx = closes.index(trough)

cur_max = closes[0] or 1.0
drawdowns = []
for c in closes:
    cur_max = max(cur_max, c)
    drawdowns.append(((c / cur_max) - 1.0) * 100.0 if cur_max else 0.0)
max_dd = min(drawdowns) if drawdowns else 0.0
dd_idx = drawdowns.index(max_dd) if drawdowns else 0

date_start = data.get("date_start") or (dates[0] if dates else "")
date_end = data.get("date_end") or (dates[-1] if dates else "")

def moving_avg(vals, win):
    out = []
    for idx in range(len(vals)):
        if idx + 1 < win:
            out.append(float("nan"))
        else:
            out.append(sum(vals[idx + 1 - win : idx + 1]) / win)
    return out

def _ha_for_idx(idx, total):
    if total <= 1:
        return "center", 0
    ratio = idx / max(1, total - 1)
    if ratio >= 0.72:
        return "right", -6
    if ratio <= 0.22:
        return "left", 6
    return "center", 0

x = np.arange(len(closes))
ma5 = moving_avg(closes, 5)
ma20 = moving_avg(closes, 20)

fig, (ax1, ax2) = plt.subplots(
    2, 1, figsize=(9.6, 5.6), sharex=True, gridspec_kw={{"height_ratios": [2.6, 1.0], "hspace": 0.16}}
)
fig.patch.set_facecolor("#ffffff")
for ax in (ax1, ax2):
    ax.set_facecolor("#f8fafc")
    ax.grid(True, linestyle="--", linewidth=0.6, alpha=0.65, color="#cbd5e1")
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#cbd5e1")
    ax.spines["bottom"].set_color("#cbd5e1")

span1 = max(peak - trough, closes[-1] * 0.03, 0.5)
ax1.set_ylim(trough - span1 * 0.16, peak + span1 * 0.24)
ax1.plot(x, closes, color="#4f46e5", linewidth=2.1, label="收盘价", zorder=4)
ax1.fill_between(x, closes, trough - span1 * 0.14, color="#4f46e5", alpha=0.09, zorder=2)
if len(closes) >= 5:
    ax1.plot(x, ma5, color="#0ea5e9", linewidth=1.3, linestyle="--", label="MA5", zorder=3)
if len(closes) >= 20:
    ax1.plot(x, ma20, color="#f59e0b", linewidth=1.3, linestyle=":", label="MA20", zorder=3)

ax1.scatter([peak_idx, trough_idx, len(closes) - 1], [peak, trough, closes[-1]], color=["#10b981", "#f43f5e", "#4f46e5"], s=28, zorder=5)
p_ha, p_dx = _ha_for_idx(peak_idx, len(closes))
t_ha, t_dx = _ha_for_idx(trough_idx, len(closes))
ax1.annotate(f"高 {{peak:.2f}}", xy=(peak_idx, peak), xytext=(p_dx, 7), textcoords="offset points", ha=p_ha, fontsize=8.5, color="#047857", fontweight="bold")
ax1.annotate(f"低 {{trough:.2f}}", xy=(trough_idx, trough), xytext=(t_dx, -13), textcoords="offset points", ha=t_ha, fontsize=8.5, color="#be123c", fontweight="bold")
last_dy = 8 if (len(closes) - 1 != trough_idx) else 14
ax1.annotate(f"最新 {{closes[-1]:.2f}}", xy=(len(closes) - 1, closes[-1]), xytext=(-8, last_dy), textcoords="offset points", ha="right", fontsize=8.5, color="#312e81", fontweight="bold")
ax1.set_ylabel("价格", fontsize=9.5, color="#334155")
ax1.tick_params(axis="y", labelsize=8.5, colors="#475569")
ax1.legend(loc="upper left", frameon=True, facecolor="#ffffff", edgecolor="#e2e8f0", fontsize=8.5, ncol=3)
ax1.set_title(
    f"{symbol} · {{len(closes)}} 交易日价格与均线走势（收益 {{ret_pct:+.2f}}% · 最大回撤 {{max_dd:.2f}}%）",
    loc="left",
    fontsize=12,
    fontweight="bold",
    color="#0f172a",
    pad=22,
)
ax1.text(
    0.0,
    1.025,
    f"区间 {{date_start}} ~ {{date_end}} · 数据源: {{data.get('source', 'market')}}",
    transform=ax1.transAxes,
    fontsize=8.5,
    color="#64748b",
)

dd_span = max(abs(max_dd), 5.0)
ax2.set_ylim(max_dd - dd_span * 0.28, dd_span * 0.12)
ax2.plot(x, drawdowns, color="#e11d48", linewidth=1.5, label="动态回撤 (%)")
ax2.fill_between(x, drawdowns, 0, color="#f43f5e", alpha=0.20)
ax2.scatter([dd_idx], [max_dd], color="#be123c", s=24, zorder=5)
dd_ha, dd_dx = _ha_for_idx(dd_idx, len(closes))
ax2.annotate(f"最大回撤 {{max_dd:.2f}}%", xy=(dd_idx, max_dd), xytext=(dd_dx, -12), textcoords="offset points", ha=dd_ha, fontsize=8.2, color="#be123c", fontweight="bold")
ax2.set_ylabel("回撤 %", fontsize=9.5, color="#334155")
ax2.tick_params(axis="both", labelsize=8.5, colors="#475569")

tick_count = min(6, max(2, len(dates)))
tick_idx = sorted(set(int(round(v)) for v in np.linspace(0, max(0, len(dates) - 1), tick_count)))
ax2.set_xticks(tick_idx)
ax2.set_xticklabels([dates[i][-5:] if len(dates[i]) >= 10 else dates[i] for i in tick_idx], fontsize=8.5, color="#475569")

fig.savefig({out_png!r}, dpi=160, bbox_inches="tight", facecolor="#ffffff")
plt.close(fig)
print(f"Chart saved: {out_png}")
'''


def _should_auto_render_chart(query: str) -> bool:
    return bool(re.search(r"画|走势|股价|图表|k线|曲线|趋势|回测|chart|plot|trend|graph", str(query or ""), re.IGNORECASE))


def _ensure_trend_chart_png(workspace: Path, symbol: str) -> bool:
    """Guarantee a visual PNG trend + drawdown chart exists when market JSON data was fetched."""
    if not workspace.exists():
        return False
    if any(p.is_file() and p.suffix.lower() in _IMAGE_EXTS for p in workspace.rglob("*")):
        return False
    preferred = workspace / f"{_sanitize_segment(symbol)}_market.json"
    candidates = [preferred] if preferred.exists() else sorted(workspace.glob("*_market.json"))
    market_file = next((c for c in candidates if c.is_file()), None)
    if market_file is None:
        return False
    script = _build_trend_chart_script(market_file.name, symbol, out_png="trend_chart.png")
    res = run_sandbox_python(workspace, script, filename="_render_trend_chart.py", timeout_seconds=30)
    return bool(res.get("ok") and (workspace / "trend_chart.png").exists())


def _sanitize_report_leaks(text: str) -> str:
    if not text:
        return text
    cleaned = re.sub(r"[`*_]*coverage_warning[`*_]*\s*为空[，,、；;。]?", "", text, flags=re.IGNORECASE)
    cleaned = re.sub(r"[`*_]*coverage_warning[`*_]*", "样本覆盖提示", cleaned, flags=re.IGNORECASE)
    return re.sub(r"\n{3,}", "\n\n", cleaned).strip()


def _resolve_user_answer(raw_answer: str, options: list[str] | None) -> str:
    """Expand pure index replies like '4' or '1,3' into full option text for LLM continuity."""
    cleaned = str(raw_answer or "").strip()
    if not cleaned or not options:
        return cleaned
    if re.fullmatch(r"\d+(?:\s*[,，、\s]\s*\d+)*", cleaned):
        picks: list[str] = []
        seen: set[int] = set()
        for num_str in re.findall(r"\d+", cleaned):
            idx = int(num_str)
            if 1 <= idx <= len(options) and idx not in seen:
                seen.add(idx)
                picks.append(f"选项{idx}（{options[idx - 1]}）")
        if picks:
            return "；".join(picks)
    return cleaned


def _find_existing_report(workspace: Path) -> str | None:
    """Return existing substantive markdown report written in workspace so fallback never discards it."""
    if not workspace.exists():
        return None
    md_files = sorted(
        (p for p in workspace.glob("*.md") if p.is_file() and p.stat().st_size >= 120),
        key=lambda p: (
            0 if any(k in p.name for k in ("备忘录", "研究", "report", "note", "简报")) else 1,
            -p.stat().st_size,
        ),
    )
    for p in md_files:
        try:
            text = p.read_text(encoding="utf-8", errors="replace").strip()
            if len(text) >= 120:
                return text
        except OSError:
            continue
    return None


def _normalize_market_symbol(symbol: str) -> str:
    raw = str(symbol or "").strip()
    if not raw:
        return "00700.HK"
    upper = raw.upper()
    if re.fullmatch(r"\d{6}\.SS", upper):
        return f"{upper[:6]}.SH"
    if re.fullmatch(r"\d{6}", upper):
        return f"{upper}.SH" if upper.startswith(("6", "9")) else f"{upper}.SZ"
    if re.fullmatch(r"0\d{4}", upper):
        return f"{upper}.HK"
    return raw


def _extract_symbol(query: str) -> str | None:
    if re.search(r"腾讯|00700|0700", query, re.IGNORECASE):
        return "00700.HK"
    if re.search(r"茅台|600519", query):
        return "600519.SH"
    if re.search(r"英伟达|NVDA", query, re.IGNORECASE):
        return "US.NVDA"
    if re.search(r"苹果|AAPL", query, re.IGNORECASE):
        return "US.AAPL"
    m = _CODE_RE.search(query or "")
    return _normalize_market_symbol(m.group(0)) if m else None


def _infer_requested_days(query: str, user_answer: str | None = None) -> tuple[int, str]:
    """Infer target trading-day lookback and Chinese label from query and confirmation."""
    combined = f"{query or ''} {user_answer or ''}".strip()
    if re.search(r"近?\s*[1一]\s*年|一年|近一年|52\s*周|年度", combined):
        return 252, "近 1 年（约 252 个交易日）"
    if re.search(r"半年|6\s*个?月", combined):
        return 126, "近半年（约 126 个交易日）"
    if re.search(r"季度|3\s*个?月|90\s*[天日]", combined):
        return 65, "近 3 个月（约 65 个交易日）"
    m = re.search(r"(\d{1,3})\s*(?:个?交易日|日|天)", combined)
    if m:
        val = max(10, min(260, int(m.group(1))))
        return val, f"近 {val} 个交易日"
    return 30, "近 30 个交易日"


def _market_data_source_label(symbol: str, *, used_fetcher: bool) -> str:
    if not used_fetcher:
        return "sample_fallback"
    upper = symbol.upper()
    if upper.endswith(".HK"):
        return "hk_market_history (Yahoo/iFinD)"
    if upper.startswith("US."):
        return "us_market_history (Yahoo/Finnhub)"
    return "cn_a_share_history (iFinD/AkShare)"


def _fetch_market_data_sync(workspace: Path, symbol: str, days: int = 30) -> dict[str, Any]:
    symbol = _normalize_market_symbol(symbol)
    requested_days = max(10, min(300, int(days or 30)))
    rows: list[dict[str, Any]] = []
    source = "sample_fallback"
    try:
        from ashare.data import DataFetcher

        fetcher = DataFetcher(default_count=requested_days)
        frame = fetcher.fetch_stock_data(symbol, count=requested_days)
        if frame is not None and not frame.empty:
            col_aliases = {
                "日期": "date",
                "交易日期": "date",
                "day": "date",
                "开盘": "open",
                "开盘价": "open",
                "收盘": "close",
                "收盘价": "close",
                "最新价": "close",
                "最高": "high",
                "最高价": "high",
                "最低": "low",
                "最低价": "low",
                "成交量": "volume",
                "vol": "volume",
            }
            norm_cols = {c: col_aliases.get(str(c).strip().lower(), str(c).strip().lower()) for c in frame.columns}
            frame = frame.rename(columns=norm_cols)
            source = _market_data_source_label(symbol, used_fetcher=True)
            for idx, row in frame.tail(requested_days).iterrows():
                dt = str(row.get("date") or row.get("day") or idx)[:10]
                close_val = float(row.get("close") or 0)
                rows.append(
                    {
                        "date": dt,
                        "open": float(row.get("open") or close_val),
                        "close": close_val,
                        "high": float(row.get("high") or close_val),
                        "low": float(row.get("low") or close_val),
                        "volume": float(row.get("volume") or 0),
                    }
                )
    except Exception:
        rows = []

    if not rows:
        # Deterministic baseline series so offline/sandbox verification still executes Python analysis end-to-end
        base = 368.0 if symbol.endswith(".HK") else 142.0
        for i in range(12):
            close = round(base + i * 1.45 + ((i % 3) - 1) * 1.8, 2)
            rows.append(
                {
                    "date": f"2026-11-{i + 10:02d}",
                    "open": round(close - 0.9, 2),
                    "close": close,
                    "high": round(close + 1.6, 2),
                    "low": round(close - 1.5, 2),
                    "volume": 1200000 + i * 45000,
                }
            )

    actual_count = len(rows)
    date_start = rows[0]["date"]
    date_end = rows[-1]["date"]
    coverage_warning: str | None = None
    if source == "sample_fallback":
        coverage_warning = (
            f"离线演示序列兜底：实时行情接口暂不可用，仅生成 {actual_count} 条模拟日线（{date_start} 至 {date_end}），不可用于实盘结论。"
        )
    elif actual_count < int(requested_days * 0.75):
        coverage_warning = (
            f"样本覆盖不足：目标周期为近 {requested_days} 个交易日，实际仅获取到 {actual_count} 条交易日记录"
            f"（{date_start} 至 {date_end}），以下涨跌幅与回撤仅反映实际区间，不代表完整目标周期。"
        )

    safe_sym = _sanitize_segment(symbol)
    json_path = safe_resolve_workspace_path(workspace, f"{safe_sym}_market.json")
    json_path.write_text(
        json.dumps(
            {
                "symbol": symbol,
                "source": source,
                "requested_days": requested_days,
                "actual_count": actual_count,
                "date_start": date_start,
                "date_end": date_end,
                "coverage_warning": coverage_warning,
                "rows": rows,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )

    csv_lines = ["date,open,close,high,low,volume"]
    for r in rows:
        csv_lines.append(f"{r['date']},{r['open']},{r['close']},{r['high']},{r['low']},{r['volume']}")
    csv_path = safe_resolve_workspace_path(workspace, f"{safe_sym}_market.csv")
    csv_path.write_text("\n".join(csv_lines) + "\n", encoding="utf-8")
    return {
        "symbol": symbol,
        "source": source,
        "requested_days": requested_days,
        "count": actual_count,
        "date_start": date_start,
        "date_end": date_end,
        "coverage_warning": coverage_warning,
        "files": [json_path.name, csv_path.name],
        "csv_file": csv_path.name,
        "csv_columns": ["date", "open", "close", "high", "low", "volume"],
        "json_file": json_path.name,
        "json_schema": "dict with key 'rows': list of {date, open, close, high, low, volume}; prefer pd.read_csv(csv_file) or json.loads(...)['rows']",
        "latest": rows[-1],
    }


class SandboxTaskRunner:
    """Orchestrates controlled multi-step sandbox runs with narration & user confirmation."""

    def __init__(self, store: Any):
        self.store = store
        self._last_narration_by_task: dict[str, str] = {}

    def _narrate(
        self,
        owner_id: str,
        task_id: str,
        session_id: str | None,
        text: str,
        *,
        step_id: str,
        aora_state: str,
        activity: str,
        status: str = "running",
        persist_message: bool = True,
    ) -> None:
        normalized = re.sub(r"\s+", "", text)[:24]
        if persist_message and normalized and self._last_narration_by_task.get(task_id) == normalized:
            persist_message = False
        elif persist_message and normalized:
            self._last_narration_by_task[task_id] = normalized

        self.store.append_event(
            owner_id,
            task_id,
            kind="step",
            status=status,
            step_id=step_id,
            summary=text,
            source_refs=[{"type": "aora", "state": aora_state, "activity": activity}],
        )
        if persist_message and session_id:
            self.store.append_message(
                owner_id,
                session_id=session_id,
                role="assistant",
                kind="progress",
                content=text,
                task_id=task_id,
                metadata={"aora_state": aora_state, "activity": activity, "step_id": step_id},
            )

    def _load_state(self, workspace: Path) -> dict[str, Any]:
        state_file = workspace / "sandbox_state.json"
        if not state_file.exists():
            return {"step_index": 0, "history": [], "artifacts": []}
        try:
            return json.loads(state_file.read_text(encoding="utf-8"))
        except Exception:
            return {"step_index": 0, "history": [], "artifacts": []}

    def _save_state(self, workspace: Path, state: dict[str, Any]) -> None:
        workspace.mkdir(parents=True, exist_ok=True)
        (workspace / "sandbox_state.json").write_text(
            json.dumps(state, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    async def _llm_next_action(
        self,
        runtime_config: Any,
        *,
        bot: dict[str, Any],
        query: str,
        memory_lines: list[str],
        knowledge_hits: list[dict[str, Any]],
        history: list[dict[str, Any]],
        files: list[dict[str, Any]],
        remaining_steps: int = 4,
    ) -> dict[str, Any] | None:
        api_key = str(getattr(runtime_config, "llm_api_key", "") or "").strip()
        if not api_key or api_key.startswith("test"):
            return None
        base_url = str(getattr(runtime_config, "llm_base_url", "") or "https://api.deepseek.com").rstrip("/")
        model = str(getattr(runtime_config, "llm_model", "") or "deepseek-chat")
        from api.financial_bot.prompt import ROLE_PRESET_SYSTEM_RULES

        role_preset = str(bot.get("role_preset") or "executor").strip()
        preset_rule = ROLE_PRESET_SYSTEM_RULES.get(role_preset, "")
        work_desc = str(bot.get("description") or "").strip()
        extra_instr = str(bot.get("instructions") or "").strip()
        role_context = "\n".join(part for part in (preset_rule, f"【工作内容描述】{work_desc}" if work_desc else "", extra_instr) if part)
        final_step_rule = (
            "\n【强制收尾指令】这是本次任务的最后 1 步！禁止再调用 fetch_market_data、run_python、write_file 或 ask_user，必须立刻调用 `finish` 并在 `args.summary` 输出完整、严谨的 Markdown 研究报告！"
            if remaining_steps <= 1
            else ""
        )
        sys_prompt = (
            f"你是 Personal-Agent「{bot.get('name', '沙箱助手')}」。\n{role_context}\n"
            "你运行在受控隔离沙箱工作目录内，可通过 JSON 选择下一步动作，并在每步用简短中文向用户说明当前正在做什么。\n"
            "可用 action：\n"
            "1) fetch_market_data: {\"symbol\": \"00700.HK\", \"days\": 252}（days 最高 260，近 1 年传 252；返回后会同时生成 <sym>_market.csv（推荐用 pd.read_csv(csv_file) 读取，包含标准小写列 date,open,close,high,low,volume）与 <sym>_market.json（结构为 {\"rows\": [{date,open,close,high,low,volume}, ...]}，切勿直接对 JSON 调用 pd.read_json））\n"
            "2) run_python: {\"filename\": \"analyze.py\", \"code\": \"...\"}\n"
            "3) write_file: {\"filename\": \"notes.md\", \"content\": \"...\"}\n"
            "4) ask_user: {\"question\": \"需要用户确认的问题\", \"options\": [\"选项1\", \"选项2\"]}\n"
            "5) finish: {\"summary\": \"完整Markdown研究交付正文\"}\n"
            "追问与收尾规范：\n"
            "- **严禁无意义打断**：若用户指令或 Chat-Bot 委派任务目标已经明确，直接自主排定研究步骤并一次完成，**禁止**中途向用户反问“优先级如何排序”。仅在关键参数存在严重歧义且无法自行决策时才允许 `ask_user` 一次。\n"
            "- 若 `history` 中已拉取过同一标的的 `fetch_market_data` 或已有足够分析结果，不要重复拉取相同数据或重复播报相同进度，直接推进下一步或调用 `finish`。\n"
            "- 必须写明实际行情样本起止日期与交易日数；仅当行情工具明确返回样本覆盖不足提醒时，才在正文开头用自然中文说明，严禁在正文出现任何程序字段名或内部变量名（如 coverage_warning、sandbox、json 等）。\n"
            "- Markdown 章节序号必须严格连续（如 一、二、三…，严禁跳号）。\n"
            "- 重点输出清晰结论、核心量化指标表与后续跟踪观察点，无需在正文大段罗列中间代码或原始数据文件名。"
            f"{final_step_rule}\n"
            "请严格只输出 JSON：{\"narration\":\"告诉用户此刻你在做什么\",\"aora_state\":\"thinking|searching|working|writing|waiting|happy\",\"action\":\"...\",\"args\":{...}}"
        )
        user_ctx = json.dumps(
            {
                "query": query,
                "memories": memory_lines[:8],
                "knowledge_hits": [{"title": k.get("title"), "summary": k.get("summary")} for k in knowledge_hits[:3]],
                "workspace_files": [f["name"] for f in files],
                "history": history[-6:],
            },
            ensure_ascii=False,
        )
        try:
            from ashare.config import should_disable_thinking

            body: dict[str, Any] = {
                "model": model,
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": user_ctx},
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0.2,
            }
            if should_disable_thinking(model, base_url):
                body["thinking"] = {"type": "disabled"}
            async with httpx.AsyncClient(timeout=40.0) as client:
                resp = await client.post(
                    f"{base_url}/v1/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                    json=body,
                )
            resp.raise_for_status()
            data = resp.json()
            raw = data["choices"][0]["message"]["content"]
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) and parsed.get("action") else None
        except Exception as exc:
            logger.info("Sandbox LLM planner fallback for task: %s", exc)
            return None

    async def execute(self, owner_id: str, task: dict[str, Any], *, user_answer: str | None = None) -> dict[str, Any]:
        task_id = str(task["id"])
        session_id = task.get("session_id")
        query = str(task.get("query") or "")
        bot = self.store.bot_for_session(owner_id, session_id) if session_id else self.store.ensure_default_bot(owner_id)
        if not bot:
            bot = self.store.ensure_default_bot(owner_id)
        workspace = task_workspace_dir(self.store, owner_id, task_id, create=True)
        state = self._load_state(workspace)
        resolved_answer = user_answer
        if user_answer:
            pending_conf = state.pop("pending_confirmation", None)
            pending_opts = pending_conf.get("options") if isinstance(pending_conf, dict) else None
            resolved_answer = _resolve_user_answer(user_answer, pending_opts)
            state.setdefault("history", []).append(
                {
                    "role": "user",
                    "question": pending_conf.get("question") if isinstance(pending_conf, dict) else None,
                    "raw_answer": user_answer,
                    "answer": resolved_answer,
                }
            )
            state["answered"] = True
            self._save_state(workspace, state)

        explicit_symbol = _extract_symbol(query)
        symbol = explicit_symbol or "00700.HK"
        config = bot.get("prompt_config") or {}
        memories: list[str] = []
        if config.get("memory_enabled", True):
            memories = self.store.build_memory_context(owner_id, bot_id=bot["id"], include_legacy=bool(bot.get("is_default")))
        knowledge_hits: list[dict[str, Any]] = []
        selected_ids: list[str] = []
        raw_ui_ctx = task.get("ui_context")
        if isinstance(raw_ui_ctx, dict) and isinstance(raw_ui_ctx.get("selected_knowledge_ids"), list):
            selected_ids = [str(x).strip() for x in raw_ui_ctx["selected_knowledge_ids"] if str(x).strip()][:20]
        if selected_ids:
            for kid in selected_ids:
                try:
                    knowledge_hits.append(self.store.get_knowledge_item(owner_id, kid))
                except Exception:
                    continue
        else:
            knowledge_hits = self.store.search_knowledge(
                owner_id,
                query,
                bot_id=bot["id"],
                symbol=explicit_symbol,
                limit=3,
            )

        import api.main as main
        runtime_config = main.settings_store.build_runtime_config(main.stock_service.config)

        requested_days, period_label = _infer_requested_days(query, resolved_answer)
        history: list[dict[str, Any]] = list(state.get("history") or [])
        research_steps: list[dict[str, Any]] = list(state.get("research_steps") or [])
        data_gaps: list[str] = list(state.get("data_gaps") or [])

        if not user_answer and state.get("step_index", 0) == 0:
            role_preset = str(bot.get("role_preset") or "executor")
            role_intro_map = {
                "quant": "已启动量化分析沙箱，正在调取量价序列并准备 Python 回测与可视化脚本",
                "sentinel": "异动哨兵已接警进入沙箱，正在核查最新涨跌诱因、公告与突发舆情",
                "researcher": "首席研究员已进入深度拆解模式，正在比对财报、公告与知识库实证",
                "editor": "晨晚报主编已就位，正在聚合记忆偏好与重点笔记梳理结构化简报",
                "executor": "沙箱执行官已拆解任务目标，正在统筹研究工具与沙箱工作区",
            }
            intro = role_intro_map.get(role_preset, "已进入独立沙箱环境")
            self._narrate(
                owner_id,
                task_id,
                session_id,
                f"{intro}（「{query[:55]}」· "
                + (f"定向勾选 {len(knowledge_hits)} 份来源" if selected_ids else f"命中 {len(memories)} 条记忆 / {len(knowledge_hits)} 条笔记")
                + "）。",
                step_id="sandbox-init",
                aora_state="working" if role_preset == "quant" else "searching" if role_preset == "sentinel" else "thinking",
                activity="code" if role_preset == "quant" else "search" if role_preset == "sentinel" else "planning",
            )

        # Deterministic interactive check when user asks for confirmation or ambiguous backtest scope
        needs_confirm = (
            not state.get("answered")
            and not user_answer
            and (
                "确认" in query
                or ("回测" in query and not re.search(r"\d+\s*[天周月年日]|\d{4}", query))
            )
        )
        if needs_confirm:
            question = f"在沙箱中继续分析 {symbol} 前，请确认你的优先研究视角或分析范围："
            options = ["近 30 日量价波动与 SVG 趋势图", "近 1 年趋势与回撤测算", "重点生成结构化财务风险脚本"]
            self._narrate(
                owner_id,
                task_id,
                session_id,
                f"分析途中需要与你确认执行口径：{question}",
                step_id="sandbox-clarify",
                aora_state="waiting",
                activity="waiting_user",
                status="waiting_user",
                persist_message=False,
            )
            state["step_index"] = 1
            state["research_steps"] = research_steps
            state["pending_confirmation"] = {"question": question, "options": options}
            state.setdefault("history", []).append({"role": "assistant", "kind": "ask_user", "question": question, "options": options})
            self._save_state(workspace, state)
            if session_id:
                self.store.append_message(
                    owner_id,
                    session_id=session_id,
                    role="assistant",
                    kind="confirmation",
                    content=question,
                    task_id=task_id,
                    metadata={"options": options, "allow_free_text": True, "aora_state": "waiting"},
                )
            return {
                "status": "waiting_user",
                "waiting_reason": "question",
                "attention": {"question": question, "options": options, "allow_free_text": True},
            }

        # LLM multi-step loop when configured; give resumed runs an independent step budget
        final_summary: str | None = None
        if getattr(runtime_config, "llm_api_key", "") and not str(runtime_config.llm_api_key).startswith("test"):
            start_step = int(state.get("step_index") or 0) + 1
            end_step = max(7, start_step + 5) if user_answer else 7
            for step_no in range(start_step, end_step):
                if self.store.task_is_cancelled(owner_id, task_id):
                    raise asyncio.CancelledError()
                files = list_workspace_files(self.store, owner_id, task_id)
                decision = await self._llm_next_action(
                    runtime_config,
                    bot=bot,
                    query=query,
                    memory_lines=memories,
                    knowledge_hits=knowledge_hits,
                    history=history,
                    files=files,
                    remaining_steps=end_step - step_no,
                )
                if not decision:
                    break
                action = str(decision.get("action") or "")
                narration = str(decision.get("narration") or f"正在执行步骤 {step_no}：{action}")
                aora_state = str(decision.get("aora_state") or "working")
                args = decision.get("args") if isinstance(decision.get("args"), dict) else {}

                if action == "finish":
                    final_summary = str(args.get("summary") or narration)
                    self._narrate(
                        owner_id,
                        task_id,
                        session_id,
                        "沙箱任务分析已完成，正在整理最终交付报告与产物清单。",
                        step_id=f"sandbox-step-{step_no}",
                        aora_state="writing",
                        activity="writing",
                        status="completed",
                        persist_message=False,
                    )
                    break

                if action == "ask_user":
                    if state.get("answered") or user_answer:
                        # Do not ask again after user already confirmed; push forward to finish
                        history.append({"step": step_no, "action": "ask_user_skipped", "note": "User already responded; proceed to finish."})
                        continue
                    question = str(args.get("question") or narration)
                    options = [str(x) for x in (args.get("options") or [])][:5]
                    state["step_index"] = step_no
                    state["history"] = history
                    state["research_steps"] = research_steps
                    state["pending_confirmation"] = {"question": question, "options": options}
                    history.append({"role": "assistant", "kind": "ask_user", "question": question, "options": options})
                    self._save_state(workspace, state)
                    if session_id:
                        self.store.append_message(
                            owner_id,
                            session_id=session_id,
                            role="assistant",
                            kind="confirmation",
                            content=question,
                            task_id=task_id,
                            metadata={"options": options, "allow_free_text": True, "aora_state": "waiting"},
                        )
                    return {
                        "status": "waiting_user",
                        "waiting_reason": "question",
                        "attention": {"question": question, "options": options, "allow_free_text": True},
                    }

                self._narrate(
                    owner_id,
                    task_id,
                    session_id,
                    narration,
                    step_id=f"sandbox-step-{step_no}",
                    aora_state=aora_state,
                    activity=action,
                )
                if action == "fetch_market_data":
                    res = await asyncio.to_thread(
                        _fetch_market_data_sync,
                        workspace,
                        str(args.get("symbol") or symbol),
                        int(args.get("days") or requested_days),
                    )
                    if res.get("coverage_warning") and res["coverage_warning"] not in data_gaps:
                        data_gaps.append(str(res["coverage_warning"]))
                        state["data_gaps"] = data_gaps
                elif action == "run_python":
                    res = await asyncio.to_thread(
                        run_sandbox_python,
                        workspace,
                        str(args.get("code") or "print('ready')"),
                        filename=str(args.get("filename") or f"step_{step_no}.py"),
                    )
                    if not res.get("ok") and re.search(r"KeyError|close|columns|read_json", str(res.get("stderr") or ""), re.IGNORECASE):
                        res["recovery_hint"] = (
                            "Data format tip: use pd.read_csv('<safe_sym>_market.csv') which has columns "
                            "['date','open','close','high','low','volume'], OR read json.loads(...)['rows']."
                        )
                elif action == "write_file":
                    target = safe_resolve_workspace_path(workspace, str(args.get("filename") or "notes.md"))
                    target.write_text(str(args.get("content") or ""), encoding="utf-8")
                    res = {"written": target.name, "size": target.stat().st_size}
                else:
                    res = {"note": f"unknown action {action}"}

                history.append({"step": step_no, "action": action, "result": res})
                research_steps.append({"tool": f"sandbox:{action}", "status": "completed", "evidence_count": 1})
                state["step_index"] = step_no
                state["history"] = history
                state["research_steps"] = research_steps
                self._save_state(workspace, state)

        if not final_summary:
            # 1) Never discard an already-authored substantive markdown memo/report in the workspace
            existing_report = await asyncio.to_thread(_find_existing_report, workspace)
            if existing_report:
                rendered_chart = await asyncio.to_thread(_ensure_trend_chart_png, workspace, symbol)
                if rendered_chart:
                    research_steps.append({"tool": "sandbox:chart", "status": "completed", "evidence_count": 1})
                final_summary = _sanitize_report_leaks(existing_report)
                if data_gaps and "数据周期提醒" not in final_summary:
                    final_summary = "> ⚠️ **数据周期提醒**：" + "；".join(data_gaps) + "\n\n" + final_summary
                if resolved_answer:
                    final_summary = f"> 已采纳你的确认口径：**{resolved_answer}**\n\n" + final_summary
            else:
                # 2) Reuse existing *_market.json if already fetched so 252-day data is never overwritten by 30-day fallback
                preferred_market = workspace / f"{_sanitize_segment(symbol)}_market.json"
                existing_market = preferred_market if preferred_market.exists() else next(iter(sorted(workspace.glob("*_market.json"))), None)
                if existing_market is None:
                    self._narrate(
                        owner_id,
                        task_id,
                        session_id,
                        f"正在拉取 {symbol} {period_label}历史行情数据集并写入沙箱工作区…",
                        step_id="sandbox-fetch",
                        aora_state="searching",
                        activity="search",
                    )
                    mkt = await asyncio.to_thread(_fetch_market_data_sync, workspace, symbol, requested_days)
                    if mkt.get("coverage_warning") and mkt["coverage_warning"] not in data_gaps:
                        data_gaps.append(str(mkt["coverage_warning"]))
                    research_steps.append({"tool": "sandbox:fetch_market_data", "status": "completed", "evidence_count": 1})
                    market_filename = f"{_sanitize_segment(symbol)}_market.json"
                else:
                    market_filename = existing_market.name

                self._narrate(
                    owner_id,
                    task_id,
                    session_id,
                    "已在沙箱中编写 Python 分析脚本计算波动率与区间收益，并生成可视化走势图…",
                    step_id="sandbox-python",
                    aora_state="working",
                    activity="code",
                )
                chart_script = _build_trend_chart_script(market_filename, symbol, out_png="trend_chart.png")
                summary_code = chart_script + f'''
rows = data["rows"]
closes = [float(r["close"]) for r in rows]
dates = [str(r.get("date") or "") for r in rows]
ret_pct = ((closes[-1] / closes[0]) - 1.0) * 100.0 if len(closes) >= 2 and closes[0] else 0.0
peak = max(closes)
trough = min(closes)
cur_max = closes[0] if closes else 1.0
drawdowns = []
for c in closes:
    cur_max = max(cur_max, c)
    drawdowns.append(((c / cur_max) - 1.0) * 100.0 if cur_max else 0.0)
max_dd = min(drawdowns) if drawdowns else 0.0
date_start = data.get("date_start") or (dates[0] if dates else "")
date_end = data.get("date_end") or (dates[-1] if dates else "")
coverage_warning = data.get("coverage_warning") or ""
warn_block = f"> ⚠️ **数据周期提醒**：{{coverage_warning}}\\n\\n" if coverage_warning else ""
answer_line = f"- 确认聚焦方向：{resolved_answer!r}\\n" if {repr(bool(resolved_answer))} else ""
report = f"""# {symbol} 沙箱量化研究简报

{{warn_block}}- 实际样本区间：**{{date_start}} 至 {{date_end}}**（共 **{{len(rows)}}** 条交易日记录）
- 最新收盘：**{{closes[-1]:.2f}}**，区间涨跌幅：**{{ret_pct:+.2f}}%**
- 区间极值：最高 **{{peak:.2f}}** / 最低 **{{trough:.2f}}**，最大回撤：**{{max_dd:.2f}}%**
{{answer_line}}"""
Path("report.md").write_text(report, encoding="utf-8")
'''
                py_res = await asyncio.to_thread(run_sandbox_python, workspace, summary_code, filename="analyze.py", timeout_seconds=35)
                research_steps.append({"tool": "sandbox:run_python", "status": "completed" if py_res["ok"] else "failed", "evidence_count": 1})

                report_file = workspace / "report.md"
                report_text = report_file.read_text(encoding="utf-8") if report_file.exists() else ""
                final_summary = _sanitize_report_leaks(report_text.strip() or f"已完成对「{query}」的沙箱执行分析。")
                if resolved_answer and "确认聚焦方向" not in final_summary:
                    final_summary = f"> 已采纳你的确认口径：**{resolved_answer}**\n\n" + final_summary
        else:
            if _should_auto_render_chart(query) and not any(
                p.is_file() and p.suffix.lower() in _IMAGE_EXTS for p in workspace.rglob("*")
            ):
                preferred_market = workspace / f"{_sanitize_segment(symbol)}_market.json"
                if not preferred_market.exists() and not any(workspace.glob("*_market.json")):
                    await asyncio.to_thread(_fetch_market_data_sync, workspace, symbol, requested_days)
            rendered_chart = await asyncio.to_thread(_ensure_trend_chart_png, workspace, symbol)
            if rendered_chart:
                research_steps.append({"tool": "sandbox:chart", "status": "completed", "evidence_count": 1})
            final_summary = _sanitize_report_leaks(final_summary)
            if data_gaps and "数据周期提醒" not in final_summary:
                final_summary = "> ⚠️ **数据周期提醒**：" + "；".join(data_gaps) + "\n\n" + final_summary

        thesis_feedback: dict[str, Any] | None = None
        if knowledge_hits and ("定时盯盘规则" in query or "监控触发" in query):
            try:
                from api.financial_bot.thesis_feedback import evaluate_thesis_impact

                thesis_feedback = await evaluate_thesis_impact(
                    self.store,
                    owner_id,
                    symbol=symbol,
                    event_title=f"沙箱核查 · {symbol}",
                    event_body=(final_summary or "")[:1500],
                    bot_id=str(bot.get("id") or ""),
                    runtime_config=runtime_config,
                )
            except Exception as exc:
                logger.info("Sandbox thesis feedback skipped: %s", exc)

        files = list_workspace_files(self.store, owner_id, task_id)
        self._narrate(
            owner_id,
            task_id,
            session_id,
            f"沙箱研究全部完成，共产出 {len(files)} 份文件，正在汇总结果。",
            step_id="sandbox-done",
            aora_state="happy",
            activity="completed",
            status="completed",
            persist_message=False,
        )

        result_doc = {
            "intent": "sandbox_execution",
            "summary": final_summary,
            "actions": ["查看沙箱产物", "沉淀到知识库"],
            "citations": [],
            "ui_components": [],
            "research_steps": research_steps,
            "evidence": [],
            "data_gaps": data_gaps,
            "meta": {
                "execution_mode": "sandbox",
                "memory_hits_count": len(memories),
                "knowledge_hits": [{"id": k["id"], "title": k["title"], "symbol": k.get("symbol")} for k in knowledge_hits],
                "scoped_knowledge_ids": [k["id"] for k in knowledge_hits] if selected_ids else [],
                "sandbox_files": files,
                "aora_state": "happy",
                **({"thesis_feedback": thesis_feedback} if thesis_feedback else {}),
            },
            "identity": {"stock_code": symbol},
        }
        return {"status": "completed", "result": result_doc}
