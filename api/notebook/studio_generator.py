"""Structured Studio artifact prompts, normalization, and validation for Public Notebook."""
from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable

from fastapi import HTTPException

from api.notebook.provider import ProviderError, retry_call
from api.notebook.service import clean

STUDIO_LABELS = {
    "brief": "研究简报",
    "outline": "证据核验",
    "report": "深度报告",
    "map": "思维导图",
    "infographic": "数据对比图",
    "slides": "演示文稿",
    "cards": "复习卡片",
    "quiz": "口径测验",
    "table": "对比表格",
}

STUDIO_PROMPTS = {
    "brief": """你是投研决策简报助手。根据研究问题、回答正文与引文清单，提炼一份「1 分钟决策速览简报」，用中文输出 JSON：
{
  "verdict": "1-2 句直击核心判断（保留回答中的 [n] 引用编号）",
  "catalysts": ["利好/正向驱动因素（保留 [n]）"],
  "risks": ["风险/压制/分歧因素（保留 [n]）"],
  "key_metrics": [{"label": "指标名（≤14字）", "value": "数值含单位", "citation": 1}],
  "gaps": ["待核查或缺失信息（如有）"]
}
要求：简明扼要、拒绝照抄原段；catalysts 2-4 条，risks 1-4 条，key_metrics 2-6 条（只写回答或引文中真实存在的数字，citation 为对应整数编号或 null）。只输出 JSON。""",

    "outline": """你是金融研究事实核验助手。根据研究问题、回答正文与引文清单，拆解回答中的关键事实与核心论断，逐条核对出处覆盖度，用中文输出 JSON：
{
  "claims": [
    {
      "claim": "一条具体的事实或研究判断（25-100字）",
      "status": "multi | single | gap",
      "citations": [1, 2],
      "note": "口径说明或核验提示（可选，≤60字）"
    }
  ]
}
规则：有 >=2 个不同引用编号直接佐证标 "multi"；仅有 1 个引用编号佐证标 "single"；无直接引用或存在信息缺口标 "gap"。输出 3-6 条 claims，不得编造不存在的引用编号。只输出 JSON。""",

    "report": """你是研究助理。根据研究问题与回答（含引用片段编号），撰写一份结构化深度报告，用中文输出 JSON：
{"summary": "200 字以内的摘要",
 "sections": [{"heading": "小节标题", "body": "正文段落"}],
 "findings": ["要点1", "要点2"],
 "conclusion": "结论段"}
sections 3-5 个小节，findings 3-6 条要点。保留回答中的 [n] 引用编号，不得编造新编号。只输出 JSON。""",

    "map": """你是投研知识图谱助手。把本轮研究问题与回答提炼为结构清晰的层级思维导图，用中文输出 JSON：
{
  "root": "中心研究议题（≤24字）",
  "branches": [
    {
      "name": "一级分支主题（≤18字）",
      "tag": "分支核心关键词或定性标签（可选，≤14字）",
      "citation": 1,
      "children": [
        {"label": "二级要点（≤28字）", "detail": "关键数据或简要依据（可选，≤45字）", "citation": 1}
      ]
    }
  ]
}
要求：3-5 个一级分支，每个分支 2-4 个子节点，节点文字必须高度凝练，citation 为最相关的引文编号整数或 null。只输出 JSON。""",

    "infographic": """你是金融数据可视化助手。从回答与引文中提取真实、可比的量化数据，按「相同单位与量纲」严格分组输出 JSON：
{
  "headline": "图表总标题（≤28字）",
  "kpis": [
    {"label": "核心指标（≤16字）", "value": "主数值含单位", "delta": "同比/变化（可选，≤16字）", "tone": "up | down | neutral", "citation": 1}
  ],
  "groups": [
    {
      "title": "分组标题（如：分业务同比增速）",
      "unit": "统一单位（如：% 或 亿元）",
      "items": [
        {"label": "项目名（≤18字）", "value": 20.5, "display": "+20.5%", "citation": 1}
      ]
    }
  ],
  "caveat": "口径说明或备注（如全年与单季不可混比；若本轮无量化数据则说明原因）"
}
硬性规则：
1. 严禁把不同单位的数字（如 % 和 亿元）放进同一个 group！每个 group 内的 items 必须单位一致、数值可比（value 为纯数字）。
2. 所有数字必须严格来自给定回答或引文，禁止编造。若没有可对比的同类数字，groups 可为空数组 []，保留 kpis 与 caveat。
3. kpis 最多 6 条，groups 最多 3 组、每组最多 6 项。只输出 JSON。""",

    "slides": """你是投研汇报幻灯片策划助手。把本轮研究结论提炼为可直接汇报的 4-6 页演示文稿大纲，用中文输出 JSON：
{
  "deck_title": "演示文稿总标题（≤32字）",
  "slides": [
    {
      "title": "单页主题（≤18字）",
      "takeaway": "本页一句话核心观点 / Action Title（≤50字，可含 [n]）",
      "bullets": ["凝练要点 1（≤55字，可含 [n]）", "凝练要点 2", "凝练要点 3"],
      "speaker_note": "演讲备注或补充口径提醒（≤120字）",
      "citations": [1, 2]
    }
  ]
}
要求：逻辑递进（结论先行 → 核心数据/驱动 → 风险与分歧 → 跟踪建议），绝不直接整段复制聊天原文。只输出 JSON。""",

    "cards": """你是金融研报复习卡片助手。根据研究回答与引文，提炼 4-6 张用于检验核心结论与数字口径的双面闪卡，用中文输出 JSON：
{
  "cards": [
    {
      "front": "正面问题或关键口径追问（≤60字）",
      "back": "背面精准结论与答案（≤140字）",
      "evidence": "支撑数据或出处摘要（≤140字）",
      "citation": 1
    }
  ]
}
要求：聚焦最有价值的事实、逻辑因果或易混口径，citation 为对应的整数编号或 null。只输出 JSON。""",

    "quiz": """你是金融研究口径自测助手。基于回答与引文中的真实数字、趋势或口径细节，出 3-5 道 4 选 1 单选题，用中文输出 JSON：
{
  "questions": [
    {
      "question": "题干（≤90字）",
      "options": ["选项A", "选项B", "选项C", "选项D"],
      "answer_index": 0,
      "explanation": "解析：说明正确依据与常见误区（≤140字）",
      "citation": 1
    }
  ]
}
要求：每题 4 个互斥选项（干扰项贴近真实易混口径如单季 vs 全年、增速幅度等），answer_index 为 0-3 整数，所有正确事实必须严格源自给定文本，citation 为对应整数编号或 null。只输出 JSON。""",

    "table": """你是金融财务与同业对比制表助手。根据研究回答与引文中的真实量化/定性信息，抽取一张结构清晰的对比表格（适合多标的估值、分期业绩或核心维度对比），用中文输出 JSON：
{
  "title": "表格标题（≤32字）",
  "columns": [
    {"key": "item", "label": "对比项目/标的", "align": "left"},
    {"key": "metric_a", "label": "指标A（含单位）", "align": "right"}
  ],
  "rows": [
    {"item": "示例公司A", "metric_a": "13.2x"}
  ],
  "footnote": "口径与数据时间说明（≤140字）"
}
规则：columns 2-6 列（每列 key 为英文字母/下划线标识符，align 为 left 或 right）；rows 2-8 行，每行键与 columns.key 严格对齐，严禁编造数字，缺失值填 "—"。只输出 JSON。""",
}


