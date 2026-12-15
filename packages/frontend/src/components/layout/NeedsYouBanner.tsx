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

export function NeedsYouList({ items, onPick }: { items: TaskInfo[]; onPick: () => void }) {
  const navigate = useNavigate()
  return (
    <>
      <div className="mb-1.5 px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-accent">Needs you ({items.length})</div>
      <div className="space-y-1">
        {items.map((task) => (
          <button
            key={`${task.boardPath}:${task.uid ?? task.id ?? task.title}`}
            className="block w-full rounded-xl px-2 py-1.5 text-left transition hover:bg-surface-hover"
            onClick={() => {
              onPick()
              navigate(taskLink(task))
            }}
            type="button"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-xs font-medium text-text">
                {task.id && <span className="mr-1.5 font-mono text-[11px] text-accent">{task.id}</span>}
                {task.title}
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-text-muted">{formatShortAge(task.waiting?.at)}</span>
            </div>
            {task.waiting?.question && <p className="mt-0.5 line-clamp-2 text-[11px] text-text-muted">{task.waiting.question}</p>}
            <p className="mt-0.5 truncate text-[10px] text-text-muted/80">{task.boardTitle}</p>
          </button>
        ))}
      </div>
    </>
  )
}
