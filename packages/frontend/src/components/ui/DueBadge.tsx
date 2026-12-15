import { Calendar } from 'lucide-react'
import { describeDueAt, type DueTone } from '../../lib/dueDate'

const toneClass: Record<DueTone, string> = {
  overdue: 'border-danger/60 bg-danger/12 text-danger',
  today: 'border-warning/60 bg-warning/12 text-warning',
  future: 'border-edge/70 bg-surface text-text-muted',
}

/** Compact wall-clock due-date pill. Hidden when archived or in a done/shipped column. */
export function DueBadge({
  dueAt,
  hidden = false,
  className = '',
}: {
  dueAt?: string
  hidden?: boolean
  className?: string
}) {
  if (hidden || !dueAt) return null
  const info = describeDueAt(dueAt)
  if (!info) return null
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px font-mono text-[10.5px] font-semibold ${toneClass[info.tone]} ${className}`}
      title={`Due ${info.full}`}
    >
      <Calendar size={10} className="shrink-0" />
      <span>{info.label}</span>
    </span>
  )
}
