import { CornerDownLeft } from 'lucide-react'
import { useEffect, useRef, type FormEvent, type RefObject } from 'react'
import type { CardType, KanbanBoard } from '../../lib/api'
import { cardTypeOptions } from '../../lib/cardType'
import { isDoneColumn } from '../../lib/kanban'
import { ctaButton } from '../ui/Button'
import { CardTypeIcon } from '../ui/CardTypeIcon'
import { SelectMenu } from '../ui/SelectMenu'
import { ZoneHeader } from '../ui/ZoneHeader'
import { pillToggle } from './roundtable/parts'

export interface CaptureDraft {
  title: string
  spec: string
  specOpen: boolean
  type: CardType
  column: number | null
}

export const emptyCapture: CaptureDraft = { title: '', spec: '', specOpen: false, type: 'task', column: null }

/** Columns a new task can land in: every open queue, or any open column on a board with no queue. */
export function captureTargets(board: KanbanBoard) {
  const all = board.columns.map((column, index) => ({ column, index })).filter(({ column }) => !isDoneColumn(column))
  const queues = all.filter(({ column }) => column.status !== 'in_progress')
  return queues.length ? queues : all
}

/**
 * Floating 340px capture slip beside the rail (a bottom sheet on phones). The draft lives in the
 * board, so Esc or a click outside closes the slip and keeps what was typed.
 */
export function CaptureSlip({ anchorRef, board, draft, onChange, onSubmit, onClose }: {
  /** The button that toggles the slip; clicking it is not a click outside. */
  anchorRef: RefObject<HTMLElement | null>
  board: KanbanBoard
  draft: CaptureDraft
  onChange: (draft: CaptureDraft) => void
  onSubmit: (title: string, type: CardType, columnIndex: number, description?: string) => void
  onClose: () => void
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const targets = captureTargets(board)
  const nextUp = targets.find(({ column }) => column.status === 'next')?.index
  const column = draft.column !== null && targets.some(({ index }) => index === draft.column) ? draft.column : nextUp ?? targets[0]?.index ?? 0
  const set = (patch: Partial<CaptureDraft>) => onChange({ ...draft, ...patch })

  useEffect(() => titleRef.current?.focus(), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An open dropdown takes the first Escape.
      if (event.key !== 'Escape' || document.querySelector('[role="listbox"]')) return
      event.preventDefault()
      onClose()
      anchorRef.current?.focus()
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (formRef.current?.contains(target) || anchorRef.current?.contains(target) || target.closest('[role="listbox"]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [anchorRef, onClose])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const title = draft.title.trim()
    if (!title || !board.columns[column]) return
    onSubmit(title, draft.type, column, draft.spec.trim() || undefined)
    onChange({ ...emptyCapture, column: draft.column })
    titleRef.current?.focus()
  }

  return (
    <form
      ref={formRef}
      aria-label="New task"
      className="absolute left-4 top-16 z-30 flex w-[340px] flex-col overflow-hidden rounded-2xl border-[2.5px] border-hero-edge bg-card font-sans text-text shadow-hard-lg max-[899px]:inset-x-3 max-[899px]:bottom-3 max-[899px]:top-auto max-[899px]:w-auto"
      onSubmit={submit}
      role="dialog"
    >
      <ZoneHeader className="px-3.5 py-2" dot="bg-accent" title="New task">
        <kbd className="shrink-0 rounded-full border-[1.5px] border-header-rule bg-card px-1.5 py-px font-mono text-[10px] font-bold text-text-muted">Esc</kbd>
      </ZoneHeader>
      <div className="flex flex-col gap-2.5 p-3">
        <input
          ref={titleRef}
          aria-label="New task title"
          className="w-full rounded-xl border-[1.5px] border-edge bg-input px-3 py-2 font-display text-sm font-semibold text-text outline-none placeholder:font-normal placeholder:text-text-muted focus:border-accent"
          onChange={(event) => set({ title: event.target.value })}
          placeholder={draft.type === 'bug' ? 'Drop a bug...' : 'Drop a task or bug...'}
          value={draft.title}
        />
        {draft.specOpen ? (
          <textarea
            aria-label="Short spec"
            className="block w-full resize-none rounded-xl border-[1.5px] border-edge bg-input px-3 py-2 text-sm text-text outline-none placeholder:text-text-muted focus:border-accent"
            onChange={(event) => set({ spec: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit(event)
            }}
            placeholder="Optional short spec... (Ctrl+Enter adds)"
            rows={3}
            value={draft.spec}
          />
        ) : (
          <button className="self-start rounded-full px-1 text-xs font-semibold text-text-muted transition hover:text-text" onClick={() => set({ specOpen: true })} type="button">
            {draft.spec ? 'Spec ✓' : '+ Optional short spec'}
          </button>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <div aria-label="Type" className="inline-flex shrink-0 gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5" role="group">
            {cardTypeOptions.map((option) => (
              <button key={option.value} aria-pressed={draft.type === option.value} className={pillToggle(draft.type === option.value)} onClick={() => set({ type: option.value })} type="button">
                <CardTypeIcon className={`size-3.5 ${draft.type === option.value ? '!text-content' : ''}`} type={option.value} />
                {option.label}
              </button>
            ))}
          </div>
          {targets.length > 1 && (
            <SelectMenu
              ariaLabel="Into column"
              leading={<span className="text-text-muted">Into</span>}
              onChange={(value) => set({ column: Number(value) })}
              options={targets.map(({ column: target, index }) => ({ value: String(index), label: target.title }))}
              value={String(column)}
            />
          )}
          <button className={`ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1 text-xs ${ctaButton}`} disabled={!draft.title.trim()} type="submit">
            Add <CornerDownLeft size={12} />
          </button>
        </div>
      </div>
    </form>
  )
}