_INLINE_CITE_CLUSTER_RE = re.compile(
    r"(?:\[\s*\d+(?:\s*[,，、]\s*\d+)*\s*\](?!\s*\())(?:\s*\[\s*\d+(?:\s*[,，、]\s*\d+)*\s*\](?!\s*\())*"
)


def _normalize_inline_citations(text: str, valid_numbers: set[int] | None = None) -> str:
    """Deduplicate, filter, and ascending-sort adjacent/grouped `[n]` citations in text."""
    if not text:
        return ""
    removed_any = False

    def _replace(match: re.Match[str]) -> str:
        nonlocal removed_any
        nums = sorted({
            int(tok)
            for tok in re.findall(r"\d+", match.group(0))
            if int(tok) > 0 and (valid_numbers is None or int(tok) in valid_numbers)
        })
        if not nums:
            removed_any = True
            return ""
        return "".join(f"[{n}]" for n in nums)

    normalized = _INLINE_CITE_CLUSTER_RE.sub(_replace, text)
    if removed_any:
        normalized = "\n".join(re.sub(r"[ \t]{2,}", " ", line).strip() for line in normalized.splitlines())
    return normalized


def _opt_citation(raw: object, valid_numbers: set[int]) -> int | None:
    if isinstance(raw, int) and not isinstance(raw, bool) and raw in valid_numbers:
        return raw
    return None


def _citation_list(raw: object, valid_numbers: set[int], limit: int = 6) -> list[int]:
    if not isinstance(raw, list):
        return []
    unique: set[int] = set()
    for item in raw:
        if isinstance(item, int) and not isinstance(item, bool) and item in valid_numbers:
            unique.add(item)
    return sorted(unique)[:limit]


