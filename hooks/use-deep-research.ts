"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createResearchTaskId,
  getResearchTask,
  loadResearchTasks,
  removeResearchTask,
  upsertResearchTask,
  type StoredResearchTask,
} from '@/lib/deep-research-storage'
import {
  CrossVerificationData,
  ResearchMeta,
  ResearchOptions,
  ResearchPlan,
  ResearchStatus,
  SSEEvent,
  SourceItem,
  TimelineNode,
  TimelineStage,
} from '@/types/deep-research'

function syncTaskUrlParam(nextTaskId: string | null) {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (nextTaskId) {
    url.searchParams.set('task', nextTaskId)
  } else {
    url.searchParams.delete('task')
  }
  window.history.replaceState(null, '', url.toString())
}

const STAGE_TITLES: Record<TimelineStage, string> = {
  planning: '制定研究大纲与检索策略',
  searching: '并发检索全网信息',
  fetching: '深度抓取高价值网页正文',
  extracting: '提炼结构化事实与机构观点',
  reflecting: '反思评估信息覆盖度',
  verifying: '多家研报交叉验证与分歧识别',
  synthesizing: '流式撰写深度研究报告',
}

function markPreviousDone(nodes: TimelineNode[]): TimelineNode[] {
  return nodes.map((node) =>
    node.status === 'active' ? { ...node, status: 'done' } : node,
  )
}

