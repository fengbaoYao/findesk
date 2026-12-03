"use client";

import { useState } from 'react'
import { ExternalLink, Globe } from 'lucide-react'
import { motion } from 'framer-motion'
import { SourceItem } from '@/types/deep-research'

interface SourceCardProps {
  source: SourceItem
  index: number
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function SourceCard({ source, index }: SourceCardProps) {
  const [imgError, setImgError] = useState(false)
  const displaySite = source.site_name?.trim() || getHostname(source.url)

  return (
    <motion.a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      initial={{ opacity: 0, y: 8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.25, delay: Math.min(index * 0.04, 0.35) }}
      className="group flex flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-3 shadow-sm transition hover:border-amber-300 hover:shadow-md"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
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
        </div>

        <ExternalLink className="h-3 w-3 shrink-0 text-slate-300 transition group-hover:text-amber-600" />
      </div>

      <h4 className="line-clamp-2 text-xs font-medium leading-relaxed text-slate-800 group-hover:text-amber-800">
        {source.title || source.url}
      </h4>

      <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
        <span>相关度 {source.score.toFixed(2)}</span>
      </div>
    </motion.a>
  )
}
