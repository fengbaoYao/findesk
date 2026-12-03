"use client";

import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  FileSearch,
  Globe,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react'
import { ResearchStatus, TimelineNode } from '@/types/deep-research'
import { SourceCard } from './SourceCard'

interface ResearchTimelineProps {
  timeline: TimelineNode[]
  status: ResearchStatus
  sourceCount: number
  isExpanded: boolean
  onToggle: () => void
}

function getStatusLabel(status: ResearchStatus): string {
  switch (status) {
    case 'running':
      return '正在执行深度研究...'
    case 'completed':
      return '研究流程已完成'
    case 'aborted':
      return '研究已手动停止'
    case 'error':
      return '研究过程遇到异常'
    default:
      return '准备就绪'
  }
}

export function ResearchTimeline({
  timeline,
  status,
  sourceCount,
  isExpanded,
  onToggle,
}: ResearchTimelineProps) {
  if (timeline.length === 0) return null

  const latestMessage = timeline[timeline.length - 1]?.message || getStatusLabel(status)

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white shadow-soft">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition hover:bg-slate-50/70 rounded-2xl"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            {status === 'running' ? (
              <>
                <span className="absolute inset-0 animate-ping rounded-xl bg-amber-400/25" />
                <Cpu className="h-4 w-4 animate-pulse" />
              </>
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">研究思维链与检索过程</h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                {timeline.length} 个阶段 · {sourceCount} 篇有效来源
              </span>
              {status === 'running' && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                  预计 3–5 分钟 · 可随时中断
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">{latestMessage}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600">
          {isExpanded ? (
            <>
              收起过程
              <ChevronUp className="h-3.5 w-3.5" />
            </>
          ) : (
            <>
              展开过程
              <ChevronDown className="h-3.5 w-3.5" />
            </>
          )}
        </div>
      </button>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            key="timeline-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: 'easeInOut' }}
            className="overflow-hidden"
          >
            <div className="border-t border-slate-100 px-5 py-5">
              <div className="relative space-y-6">
                {timeline.map((node, index) => {
                  const isLast = index === timeline.length - 1
                  const isActive = node.status === 'active'
                  const isDone = node.status === 'done'
                  const isError = node.status === 'error'

                  return (
                    <motion.div
                      key={node.id}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.25 }}
                      className="relative pl-9"
                    >
                      {!isLast && (
                        <div className="absolute left-[13px] top-7 bottom-[-24px] w-[2px] bg-slate-200/80" />
                      )}

                      {/* Status indicator node */}
                      <div className="absolute left-0 top-0.5 flex h-7 w-7 items-center justify-center">
                        {isActive && (
                          <div className="relative flex h-7 w-7 items-center justify-center rounded-full bg-amber-50 ring-4 ring-amber-100/70">
                            <motion.span
                              animate={{ scale: [1, 1.35, 1], opacity: [0.65, 0.15, 0.65] }}
                              transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                              className="absolute inset-0 rounded-full bg-amber-400"
                            />
                            <Loader2 className="relative h-3.5 w-3.5 animate-spin text-amber-600" />
                          </div>
                        )}
                        {isDone && (
                          <motion.div
                            initial={{ scale: 0.6, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={{ type: 'spring', stiffness: 360, damping: 22 }}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm"
                          >
                            <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                          </motion.div>
                        )}
                        {isError && (
                          <div className="flex h-7 w-7 items-center justify-center rounded-full bg-rose-500 text-white shadow-sm">
                            <AlertCircle className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">{node.title}</h3>
                          {isActive && (
                            <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                              进行中
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">{node.message}</p>

                        {/* Plan Details */}
                        {node.plan && (
                          <div className="mt-3 space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                            <div>
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                                研究目标
                              </div>
                              <p className="mt-1 text-xs font-medium text-slate-800">{node.plan.goal}</p>
                            </div>
                            <div>
                              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                                报告大纲
                              </div>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {node.plan.outline.map((section, idx) => (
                                  <span
                                    key={section}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700"
                                  >
                                    {idx + 1}. {section}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Search Queries Chips */}
                        {node.queries && node.queries.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            {node.queries.map((q) => (
                              <span
                                key={q}
                                className="inline-flex items-center gap-1 rounded-full border border-blue-100 bg-blue-50/70 px-2.5 py-1 text-[11px] font-medium text-blue-700"
                              >
                                <Globe className="h-3 w-3" />
                                {q}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Sources Found Grid */}
                        {node.sources && node.sources.length > 0 && (
                          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                            {node.sources.map((src, sIdx) => (
                              <SourceCard key={src.id} source={src} index={sIdx} />
                            ))}
                          </div>
                        )}

                        {/* Fallback Fetch Progress */}
                        {node.fetchProgress && (
                          <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                            <div className="mb-1.5 flex items-center justify-between text-xs">
                              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                                <FileSearch className="h-3.5 w-3.5 text-amber-600" />
                                正文补抓进度：{node.fetchProgress.completed} / {node.fetchProgress.total}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {Math.round(
                                  (node.fetchProgress.completed / Math.max(node.fetchProgress.total, 1)) * 100,
                                )}
                                %
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                              <motion.div
                                className="h-full rounded-full bg-amber-600"
                                initial={{ width: 0 }}
                                animate={{
                                  width: `${(node.fetchProgress.completed / Math.max(node.fetchProgress.total, 1)) * 100}%`,
                                }}
                                transition={{ duration: 0.25 }}
                              />
                            </div>
                            {node.fetchProgress.currentTitle && (
                              <p className="mt-1.5 truncate text-[11px] text-slate-500">
                                最新完成：{node.fetchProgress.currentTitle}
                              </p>
                            )}
                          </div>
                        )}

                        {/* Reflection Result */}
                        {node.reflection && (
                          <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  node.reflection.isSufficient
                                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                                    : 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                                }`}
                              >
                                <RefreshCw className="h-3 w-3" />
                                {node.reflection.isSufficient ? '证据充分，进入撰写阶段' : '存在信息缺口，发起补充检索'}
                              </span>
                            </div>
                            {node.reflection.missingInfo && (
                              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                                {node.reflection.missingInfo}
                              </p>
                            )}
                            {node.reflection.nextQueries.length > 0 && (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {node.reflection.nextQueries.map((nq) => (
                                  <span
                                    key={nq}
                                    className="rounded-full border border-amber-200 bg-amber-50/80 px-2.5 py-0.5 text-[11px] font-medium text-amber-800"
                                  >
                                    + {nq}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Cross Verification Summary */}
                        {node.crossVerificationSummary && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 text-xs">
                            <span className="rounded-full bg-white px-2.5 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200">
                              覆盖 {node.crossVerificationSummary.institutionCount} 方观点
                            </span>
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700 ring-1 ring-emerald-200">
                              {node.crossVerificationSummary.consensusCount} 项共识
                            </span>
                            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200">
                              {node.crossVerificationSummary.divergenceCount} 项核心分歧
                            </span>
                            <span className="font-medium text-slate-600">
                              综合置信度评分 {node.crossVerificationSummary.overallScore}
                            </span>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )
                })}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