export function useDeepResearch(initialTaskId?: string) {
  const [taskId, setTaskId] = useState<string | null>(initialTaskId ?? null)
  const [history, setHistory] = useState<StoredResearchTask[]>([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<ResearchStatus>('idle')
  const [timeline, setTimeline] = useState<TimelineNode[]>([])
  const [plan, setPlan] = useState<ResearchPlan | null>(null)
  const [crossVerification, setCrossVerification] = useState<CrossVerificationData | null>(null)
  const [sourcesMap, setSourcesMap] = useState<Record<number, SourceItem>>({})
  const [reportMarkdown, setReportMarkdown] = useState('')
  const [reportThinking, setReportThinking] = useState('')
  const [followUps, setFollowUps] = useState<string[]>([])
  const [isSynthesizing, setIsSynthesizing] = useState(false)
  const [meta, setMeta] = useState<ResearchMeta | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const abortControllerRef = useRef<AbortController | null>(null)
  const currentLoopRef = useRef<number>(1)
  const snapshotRef = useRef<StoredResearchTask | null>(null)
  const lastDeltaSaveAtRef = useRef<number>(0)

  const persistSnapshot = useCallback((patch: Partial<StoredResearchTask>, throttleMs = 0) => {
    const cur = snapshotRef.current
    if (!cur) return
    const next: StoredResearchTask = {
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    snapshotRef.current = next
    const now = Date.now()
    if (throttleMs > 0 && now - lastDeltaSaveAtRef.current < throttleMs) return
    lastDeltaSaveAtRef.current = now
    setHistory(upsertResearchTask(next))
  }, [])

  const applyStoredTask = useCallback((stored: StoredResearchTask) => {
    const recoveredStatus: ResearchStatus = stored.status === 'running' ? 'aborted' : stored.status
    const recoveredTimeline = stored.status === 'running' ? markPreviousDone(stored.timeline) : stored.timeline
    const recoveredErr =
      stored.status === 'running'
        ? (stored.errorMessage || '页面刷新中断了上次流式生成，已为你保留已采集来源与进展，可点击「启动研报」继续或重新运行。')
        : stored.errorMessage
    const normalized: StoredResearchTask = {
      ...stored,
      status: recoveredStatus,
      timeline: recoveredTimeline,
      errorMessage: recoveredErr,
    }
    snapshotRef.current = normalized
    setTaskId(normalized.id)
    setQuery(normalized.query)
    setStatus(normalized.status)
    setTimeline(normalized.timeline)
    setPlan(normalized.plan)
    setCrossVerification(normalized.crossVerification)
    setSourcesMap(normalized.sourcesMap || {})
    setReportMarkdown(normalized.reportMarkdown || '')
    setReportThinking('')
    setFollowUps(normalized.followUps || [])
    setIsSynthesizing(false)
    setMeta(normalized.meta)
    setErrorMessage(normalized.errorMessage)
    if (stored.status === 'running') {
      setHistory(upsertResearchTask(normalized))
    }
  }, [])

  useEffect(() => {
    setHistory(loadResearchTasks())
    if (initialTaskId) {
      const saved = getResearchTask(initialTaskId)
      if (saved) applyStoredTask(saved)
    }
  }, [initialTaskId, applyStoredTask])

  const sourceList = useMemo(
    () => Object.values(sourcesMap).sort((a, b) => a.id - b.id),
    [sourcesMap],
  )

  const handleEvent = useCallback((event: SSEEvent) => {
    switch (event.type) {
      case 'status': {
        const { stage, message } = event.data
        setTimeline((prev) => {
          const completed = markPreviousDone(prev)
          const id = `${stage}-${Date.now()}-${completed.length}`
          const loopLabel =
            stage === 'searching' || stage === 'fetching' || stage === 'extracting' || stage === 'reflecting'
              ? ` · 第 ${currentLoopRef.current} 轮`
              : ''
          return [
            ...completed,
            {
              id,
              stage,
              loop: currentLoopRef.current,
              title: `${STAGE_TITLES[stage]}${loopLabel}`,
              message,
              status: 'active',
            },
          ]
        })
        break
      }

      case 'plan_done': {
        const nextPlan: ResearchPlan = {
          goal: event.data.goal,
          outline: event.data.outline,
          queries: event.data.queries,
        }
        setPlan(nextPlan)
        setTimeline((prev) => {
          const idx = [...prev].reverse().findIndex((n) => n.stage === 'planning')
          if (idx === -1) return prev
          const realIdx = prev.length - 1 - idx
          const next = [...prev]
          next[realIdx] = {
            ...next[realIdx],
            status: 'done',
            plan: nextPlan,
          }
          persistSnapshot({ plan: nextPlan, timeline: next })
          return next
        })
        break
      }

      case 'search_start': {
        currentLoopRef.current = event.data.loop
        setTimeline((prev) => {
          const idx = [...prev].reverse().findIndex((n) => n.stage === 'searching')
          if (idx === -1) return prev
          const realIdx = prev.length - 1 - idx
          const next = [...prev]
          next[realIdx] = {
            ...next[realIdx],
            loop: event.data.loop,
            title: `${STAGE_TITLES.searching} · 第 ${event.data.loop} 轮`,
            queries: event.data.queries,
          }
          return next
        })
        break
      }

      case 'sources_found': {
        const items = event.data.items
        setSourcesMap((prev) => {
          const updated = { ...prev }
          for (const item of items) {
            updated[item.id] = item
          }
          persistSnapshot({ sourcesMap: updated })
          return updated
        })
        setTimeline((prev) => {
          const idx = [...prev].reverse().findIndex((n) => n.stage === 'searching')
          if (idx === -1) return prev
          const realIdx = prev.length - 1 - idx
          const next = [...prev]
          next[realIdx] = {
            ...next[realIdx],
            status: 'done',
            sources: items,
          }
          persistSnapshot({ timeline: next })
          return next
        })
        break
      }

      case 'fetch_progress': {
        const { completed, total, current_title } = event.data
        setTimeline((prev) => {
          const idx = [...prev].reverse().findIndex((n) => n.stage === 'fetching')
          if (idx === -1) return prev
          const realIdx = prev.length - 1 - idx
          const next = [...prev]
          next[realIdx] = {
            ...next[realIdx],
            status: completed >= total ? 'done' : 'active',
            fetchProgress: {
              completed,
              total,
              currentTitle: current_title,
            },
          }
          return next
        })
        break
      }

      case 'reflect_done': {
        const { loop, is_sufficient, missing_info, next_queries } = event.data
        setTimeline((prev) => {
          const idx = [...prev].reverse().findIndex((n) => n.stage === 'reflecting')
          if (idx === -1) {
            return [
              ...markPreviousDone(prev),
              {
                id: `reflecting-auto-${Date.now()}`,
                stage: 'reflecting',
                loop,
                title: `${STAGE_TITLES.reflecting} · 第 ${loop} 轮`,
                message: is_sufficient ? '证据已充分，准备撰写最终研报。' : '发现信息缺口，准备下一轮补充检索。',
                status: 'done',
                reflection: {
                  loop,
                  isSufficient: is_sufficient,
                  missingInfo: missing_info,
                  nextQueries: next_queries,
                },
              },
            ]
          }
          const realIdx = prev.length - 1 - idx
          const next = [...prev]
          next[realIdx] = {
            ...next[realIdx],
            status: 'done',
            reflection: {
              loop,
              isSufficient: is_sufficient,
              missingInfo: missing_info,
              nextQueries: next_queries,
            },
          }
          return next
        })
        break
      }

      case 'cross_verify_done': {
        const cv = event.data
        setCrossVerification(cv)
        persistSnapshot({ crossVerification: cv })
        const summary = {
          institutionCount: cv.institution_count,
          consensusCount: cv.consensus.length,
          divergenceCount: cv.divergences.length,
          portfolioImpactCount: cv.portfolio_impacts.length,
          overallLevel: cv.overall_confidence.level,
          overallScore: cv.overall_confidence.score,
        }
        setTimeline((prev) => {
          const idx = [...prev].reverse().findIndex((n) => n.stage === 'verifying')
          if (idx === -1) {
            return [
              ...markPreviousDone(prev),
              {
                id: `verifying-auto-${Date.now()}`,
                stage: 'verifying',
                title: STAGE_TITLES.verifying,
                message: `已完成 ${cv.institution_count} 方观点交叉核验，提炼 ${cv.consensus.length} 项共识与 ${cv.divergences.length} 项核心分歧。`,
                status: 'done',
                crossVerificationSummary: summary,
              },
            ]
          }
          const realIdx = prev.length - 1 - idx
          const next = [...prev]
          next[realIdx] = {
            ...next[realIdx],
            status: 'done',
            crossVerificationSummary: summary,
          }
          return next
        })
        break
      }

      case 'report_start': {
        setIsSynthesizing(true)
        break
      }

      case 'report_thinking': {
        setReportThinking((prev) => prev + event.data.delta)
        break
      }

      case 'report_delta': {
        setReportMarkdown((prev) => {
          const nextMd = prev + event.data.delta
          persistSnapshot({ reportMarkdown: nextMd }, 800)
          return nextMd
        })
        break
      }

      case 'report_finalized': {
        setReportMarkdown(event.data.markdown)
        const nextMap: Record<number, SourceItem> = {}
        for (const item of event.data.sources || []) {
          nextMap[item.id] = item
        }
        setSourcesMap(nextMap)
        if (event.data.cross_verification) {
          setCrossVerification(event.data.cross_verification)
        }
        persistSnapshot({
          reportMarkdown: event.data.markdown,
          sourcesMap: nextMap,
          ...(event.data.cross_verification ? { crossVerification: event.data.cross_verification } : {}),
        })
        break
      }

      case 'follow_ups': {
        const questions = (event.data.questions || []).filter((q) => q.trim().length > 0).slice(0, 3)
        setFollowUps(questions)
        persistSnapshot({ followUps: questions })
        break
      }

      case 'done': {
        const nextMeta = {
          totalSources: event.data.total_sources,
          elapsedSeconds: event.data.elapsed_seconds,
        }
        setIsSynthesizing(false)
        setStatus('completed')
        setMeta(nextMeta)
        setTimeline((prev) => {
          const nextTl = markPreviousDone(prev)
          persistSnapshot({ status: 'completed', meta: nextMeta, timeline: nextTl })
          return nextTl
        })
        break
      }

      case 'error': {
        setIsSynthesizing(false)
        setStatus('error')
        setErrorMessage(event.data.message)
        setTimeline((prev) => {
          const nextTl = prev.map((node) =>
            node.status === 'active' ? { ...node, status: 'error' as const } : node,
          )
          persistSnapshot({ status: 'error', errorMessage: event.data.message, timeline: nextTl })
          return nextTl
        })
        break
      }
    }
  }, [persistSnapshot])

  const stopResearch = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    setIsSynthesizing(false)
    setStatus((prev) => (prev === 'running' ? 'aborted' : prev))
    setTimeline((prev) => {
      const nextTl = markPreviousDone(prev)
      persistSnapshot({ status: 'aborted', timeline: nextTl })
      return nextTl
    })
  }, [persistSnapshot])

  const reset = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    currentLoopRef.current = 1
    snapshotRef.current = null
    setTaskId(null)
    syncTaskUrlParam(null)
    setQuery('')
    setStatus('idle')
    setTimeline([])
    setPlan(null)
    setCrossVerification(null)
    setSourcesMap({})
    setReportMarkdown('')
    setReportThinking('')
    setFollowUps([])
    setIsSynthesizing(false)
    setMeta(null)
    setErrorMessage(null)
  }, [])

  const selectTask = useCallback(
    (id: string) => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
      }
      const saved = getResearchTask(id)
      if (!saved) return
      applyStoredTask(saved)
      syncTaskUrlParam(saved.id)
    },
    [applyStoredTask],
  )

  const deleteTask = useCallback(
    (id: string) => {
      const next = removeResearchTask(id)
      setHistory(next)
      if (snapshotRef.current?.id === id) {
        reset()
      }
    },
    [reset],
  )

  const startResearch = useCallback(
    async (rawQuery: string, options?: ResearchOptions) => {
      const trimmed = rawQuery.trim()
      if (!trimmed) return

      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }

      const controller = new AbortController()
      abortControllerRef.current = controller
      currentLoopRef.current = 1

      const nextId = createResearchTaskId()
      const nowIso = new Date().toISOString()
      const initialSnapshot: StoredResearchTask = {
        id: nextId,
        query: trimmed,
        status: 'running',
        createdAt: nowIso,
        updatedAt: nowIso,
        watchlistSymbols: options?.watchlistSymbols ?? [],
        portfolioNote: options?.portfolioNote ?? '',
        plan: null,
        timeline: [],
        crossVerification: null,
        sourcesMap: {},
        reportMarkdown: '',
        followUps: [],
        meta: null,
        errorMessage: null,
      }
      snapshotRef.current = initialSnapshot
      setTaskId(nextId)
      syncTaskUrlParam(nextId)
      setHistory(upsertResearchTask(initialSnapshot))

      setQuery(trimmed)
      setStatus('running')
      setTimeline([])
      setPlan(null)
      setCrossVerification(null)
      setSourcesMap({})
      setReportMarkdown('')
      setReportThinking('')
      setFollowUps([])
      setIsSynthesizing(false)
      setMeta(null)
      setErrorMessage(null)

      try {
        const response = await fetch('/api/research/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: trimmed,
            watchlist_symbols: options?.watchlistSymbols ?? [],
            portfolio_note: options?.portfolioNote ?? '',
          }),
          signal: controller.signal,
        })

        if (!response.ok || !response.body) {
          throw new Error(`请求失败 (HTTP ${response.status})`)
        }

        const reader = response.body.getReader()
        const decoder = new TextDecoder('utf-8')
        let buffer = ''
        let terminalReceived = false

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const frames = buffer.split('\n\n')
          buffer = frames.pop() ?? ''

          for (const frame of frames) {
            const lines = frame.split('\n')
            for (const line of lines) {
              if (!line.startsWith('data:')) continue
              const jsonText = line.slice(5).trim()
              if (!jsonText) continue
              try {
                const parsed = JSON.parse(jsonText) as SSEEvent
                if (parsed.type === 'done' || parsed.type === 'error') {
                  terminalReceived = true
                }
                handleEvent(parsed)
              } catch {
                // Ignore malformed partial JSON frames
              }
            }
          }
        }

        const tail = decoder.decode()
        if (tail) {
          buffer += tail
        }
        if (buffer.trim()) {
          for (const line of buffer.split('\n')) {
            if (!line.startsWith('data:')) continue
            const jsonText = line.slice(5).trim()
            if (!jsonText) continue
            try {
              const parsed = JSON.parse(jsonText) as SSEEvent
              if (parsed.type === 'done' || parsed.type === 'error') {
                terminalReceived = true
              }
              handleEvent(parsed)
            } catch {
              // Ignore trailing fragment
            }
          }
        }

        if (!terminalReceived && !controller.signal.aborted) {
          setIsSynthesizing(false)
          setStatus('completed')
          setTimeline((prev) => {
            const nextTl = markPreviousDone(prev)
            persistSnapshot({ status: 'completed', timeline: nextTl })
            return nextTl
          })
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          setIsSynthesizing(false)
          setStatus('aborted')
          setTimeline((prev) => {
            const nextTl = markPreviousDone(prev)
            persistSnapshot({ status: 'aborted', timeline: nextTl })
            return nextTl
          })
          return
        }
        const errMsg = err instanceof Error ? err.message : '网络请求异常，请检查后端服务是否已启动。'
        setIsSynthesizing(false)
        setStatus('error')
        setErrorMessage(errMsg)
        persistSnapshot({ status: 'error', errorMessage: errMsg })
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null
        }
      }
    },
    [handleEvent, persistSnapshot],
  )

  return {
    taskId,
    history,
    query,
    status,
    timeline,
    plan,
    crossVerification,
    sourcesMap,
    sourceList,
    reportMarkdown,
    reportThinking,
    followUps,
    isSynthesizing,
    meta,
    errorMessage,
    startResearch,
    stopResearch,
    reset,
    selectTask,
    deleteTask,
  }
}
