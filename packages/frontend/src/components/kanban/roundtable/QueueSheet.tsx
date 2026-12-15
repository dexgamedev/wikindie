import { Check, ChevronLeft, ChevronRight, Play, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { cardKey, plainText, type IndexedCard } from './boardModel'
import { actionButton, pillToggle, Sheet, shipButton, TaskChips } from './parts'

const pageSize = 12

// Queue contact sheet: every queued task as a paged grid of index cards, so the sheet never grows a scrollbar on desktop.
// initialTab picks the starting tab by column status (e.g. 'next', 'backlog') or column title; unknown values open on All.
export function QueueSheet({ queued, editable, canStart, canShip, initialTab, onOpen, onStart, onShip, onClose }: {
  queued: IndexedCard[]
  initialTab?: string
  editable: boolean
  canStart: boolean
  canShip: boolean
  onOpen: (item: IndexedCard) => void
  onStart: (item: IndexedCard) => void
  onShip: (item: IndexedCard) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<number | 'all'>(() => {
    const wanted = initialTab?.toLowerCase()
    return queued.find((item) => wanted && (item.column.status === wanted || item.column.title.toLowerCase() === wanted))?.columnIndex ?? 'all'
  })
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)

  const tabs = useMemo(() => {
    const seen = new Map<number, { columnIndex: number; title: string; count: number }>()
    for (const item of queued) {
      const entry = seen.get(item.columnIndex) ?? { columnIndex: item.columnIndex, title: item.column.title, count: 0 }
      entry.count += 1
      seen.set(item.columnIndex, entry)
    }
    return [...seen.values()]
  }, [queued])

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return queued.filter((item) => (tab === 'all' || item.columnIndex === tab)
      && (!needle || `${item.card.id ?? ''} ${item.card.title} ${(item.card.labels ?? []).join(' ')}`.toLowerCase().includes(needle)))
  }, [queued, query, tab])

  const pages = Math.max(1, Math.ceil(shown.length / pageSize))
  const current = Math.min(page, pages - 1)
  const slice = shown.slice(current * pageSize, current * pageSize + pageSize)

  return (
    <Sheet
      onClose={onClose}
      count={queued.length}
      title="Queued"
      toolbar={
        <>
          <div aria-label="Queue" className="inline-flex flex-wrap gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5" role="group">
            {[{ columnIndex: 'all' as const, title: 'All', count: queued.length }, ...tabs].map((entry) => (
              <button key={entry.columnIndex} aria-pressed={tab === entry.columnIndex} className={pillToggle(tab === entry.columnIndex)} onClick={() => { setTab(entry.columnIndex); setPage(0) }} type="button">
                {entry.title} <span className="font-mono text-[10px] opacity-70">{entry.count}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 rounded-full border-[1.5px] border-edge bg-input px-3 focus-within:border-accent">
            <Search size={12} className="text-text-muted" />
            <input aria-label="Search queued" className="w-32 bg-transparent py-1 text-xs text-text outline-none placeholder:text-text-muted sm:w-40" onChange={(event) => { setQuery(event.target.value); setPage(0) }} placeholder="Search..." value={query} />
          </label>
        </>
      }
      footer={pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-xs text-text-muted">
          <button aria-label="Previous page" className="grid size-7 place-items-center rounded-full border-[1.5px] border-edge bg-card transition hover:text-text disabled:opacity-40" disabled={current === 0} onClick={() => setPage(current - 1)} type="button"><ChevronLeft size={14} /></button>
          <span className="font-mono tabular-nums">{current + 1} / {pages}</span>
          <button aria-label="Next page" className="grid size-7 place-items-center rounded-full border-[1.5px] border-edge bg-card transition hover:text-text disabled:opacity-40" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} type="button"><ChevronRight size={14} /></button>
        </div>
      )}
    >
      {slice.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-text-muted">No queued tasks match.</p>
      ) : (
        <ul className="grid gap-2.5 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {slice.map((item) => {
            const snippet = item.card.description ? plainText(item.card.description) : ''
            return (
              <li key={cardKey(item)} className="flex h-[6.5rem] min-w-0 flex-col gap-1 rounded-2xl border-2 border-edge bg-card px-3 py-2 shadow-hard-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <TaskChips card={item.card} />
                  <span className="ml-auto truncate font-mono text-[10px] uppercase tracking-wider text-text-muted">{item.column.title}</span>
                </span>
                <button className="line-clamp-2 min-w-0 text-left font-display text-sm font-semibold leading-snug text-text-heading [overflow-wrap:anywhere] hover:underline" onClick={() => onOpen(item)} type="button">
                  {item.card.title}
                </button>
                <span className="mt-auto flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate text-[11px] text-text-muted">{snippet}</span>
                  {editable && canStart && item.column.status !== 'in_progress' && (
                    <button className={actionButton} onClick={() => onStart(item)} type="button"><Play size={11} /> Start</button>
                  )}
                  {editable && canShip && <button className={shipButton} onClick={() => onShip(item)} type="button"><Check size={12} /> Ship</button>}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Sheet>
  )
}