def _string_list(
    raw: object,
    max_items: int,
    max_len: int,
    valid_numbers: set[int] | None = None,
) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for item in raw:
        if isinstance(item, str):
            text = clean(item, max_len)
            if text and valid_numbers is not None:
                text = _normalize_inline_citations(text, valid_numbers)
            if text:
                out.append(text)
                if len(out) >= max_items:
                    break
    return out


def build_turn_prompt_input(turn: dict) -> tuple[dict, set[int]]:
    """Build compact JSON input and valid citation numbers for Studio generation."""
    raw_citations = turn.get("citations") or []
    citations = []
    valid_numbers: set[int] = set()
    for item in raw_citations:
        if not isinstance(item, dict):
            continue
        num = item.get("n")
        if not isinstance(num, int) or isinstance(num, bool) or num <= 0:
            continue
        valid_numbers.add(num)
        citations.append({
            "n": num,
            "title": clean(item.get("title"), 120),
            "locator": clean(item.get("locator"), 80),
            "quote": clean(item.get("quote"), 280),
        })
        if len(citations) >= 16:
            break
    payload = {
        "question": clean(turn.get("query"), 400),
        "answer": clean(turn.get("content"), 12000),
        "citations": citations,
    }
    return payload, valid_numbers


def is_valid_artifact_payload(fmt: str, content: object) -> bool:
    """Return True if persisted content matches the structured v2 schema (not a legacy stub)."""
    if not isinstance(content, dict):
        return False
    match fmt:
        case "brief":
            return bool(clean(content.get("verdict"), 10)) and (
                bool(content.get("catalysts")) or bool(content.get("risks")) or bool(content.get("key_metrics"))
            )
        case "outline":
            claims = content.get("claims")
            return isinstance(claims, list) and len(claims) > 0
        case "report":
            return bool(clean(content.get("summary"), 10)) and isinstance(content.get("sections"), list) and len(content["sections"]) > 0
        case "map":
            return bool(clean(content.get("root"), 10)) and isinstance(content.get("branches"), list) and len(content["branches"]) > 0
        case "infographic":
            has_data = bool(content.get("kpis")) or bool(content.get("groups")) or bool(clean(content.get("caveat"), 10))
            return bool(clean(content.get("headline"), 10)) and has_data
        case "slides":
            slides = content.get("slides")
            return isinstance(slides, list) and len(slides) > 0
        case "cards":
            cards = content.get("cards")
            return isinstance(cards, list) and len(cards) > 0
        case "quiz":
            questions = content.get("questions")
            return isinstance(questions, list) and len(questions) > 0
        case "table":
            cols = content.get("columns")
            rows = content.get("rows")
            return isinstance(cols, list) and len(cols) >= 2 and isinstance(rows, list) and len(rows) > 0
        case _:
            return False


