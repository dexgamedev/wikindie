import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { TaskInfo } from '../../lib/api'
import { useDismiss } from '../../hooks/useDismiss'
import { pageUrl } from '../../lib/paths'

export function formatShortAge(iso?: string) {
  if (!iso) return ''
  const ms = Date.now() - Date.parse(iso)
  if (Number.isNaN(ms) || ms < 0) return 'now'
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function taskLink(task: TaskInfo) {
  const base = pageUrl(task.boardPath)
  const key = task.id ?? task.uid
  return key ? `${base}?task=${encodeURIComponent(key)}` : base
}

export function TopBarNeedsYou({ items }: { items: TaskInfo[] }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const rootRef = useDismiss<HTMLDivElement>(open, useCallback(() => setOpen(false), []))

  if (items.length === 0) return null

  return (
    <div className="relative" ref={rootRef}>
      <button
        aria-expanded={open}
        className="flex h-9 items-center gap-1.5 rounded-full border-[1.5px] border-note-amber-edge bg-note-amber px-3 text-xs font-semibold text-accent transition hover:brightness-105"
        onClick={() => setOpen((value) => !value)}
        title={`Needs you (${items.length})`}
        type="button"
      >
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-accent" />
        </span>
        <span className="hidden sm:inline">Needs you</span>
        <span className="font-mono tabular-nums">{items.length}</span>
      </button>

      {open && (
        <>
          <div className="absolute right-0 top-full z-50 mt-2 w-[min(340px,calc(100vw-1.5rem))] rounded-2xl border-[1.5px] border-edge bg-card p-2 shadow-hard-lg">
            <div className="mb-1.5 px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-accent">
              Needs you ({items.length})
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {items.map((task) => (
                <button
                  key={`${task.boardPath}:${task.uid ?? task.id ?? task.title}`}
                  className="block w-full rounded-xl px-2 py-1.5 text-left transition hover:bg-surface-hover"
                  onClick={() => {
                    navigate(taskLink(task))
                    setOpen(false)
                  }}
                  type="button"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-xs font-medium text-text">
                      {task.id && <span className="mr-1.5 font-mono text-[11px] text-accent">{task.id}</span>}
                      {task.title}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-text-muted">
                      {formatShortAge(task.waiting?.at)}
                    </span>
                  </div>
                  {task.waiting?.question && (
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-text-muted">{task.waiting.question}</p>
                  )}
                  <p className="mt-0.5 truncate text-[10px] text-text-muted/80">{task.boardTitle}</p>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
