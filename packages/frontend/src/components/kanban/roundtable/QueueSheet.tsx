import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { cardKey, plainText, type IndexedCard } from './boardModel'
import { cardOpenProps, CardPeople, openableCard, pillToggle, QueueActions, Sheet, sheetLayout, TaskChips, type QueueMoves } from './parts'

const pageSize = 12

// Queue contact sheet: every queued task as a paged grid of index cards, so the sheet never grows a scrollbar on desktop.
// initialTab picks the starting tab by column status (e.g. 'next', 'backlog') or column title; unknown values open on All.
export function QueueSheet({ queued, initialTab, showAssignees, movesFor, onOpen, onClose }: {
  queued: IndexedCard[]
  initialTab?: string
  showAssignees: boolean
  movesFor: (item: IndexedCard) => QueueMoves
  onOpen: (item: IndexedCard) => void
  onClose: () => void
}) {
  const [pickedTab, setTab] = useState<number | 'all'>(() => {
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
  // Moving the last card out of a queue removes its tab.
  const tab = tabs.some((entry) => entry.columnIndex === pickedTab) ? pickedTab : 'all'

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return queued.filter((item) => (tab === 'all' || item.columnIndex === tab)
      && (!needle || `${item.card.id ?? ''} ${item.card.title} ${(item.card.labels ?? []).join(' ')}`.toLowerCase().includes(needle)))
  }, [queued, query, tab])

  const pages = Math.max(1, Math.ceil(shown.length / pageSize))
  const current = Math.min(page, pages - 1)
  const slice = shown.slice(current * pageSize, current * pageSize + pageSize)
  const layout = sheetLayout(shown.length)

  return (
    <Sheet
      onClose={onClose}
      count={queued.length}
      title="Queued"
      width={layout.width}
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
        <ul className={`grid items-start gap-2.5 p-4 ${layout.grid}`}>
          {slice.map((item) => {
            const snippet = item.card.description ? plainText(item.card.description) : ''
            return (
              <li key={cardKey(item)} className={`flex min-w-0 flex-col gap-2 rounded-2xl border-2 border-edge bg-card p-3 shadow-hard-sm ${openableCard}`} {...cardOpenProps(item.card.title, () => onOpen(item))}>
                <span className="line-clamp-2 min-w-0 font-display text-sm font-bold leading-snug text-text-heading [overflow-wrap:anywhere]">{item.card.title}</span>
                {snippet && <span className="-mt-1 line-clamp-2 min-w-0 text-xs text-text-muted [overflow-wrap:anywhere]">{snippet}</span>}
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 empty:hidden">
                  <TaskChips card={item.card} />
                  {tab === 'all' && tabs.length > 1 && <span className="min-w-0 truncate font-mono text-[10px] uppercase tracking-wider text-text-muted">{item.column.title}</span>}
                  <CardPeople card={item.card} showAssignees={showAssignees} />
                  <QueueActions {...movesFor(item)} />
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Sheet>
  )
}
