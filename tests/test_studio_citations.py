"""Unit tests for N8 Studio citation deduplication and ascending normalization."""
from api.notebook.studio_generator import _normalize_inline_citations, normalize_artifact_payload


def test_normalize_inline_citations_dedup_sort_and_links():
    valid = {1, 2, 5, 8}
    assert (
        _normalize_inline_citations("当前估值位于低位[8][8][8][8][8][8]。", valid)
        == "当前估值位于低位[8]。"
    )
    assert (
        _normalize_inline_citations("核心变量[5][2][5][99]，见[1](https://example.com)", valid)
        == "核心变量[2][5]，见[1](https://example.com)"
    )
    assert _normalize_inline_citations("多个来源[8, 2, 8]", valid) == "多个来源[2][8]"


def test_normalize_brief_deduplicates_text_citations():
    payload = normalize_artifact_payload(
        "brief",
        {
            "verdict": "估值处于低位[8][8][8][8][8][8]，压制变量[5][2][5]。",
            "catalysts": ["AI商业化加快[5][1][5][99]"],
            "risks": ["盈利承压[8, 8]"],
            "key_metrics": [
                {"label": "PE(TTM)", "value": "11.59x", "citation": 8},
                {"label": "预测PE", "value": "10.47x", "citation": 8},
            ],
            "gaps": ["待核实 Capex 指引[8][8]"],
        },
        {1, 2, 5, 8},
    )
    assert payload is not None
    assert payload["verdict"] == "估值处于低位[8]，压制变量[2][5]。"
    assert payload["catalysts"] == ["AI商业化加快[1][5]"]
    assert payload["risks"] == ["盈利承压[8]"]
    assert payload["gaps"] == ["待核实 Capex 指引[8]"]


def test_normalize_outline_slides_and_table_sort_and_dedup():
    valid = {1, 2, 5, 8}
    outline = normalize_artifact_payload(
        "outline",
        {
            "claims": [
                {
                    "claim": "估值处于近一年6.2%分位[8][8]",
                    "status": "multi",
                    "citations": [8, 2, 8, 99, 1],
                    "note": "口径见[5][2][5]",
                }
            ]
        },
        valid,
    )
    assert outline is not None
    assert outline["claims"][0]["claim"] == "估值处于近一年6.2%分位[8]"
    assert outline["claims"][0]["citations"] == [1, 2, 8]
    assert outline["claims"][0]["note"] == "口径见[2][5]"

    slides = normalize_artifact_payload(
        "slides",
        {
            "deck_title": "腾讯汇报[8][8]",
            "slides": [
                {
                    "title": "估值概览[8][2]",
                    "takeaway": "低位运行[8][8][8]",
                    "bullets": ["PE 11.59x[8, 8]"],
                    "citations": [5, 1, 5],
                }
            ],
        },
        valid,
    )
    assert slides is not None
    assert slides["slides"][0]["citations"] == [1, 5]
    assert slides["slides"][0]["takeaway"] == "低位运行[8]"
    assert slides["slides"][0]["bullets"] == ["PE 11.59x[8]"]

    table = normalize_artifact_payload(
        "table",
        {
            "title": "指标对比[8][8]",
            "columns": [
                {"key": "item", "label": "项目", "align": "left"},
                {"key": "val", "label": "数值", "align": "right"},
            ],
            "rows": [{"item": "腾讯[8][8]", "val": "11.59x[5][2][5]"}],
            "footnote": "数据来源于行情[8][8]",
        },
        valid,
    )
    assert table is not None
    assert table["rows"][0]["item"] == "腾讯[8]"
    assert table["rows"][0]["val"] == "11.59x[2][5]"
    assert table["footnote"] == "数据来源于行情[8]"
