import type { ReactNode } from 'react'

// Underlined container header pieces: `• LABEL ═══════ [count] actions`.
export const zoneBand = 'flex min-w-0 shrink-0 items-center gap-2.5 border-b-2 border-header-rule bg-header-band'
export const zoneTitle = 'flex min-w-0 items-center gap-2 truncate font-display text-[12px] font-extrabold uppercase tracking-[0.08em] text-text-heading'
export const zoneCount = 'shrink-0 rounded-full border-[1.5px] border-header-rule bg-card px-2 py-px font-mono text-[11px] font-bold tabular-nums text-text-heading'

export function ZoneRule() {
  return <span aria-hidden className="h-[2px] min-w-4 flex-1 rounded-full bg-inline-rule" />
}

/** Full-width header band for a die-cut pane. `dot` is a colour class or a custom indicator node. */
export function ZoneHeader({ title, dot, count, className = '', children }: {
  title: ReactNode
  dot?: string | ReactNode
  count?: ReactNode
  className?: string
  children?: ReactNode
}) {
  return (
    <header className={`${zoneBand} ${className}`}>
      {typeof dot === 'string' ? <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} /> : dot}
      <h3 className={zoneTitle}>{typeof title === 'string' ? <span className="min-w-0 truncate">{title}</span> : title}</h3>
      <ZoneRule />
      {count !== undefined && <span className={zoneCount}>{count}</span>}
      {children}
    </header>
  )
}
