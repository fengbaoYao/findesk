from typing import Literal
from pydantic import BaseModel, Field


class ResearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=2000)
    watchlist_symbols: list[str] = Field(default_factory=list, max_length=20)
    portfolio_note: str = Field(default="", max_length=500)


class SearchResultItem(BaseModel):
    title: str = ""
    url: str
    snippet: str = ""
    summary: str = ""
    content: str = ""
    rerank_score: float = 0.0
    authority: int = 0
    site_name: str | None = None
    site_icon: str | None = None
    date: str | None = None


class FetchResult(BaseModel):
    title: str = ""
    content: str = ""


class Citation(SearchResultItem):
    id: int


class ResearchPlan(BaseModel):
    research_goal: str
    outline: list[str] = Field(default_factory=list)
    queries: list[str] = Field(default_factory=list)


class ViewpointClaim(BaseModel):
    institution: str
    stance: Literal["bullish", "neutral", "bearish"] = "neutral"
    topic: str
    claim: str
    quote: str = ""
    source_id: int
    authority: int = 0
    date: str | None = None


class EvidenceItem(BaseModel):
    source_id: int
    title: str
    url: str
    date: str | None = None
    authority: int = 0
    facts: list[str] = Field(default_factory=list)
    claims: list[ViewpointClaim] = Field(default_factory=list)


class ConfidenceBadge(BaseModel):
    level: Literal["high", "medium", "low"]
    score: int
    corroborating_sources: int
    max_authority: int
    rationale: str


class ConsensusItem(BaseModel):
    topic: str
    summary: str
    supporting_institutions: list[str] = Field(default_factory=list)
    source_ids: list[int] = Field(default_factory=list)
    confidence: ConfidenceBadge


class DivergenceSide(BaseModel):
    institution: str
    stance: Literal["bullish", "neutral", "bearish"] = "neutral"
    view: str
    key_assumption: str = ""
    source_id: int


class DivergencePoint(BaseModel):
    id: str
    topic: str
    dimension: str
    bull_side: DivergenceSide
    bear_side: DivergenceSide
    verdict: str
    verification_signal: str
    confidence: ConfidenceBadge
    source_ids: list[int] = Field(default_factory=list)


class PortfolioImpactItem(BaseModel):
    symbol: str
    relation: Literal["direct", "supply_chain", "competitor", "macro_sector", "watch"] = "watch"
    impact: Literal["positive", "neutral", "negative", "mixed"] = "neutral"
    summary: str
    action_hint: str
    source_ids: list[int] = Field(default_factory=list)
    confidence: ConfidenceBadge


class CrossVerificationResult(BaseModel):
    overall_confidence: ConfidenceBadge
    institution_count: int = 0
    viewpoints: list[ViewpointClaim] = Field(default_factory=list)
    consensus: list[ConsensusItem] = Field(default_factory=list)
    divergences: list[DivergencePoint] = Field(default_factory=list)
    portfolio_impacts: list[PortfolioImpactItem] = Field(default_factory=list)


class ReflectionResult(BaseModel):
    is_sufficient: bool = True
    missing_info: str = ""
    follow_up_queries: list[str] = Field(default_factory=list)
