"use client";

import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Globe } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { SourceItem } from '@/types/deep-research'

interface CitationBadgeProps {
  id: number
  source?: SourceItem
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function getAuthorityLabel(authority?: number): string | null {
  if (authority == null) return null
  if (authority >= 4) return '官方财报/公告'
  if (authority === 3) return '主流券商/机构'
  if (authority >= 1) return '财经资讯'
  return null
}

export function CitationBadge({ id, source }: CitationBadgeProps) {
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [imgError, setImgError] = useState(false)
  const wrapperRef = useRef<HTMLSpanElement | null>(null)
  const closeTimerRef = useRef<number | null>(null)

  const isOpen = hovered || pinned

  useEffect(() => {
    if (!pinned) return

    const handleClickOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setPinned(false)
        setHovered(false)
      }
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinned(false)
        setHovered(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [pinned])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
      }
    }
  }, [])

  const openWithGrace = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
    setHovered(true)
  }

  const closeWithGrace = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
    }
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(false)
    }, 160)
  }

  if (!source) {
    return (
      <span className="mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-slate-100 px-1.5 align-super text-[10px] font-semibold text-slate-500">
        {id}
      </span>
    )
  }

  const displaySite = source.site_name?.trim() || getHostname(source.url)

  return (
    <span
      ref={wrapperRef}
      className="relative mx-0.5 inline-block align-baseline"
      onMouseEnter={openWithGrace}
      onMouseLeave={closeWithGrace}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setPinned((prev) => !prev)
        }}
        aria-label={`查看引用来源 ${id}: ${source.title}`}
        className={`inline-flex h-[18px] min-w-[18px] -translate-y-0.5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold transition ${
          isOpen
            ? 'bg-amber-600 text-white shadow-sm'
            : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200/90 hover:bg-amber-600 hover:text-white'
        }`}
      >
        {id}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.span
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            transition={{ duration: 0.15 }}
            onMouseEnter={openWithGrace}
            onMouseLeave={closeWithGrace}
            className="absolute bottom-full left-1/2 z-50 mb-2 block w-80 max-w-[85vw] -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-3.5 text-left shadow-elevated"
          >
            <span className="mb-2 flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-amber-50 text-[11px] font-semibold text-amber-800">
                  {source.id}
                </span>
                {source.site_icon && !imgError ? (
                  <img
                    src={source.site_icon}
                    alt=""
                    onError={() => setImgError(true)}
                    className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain"
                  />
                ) : (
                  <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
                <span className="truncate text-xs font-medium text-slate-500">{displaySite}</span>
              </span>
              <span className="shrink-0 text-[11px] text-slate-400">
                {source.score.toFixed(2)}
              </span>
            </span>

            <span className="block text-xs font-semibold leading-snug text-slate-900">
              {source.title}
            </span>

            {(getAuthorityLabel(source.authority) || source.date) && (
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                {getAuthorityLabel(source.authority) && (
                  <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200/70">
                    {getAuthorityLabel(source.authority)}
                  </span>
                )}
                {source.date && (
                  <span className="text-slate-400">{source.date}</span>
                )}
              </span>
            )}

            {source.snippet && (
              <span className="mt-1.5 line-clamp-3 block text-xs leading-relaxed text-slate-600">
                {source.snippet}
              </span>
            )}

            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-800 hover:underline"
            >
              查看原文
              <ExternalLink className="h-3 w-3" />
            </a>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  )
}