def normalize_artifact_payload(fmt: str, data: dict, valid_numbers: set[int]) -> dict | None:
    """Validate and clamp parsed JSON for each Studio format."""
    if not isinstance(data, dict):
        return None
    if fmt == "brief":
        verdict = _normalize_inline_citations(clean(data.get("verdict"), 600), valid_numbers)
        catalysts = _string_list(data.get("catalysts"), 5, 220, valid_numbers)
        risks = _string_list(data.get("risks"), 5, 220, valid_numbers)
        gaps = _string_list(data.get("gaps"), 4, 220, valid_numbers)
        key_metrics = []
        for item in (data.get("key_metrics") if isinstance(data.get("key_metrics"), list) else [])[:6]:
            if not isinstance(item, dict):
                continue
            label = clean(item.get("label"), 40)
            value = clean(item.get("value"), 40)
            if label and value:
                key_metrics.append({
                    "label": label,
                    "value": value,
                    "citation": _opt_citation(item.get("citation"), valid_numbers),
                })
        if not verdict or (not catalysts and not risks and not key_metrics):
            return None
        return {"verdict": verdict, "catalysts": catalysts, "risks": risks, "key_metrics": key_metrics, "gaps": gaps}

    if fmt == "outline":
        claims = []
        for item in (data.get("claims") if isinstance(data.get("claims"), list) else [])[:8]:
            if not isinstance(item, dict):
                continue
            claim = _normalize_inline_citations(clean(item.get("claim"), 240), valid_numbers)
            if not claim:
                continue
            cites = _citation_list(item.get("citations"), valid_numbers, 6)
            status = item.get("status")
            if status not in {"multi", "single", "gap"}:
                status = "multi" if len(cites) >= 2 else ("single" if len(cites) == 1 else "gap")
            claims.append({
                "claim": claim,
                "status": status,
                "citations": cites,
                "note": _normalize_inline_citations(clean(item.get("note"), 140), valid_numbers),
            })
        return {"claims": claims} if claims else None

    if fmt == "report":
        summary = _normalize_inline_citations(clean(data.get("summary"), 1200), valid_numbers)
        sections = [
            {
                "heading": _normalize_inline_citations(clean(item.get("heading"), 80), valid_numbers),
                "body": _normalize_inline_citations(clean(item.get("body"), 3000), valid_numbers),
            }
            for item in (data.get("sections") if isinstance(data.get("sections"), list) else [])
            if isinstance(item, dict) and clean(item.get("body"), 1)
        ][:5]
        findings = _string_list(data.get("findings"), 6, 300, valid_numbers)
        conclusion = _normalize_inline_citations(clean(data.get("conclusion"), 1200), valid_numbers)
        if not summary or not sections:
            return None
        return {"summary": summary, "sections": sections, "findings": findings, "conclusion": conclusion}

    if fmt == "map":
        root = _normalize_inline_citations(clean(data.get("root"), 60), valid_numbers)
        branches = []
        for branch in (data.get("branches") if isinstance(data.get("branches"), list) else [])[:6]:
            if not isinstance(branch, dict):
                continue
            name = _normalize_inline_citations(clean(branch.get("name"), 40), valid_numbers)
            if not name:
                continue
            children = []
            for child in (branch.get("children") if isinstance(branch.get("children"), list) else [])[:6]:
                if not isinstance(child, dict):
                    continue
                label = _normalize_inline_citations(clean(child.get("label"), 60), valid_numbers)
                if label:
                    children.append({
                        "label": label,
                        "detail": _normalize_inline_citations(clean(child.get("detail"), 100), valid_numbers),
                        "citation": _opt_citation(child.get("citation"), valid_numbers),
                    })
            if not children:
                continue
            branches.append({
                "name": name,
                "tag": clean(branch.get("tag"), 30),
                "citation": _opt_citation(branch.get("citation"), valid_numbers),
                "children": children,
            })
        return {"root": root, "branches": branches} if root and branches else None

    if fmt == "infographic":
        headline = _normalize_inline_citations(clean(data.get("headline"), 60), valid_numbers)
        kpis = []
        for item in (data.get("kpis") if isinstance(data.get("kpis"), list) else [])[:6]:
            if not isinstance(item, dict):
                continue
            label = clean(item.get("label"), 36)
            value = clean(item.get("value"), 36)
            if label and value:
                tone = item.get("tone") if item.get("tone") in {"up", "down", "neutral"} else "neutral"
                kpis.append({
                    "label": label,
                    "value": value,
                    "delta": clean(item.get("delta"), 36),
                    "tone": tone,
                    "citation": _opt_citation(item.get("citation"), valid_numbers),
                })
        groups = []
        for group in (data.get("groups") if isinstance(data.get("groups"), list) else [])[:3]:
            if not isinstance(group, dict):
                continue
            title = clean(group.get("title"), 48)
            unit = clean(group.get("unit"), 20)
            items = []
            for row in (group.get("items") if isinstance(group.get("items"), list) else [])[:6]:
                if not isinstance(row, dict):
                    continue
                label = clean(row.get("label"), 40)
                val = row.get("value")
                if label and isinstance(val, (int, float)) and not isinstance(val, bool):
                    items.append({
                        "label": label,
                        "value": float(val),
                        "display": clean(row.get("display"), 32) or f"{val}{unit}",
                        "citation": _opt_citation(row.get("citation"), valid_numbers),
                    })
            if title and items:
                groups.append({"title": title, "unit": unit, "items": items})
        caveat = _normalize_inline_citations(clean(data.get("caveat"), 240), valid_numbers)
        if not headline or (not kpis and not groups and not caveat):
            return None
        return {"headline": headline, "kpis": kpis, "groups": groups, "caveat": caveat}

    if fmt == "slides":
        deck_title = _normalize_inline_citations(clean(data.get("deck_title"), 80), valid_numbers)
        slides = []
        for slide in (data.get("slides") if isinstance(data.get("slides"), list) else [])[:8]:
            if not isinstance(slide, dict):
                continue
            title = _normalize_inline_citations(clean(slide.get("title"), 48), valid_numbers)
            takeaway = _normalize_inline_citations(clean(slide.get("takeaway"), 140), valid_numbers)
            bullets = _string_list(slide.get("bullets"), 5, 160, valid_numbers)
            if title and (takeaway or bullets):
                slides.append({
                    "title": title,
                    "takeaway": takeaway,
                    "bullets": bullets,
                    "speaker_note": _normalize_inline_citations(clean(slide.get("speaker_note"), 260), valid_numbers),
                    "citations": _citation_list(slide.get("citations"), valid_numbers, 4),
                })
        return {"deck_title": deck_title or "研究汇报", "slides": slides} if slides else None

    if fmt == "cards":
        cards = []
        for card in (data.get("cards") if isinstance(data.get("cards"), list) else [])[:8]:
            if not isinstance(card, dict):
                continue
            front = _normalize_inline_citations(clean(card.get("front"), 140), valid_numbers)
            back = _normalize_inline_citations(clean(card.get("back"), 320), valid_numbers)
            if front and back:
                cards.append({
                    "front": front,
                    "back": back,
                    "evidence": _normalize_inline_citations(clean(card.get("evidence"), 280), valid_numbers),
                    "citation": _opt_citation(card.get("citation"), valid_numbers),
                })
        return {"cards": cards} if cards else None

    if fmt == "quiz":
        questions = []
        for item in (data.get("questions") if isinstance(data.get("questions"), list) else [])[:6]:
            if not isinstance(item, dict):
                continue
            question = _normalize_inline_citations(clean(item.get("question"), 200), valid_numbers)
            options = _string_list(item.get("options"), 4, 80, valid_numbers)
            idx = item.get("answer_index")
            if question and len(options) == 4 and isinstance(idx, int) and not isinstance(idx, bool) and 0 <= idx < 4:
                questions.append({
                    "question": question,
                    "options": options,
                    "answer_index": idx,
                    "explanation": _normalize_inline_citations(clean(item.get("explanation"), 280), valid_numbers),
                    "citation": _opt_citation(item.get("citation"), valid_numbers),
                })
        return {"questions": questions} if questions else None

    if fmt == "table":
        title = _normalize_inline_citations(clean(data.get("title"), 80), valid_numbers) or "量化对比表"
        raw_cols = data.get("columns") if isinstance(data.get("columns"), list) else []
        columns: list[dict[str, str]] = []
        seen_keys: set[str] = set()
        for col in raw_cols[:6]:
            if not isinstance(col, dict):
                continue
            key = clean(col.get("key"), 32).replace(" ", "_")
            label = clean(col.get("label"), 48)
            if not key or not label or key in seen_keys:
                continue
            seen_keys.add(key)
            align = "right" if col.get("align") == "right" else "left"
            columns.append({"key": key, "label": label, "align": align})
        if len(columns) < 2:
            return None
        raw_rows = data.get("rows") if isinstance(data.get("rows"), list) else []
        rows: list[dict[str, str | int | float]] = []
        for row in raw_rows[:12]:
            if not isinstance(row, dict):
                continue
            cleaned_row: dict[str, str | int | float] = {}
            has_val = False
            for col in columns:
                val = row.get(col["key"])
                if isinstance(val, (int, float)) and not isinstance(val, bool):
                    cleaned_row[col["key"]] = val
                    has_val = True
                elif isinstance(val, str):
                    txt = _normalize_inline_citations(clean(val, 120), valid_numbers) or "—"
                    cleaned_row[col["key"]] = txt
                    if txt != "—":
                        has_val = True
                else:
                    cleaned_row[col["key"]] = "—"
            if has_val:
                rows.append(cleaned_row)
        if not rows:
            return None
        return {
            "title": title,
            "columns": columns,
            "rows": rows,
            "footnote": _normalize_inline_citations(clean(data.get("footnote"), 240), valid_numbers),
        }

    return None


async def generate_studio_artifact(
    provider,
    turn: dict,
    fmt: str,
    structured_json_fn: Callable[..., Awaitable[dict]],
) -> tuple[str, dict]:
    """Generate and validate a structured Studio artifact for a completed Q&A turn."""
    system = STUDIO_PROMPTS.get(fmt)
    label = STUDIO_LABELS.get(fmt)
    if not system or not label:
        raise HTTPException(422, "暂不支持该格式的服务端生成。")

    prompt_input, valid_numbers = build_turn_prompt_input(turn)
    max_tokens = 2500 if fmt == "report" else 1800
    try:
        async with asyncio.timeout(45):
            raw = await retry_call(lambda: structured_json_fn(provider, system, prompt_input, max_tokens=max_tokens))
    except (ProviderError, TimeoutError) as exc:
        raise HTTPException(502, f"暂时无法生成{label}，请稍后重试。") from exc

    content = normalize_artifact_payload(fmt, raw, valid_numbers)
    if not content:
        raise HTTPException(502, f"{label}生成结果不完整，请稍后重试。")
    title = clean(turn.get("query"), 60) or label
    return title, content
