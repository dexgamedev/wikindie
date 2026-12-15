import { Bug, X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { KanbanCard } from '../../../lib/api'
import { priorityColor, priorityLabel } from '../../../lib/priority'
import { ZoneHeader } from '../../ui/ZoneHeader'

export const actionButton = 'inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 text-[11px] font-semibold text-text transition hover:border-text hover:bg-text hover:text-content'
export const shipButton = 'inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-success/60 bg-card px-2.5 py-0.5 text-[11px] font-semibold text-success transition hover:border-success hover:bg-success hover:text-content'
export const pillToggle = (on: boolean) => `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold transition ${on ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`

// ID, bug and priority chips for a task, in one mono row.
export function TaskChips({ card, children }: { card: KanbanCard; children?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 font-mono text-[11px]">
      {card.id && <span className="shrink-0 font-semibold text-text-link">{card.id}</span>}
      {card.type === 'bug' && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-danger/50 bg-danger/12 px-1.5 py-px font-bold text-danger">
          <Bug size={10} /> bug
        </span>
      )}
      {card.priority && (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-1.5 py-px text-text-muted" title={priorityLabel(card.priority)}>
          <span className={`size-1.5 rounded-full ${priorityColor(card.priority)}`} />
          {card.priority}
        </span>
      )}
      {children}
    </span>
  )
}

/**
 * Full-window sheet, portaled to body: the board section scales during zoom-out, which would shift `fixed` children.
 * role="dialog" also tells useZoomOutToMap to leave wheel events inside it alone.
 */
export function Sheet({ title, count, tone = 'bg-card', width = 'max-w-5xl', onClose, toolbar, footer, children }: {
  title: ReactNode
  count?: ReactNode
  tone?: string
  width?: string
  onClose: () => void
  toolbar?: ReactNode
  footer?: ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div aria-modal="true" className="fixed inset-0 z-40 grid place-items-center bg-overlay p-3 backdrop-blur-[2px] sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()} role="dialog">
      <section className={`flex max-h-full w-full ${width} min-w-0 flex-col overflow-hidden rounded-3xl border-[3px] border-hero-edge shadow-hard-lg ${tone}`}>
        <ZoneHeader className="flex-wrap gap-y-2 px-4 py-2.5" count={count} dot="bg-accent" title={title}>
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">{toolbar}</div>
          <button aria-label="Close" className="grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] border-edge bg-card text-text-muted transition hover:text-text-heading" onClick={onClose} type="button">
            <X size={15} />
          </button>
        </ZoneHeader>
        <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <footer className="border-t-2 border-header-rule bg-header-band px-4 py-2.5">{footer}</footer>}
      </section>
    </div>,
    document.body,
  )
}
