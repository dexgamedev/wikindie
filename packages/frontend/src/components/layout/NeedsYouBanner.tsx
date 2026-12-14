import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { TaskInfo } from '../../lib/api'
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

export function SidebarNeedsYou({
  items,
  collapsed,
  onNavigate,
}: {
  items: TaskInfo[]
  collapsed: boolean
  onNavigate?: () => void
}) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(true)

  if (items.length === 0) return null

  const openTask = (task: TaskInfo) => {
    navigate(taskLink(task))
    onNavigate?.()
  }

  if (collapsed) {
    return (
      <div className="border-b border-border px-2 py-2">
        <button
          className="mx-auto flex size-9 items-center justify-center rounded-md bg-accent-soft font-mono text-xs font-medium text-accent transition hover:bg-accent/20"
          onClick={() => openTask(items[0])}
          title={`Needs you (${items.length}): ${items[0].title}`}
          type="button"
        >
          {items.length}
        </button>
      </div>
    )
  }

  return (
    <div className="border-b border-border bg-accent-soft/60 px-3 py-2">
      <button
        className="flex w-full items-center justify-between gap-2 py-0.5 text-left"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-accent">
          <span className="size-1.5 rounded-full bg-accent" />
          Needs you
          <span className="font-mono tabular-nums">{items.length}</span>
        </span>
        <span className="text-text-muted">{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
      </button>

      {open && (
        <ul className="mt-1.5 space-y-1">
          {items.slice(0, 6).map((task) => (
            <li key={`${task.boardPath}:${task.uid ?? task.id ?? task.title}`}>
              <button
                className="group block w-full rounded px-1.5 py-1.5 text-left transition hover:bg-surface-hover"
                onClick={() => openTask(task)}
                type="button"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-xs font-medium text-text group-hover:text-text-heading">
                    {task.id && <span className="mr-1.5 font-mono text-[11px] text-accent">{task.id}</span>}
                    {task.title}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-text-muted">
                    {formatShortAge(task.waiting?.at)}
                  </span>
                </div>
                {task.waiting?.question && (
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-text-muted">
                    {task.waiting.question}
                  </p>
                )}
                <p className="mt-0.5 truncate text-[10px] text-text-muted/80">{task.boardTitle}</p>
              </button>
            </li>
          ))}
          {items.length > 6 && (
            <li className="px-1.5 pt-0.5 text-[11px] text-text-muted">+{items.length - 6} more</li>
          )}
        </ul>
      )}
    </div>
  )
}

export function TopBarNeedsYou({ items }: { items: TaskInfo[] }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  if (items.length === 0) return null

  return (
    <div className="relative">
      <button
        className="flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-1 text-xs font-medium text-accent transition hover:bg-accent/20"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span className="size-1.5 rounded-full bg-accent" />
        <span className="hidden sm:inline">Needs you</span>
        <span className="font-mono tabular-nums">{items.length}</span>
      </button>

      {open && (
        <>
          <button
            aria-label="Close needs you list"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
            type="button"
          />
          <div className="absolute right-0 top-full z-50 mt-1.5 w-[min(320px,calc(100vw-1.5rem))] rounded-md border border-border bg-panel p-2 shadow-lg shadow-shadow-heavy">
            <div className="mb-1.5 px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-accent">
              Needs you ({items.length})
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {items.map((task) => (
                <button
                  key={`${task.boardPath}:${task.uid ?? task.id ?? task.title}`}
                  className="block w-full rounded px-2 py-1.5 text-left transition hover:bg-surface-hover"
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
