import { ArrowDown, ArrowUp, Bug, Play, X } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { KanbanCard } from '../../../lib/api'
import { priorityColor, priorityLabel } from '../../../lib/priority'
import { AgentBadge, cardAgentName } from '../../ui/AgentBadge'
import { AssigneeStack } from '../../ui/AssigneeBadges'
import { DueBadge } from '../../ui/DueBadge'
import { ZoneHeader } from '../../ui/ZoneHeader'

export const actionButton = 'inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 font-mono text-[11px] font-bold text-text transition hover:border-text hover:bg-text hover:text-content'
export const shipButton = 'inline-flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-success/60 bg-card px-2.5 py-0.5 font-mono text-[11px] font-bold text-success transition hover:border-success hover:bg-success hover:text-content'
export const pillToggle = (on: boolean) => `inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold transition ${on ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`

/** Makes a whole card open its task: click anywhere, or Enter/Space while the card itself has focus. */
export const cardOpenProps = (title: string, onOpen: () => void) => ({
  'aria-label': `Open ${title}`,
  tabIndex: 0,
  onClick: onOpen,
  onKeyDown: (event: ReactKeyboardEvent) => {
    // Keys pressed in an inner button or input belong to that control.
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
    event.preventDefault()
    onOpen()
  },
})
export const openableCard = 'cursor-pointer outline-none transition hover:border-accent focus-visible:border-accent'

/** Runs an inner control's action without also opening the card around it. */
export const only = (action: () => void) => (event: ReactMouseEvent) => {
  event.stopPropagation()
  action()
}

/** Sheets hug their content: one column for a couple of cards, three only when there are enough to fill them. */
export function sheetLayout(count: number) {
  if (count <= 2) return { width: 'max-w-2xl', grid: 'grid-cols-1' }
  if (count <= 6) return { width: 'max-w-3xl', grid: 'sm:grid-cols-2' }
  return { width: 'max-w-5xl', grid: 'sm:grid-cols-2 lg:grid-cols-3' }
}

/** Who is on a task: the agent that holds it, then the people assigned to it. */
export function CardPeople({ card, mode = 'active', showAssignees, className = '' }: { card: KanbanCard; mode?: 'active' | 'waiting' | 'shipped'; showAssignees: boolean; className?: string }) {
  const agent = cardAgentName(card, mode)
  const assignees = showAssignees ? card.assignees ?? [] : []
  if (!agent && !assignees.length) return null
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${className}`}>
      {agent && <AgentBadge className="min-w-0" compact name={agent} />}
      <AssigneeStack assignees={assignees} size="size-5" />
    </span>
  )
}

/** Moves a queued card can make. A missing handler means the board has no column for that step. */
export interface QueueMoves {
  onPromote?: () => void
  onStart?: () => void
  onDefer?: () => void
}

export function QueueActions({ onPromote, onStart, onDefer }: QueueMoves) {
  if (!onPromote && !onStart && !onDefer) return null
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {onStart && <button className={actionButton} onClick={only(onStart)} title="Start: move to Active now" type="button"><Play size={11} /> Start</button>}
      {onPromote && <button className={actionButton} onClick={only(onPromote)} title="Next: move to Next Up" type="button"><ArrowUp size={11} /> Next</button>}
      {onDefer && <button className={actionButton} onClick={only(onDefer)} title="Defer: move back to Backlog" type="button"><ArrowDown size={11} /> Defer</button>}
    </span>
  )
}

// ID, bug and priority chips for a task, in one mono row. Renders nothing for a task with none, so it never leaves an empty line.
export function TaskChips({ card, hideDue = false, children }: { card: KanbanCard; hideDue?: boolean; children?: ReactNode }) {
  const showDue = !hideDue && !card.archived && Boolean(card.dueAt)
  if (!card.id && card.type !== 'bug' && !card.priority && !showDue && !children) return null
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-[11px]">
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
      <DueBadge dueAt={card.dueAt} hidden={hideDue || card.archived} />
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
  const ref = useRef<HTMLDivElement>(null)

  // Take focus unless a field inside already has it, and hand it back on close.
  useEffect(() => {
    const previous = document.activeElement
    if (!ref.current?.contains(previous)) ref.current?.focus()
    return () => {
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // A task opened from this sheet sits above it and takes the first Escape.
      if ([...document.querySelectorAll('[aria-modal="true"]')].at(-1) !== ref.current) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div ref={ref} aria-label={typeof title === 'string' ? title : undefined} aria-modal="true" className="fixed inset-0 z-40 grid place-items-center bg-overlay p-3 font-sans text-text outline-none backdrop-blur-[2px] sm:p-6" onMouseDown={(event) => event.target === event.currentTarget && onClose()} role="dialog" tabIndex={-1}>
      <section className={`flex max-h-full w-full ${width} min-w-0 flex-col overflow-hidden rounded-3xl border-[3px] border-hero-edge shadow-hard-lg ${tone}`}>
        <ZoneHeader className="flex-wrap gap-y-2 px-4 py-2.5" count={count} dot="bg-accent" title={title}>
          {toolbar && <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs max-sm:order-last max-sm:w-full">{toolbar}</div>}
          <button aria-label="Close" className="ml-auto grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] border-edge bg-card text-text-muted transition hover:text-text-heading" onClick={onClose} type="button">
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
