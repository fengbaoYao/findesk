export interface SourceItem {
  id: number
  title: string
  url: string
  site_name: string | null
  site_icon: string | null
  snippet: string
  score: number
  authority?: number
  date?: string | null
}

export interface ResearchPlan {
  goal: string
  outline: string[]
  queries: string[]
}

export interface FetchProgress {
  completed: number
  total: number
  currentTitle: string
}

export interface ReflectionInfo {
  loop: number
  isSufficient: boolean
  missingInfo: string
  nextQueries: string[]
}

export type ConfidenceLevel = 'high' | 'medium' | 'low'

export interface ConfidenceBadge {
  level: ConfidenceLevel
  score: number
  corroborating_sources: number
  max_authority: number
  rationale: string
}

export type ClaimStance = 'bullish' | 'neutral' | 'bearish'

export interface ViewpointClaim {
  institution: string
  stance: ClaimStance
  topic: string
  claim: string
  quote?: string
  source_id: number
  authority?: number
  date?: string | null
}

export interface ConsensusItem {
  topic: string
  summary: string
  supporting_institutions: string[]
  source_ids: number[]
  confidence: ConfidenceBadge
}

export interface DivergenceSide {
  institution: string
  stance: ClaimStance
  view: string
  key_assumption?: string
  source_id: number
}

export interface DivergencePoint {
  id: string
  topic: string
  dimension: string
  bull_side: DivergenceSide
  bear_side: DivergenceSide
  verdict: string
  verification_signal: string
  confidence: ConfidenceBadge
  source_ids: number[]
}

export interface PortfolioImpactItem {
  symbol: string
  relation: 'direct' | 'supply_chain' | 'competitor' | 'macro_sector' | 'watch'
  impact: 'positive' | 'neutral' | 'negative' | 'mixed'
  summary: string
  action_hint: string
  source_ids: number[]
  confidence: ConfidenceBadge
}

export interface CrossVerificationData {
  overall_confidence: ConfidenceBadge
  institution_count: number
  viewpoints: ViewpointClaim[]
  consensus: ConsensusItem[]
  divergences: DivergencePoint[]
  portfolio_impacts: PortfolioImpactItem[]
}

export interface CrossVerificationSummary {
  institutionCount: number
  consensusCount: number
  divergenceCount: number
  portfolioImpactCount: number
  overallLevel: ConfidenceLevel
  overallScore: number
}

export interface ResearchOptions {
  watchlistSymbols?: string[]
  portfolioNote?: string
}

export type TimelineStage =
  | 'planning'
  | 'searching'
  | 'fetching'
  | 'extracting'
  | 'reflecting'
  | 'verifying'
  | 'synthesizing'

export type NodeStatus = 'active' | 'done' | 'error'

export interface TimelineNode {
  id: string
  stage: TimelineStage
  loop?: number
  title: string
  message: string
  status: NodeStatus
  plan?: ResearchPlan
  queries?: string[]
  sources?: SourceItem[]
  fetchProgress?: FetchProgress
  reflection?: ReflectionInfo
  crossVerificationSummary?: CrossVerificationSummary
}

export type ResearchStatus = 'idle' | 'running' | 'completed' | 'aborted' | 'error'

export interface ResearchMeta {
  totalSources: number
  elapsedSeconds: number
}

export type SSEEvent =
  | { type: 'status'; data: { stage: TimelineStage; message: string } }
  | { type: 'plan_done'; data: { goal: string; outline: string[]; queries: string[] } }
  | { type: 'search_start'; data: { loop: number; queries: string[] } }
  | { type: 'sources_found'; data: { items: SourceItem[] } }
  | { type: 'fetch_progress'; data: { completed: number; total: number; current_title: string } }
  | {
      type: 'reflect_done'
      data: { loop: number; is_sufficient: boolean; missing_info: string; next_queries: string[] }
    }
  | { type: 'cross_verify_done'; data: CrossVerificationData }
  | { type: 'report_start'; data: Record<string, never> }
  | { type: 'report_thinking'; data: { delta: string } }
  | { type: 'report_delta'; data: { delta: string } }
  | {
      type: 'report_finalized'
      data: { markdown: string; sources: SourceItem[]; cross_verification?: CrossVerificationData | null }
    }
  | { type: 'follow_ups'; data: { questions: string[] } }
  | { type: 'done'; data: { total_sources: number; elapsed_seconds: number } }
  | { type: 'error'; data: { message: string } }
