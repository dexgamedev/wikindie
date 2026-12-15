/** Wall-clock due date helpers (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`). */

export function parseDueAt(dueAt?: string): { date: Date; hasTime: boolean } | null {
  if (!dueAt) return null
  const [datePart, timePart] = dueAt.split('T')
  const [y, m, d] = datePart.split('-').map(Number)
  if (!y || !m || !d) return null
  if (timePart) {
    const [hh, mm] = timePart.split(':').map(Number)
    const date = new Date(y, m - 1, d, hh || 0, mm || 0)
    return Number.isNaN(date.getTime()) ? null : { date, hasTime: true }
  }
  const date = new Date(y, m - 1, d, 23, 59, 59, 999)
  return Number.isNaN(date.getTime()) ? null : { date, hasTime: false }
}

export function splitDueAt(dueAt?: string): { date: string; time: string } {
  if (!dueAt) return { date: '', time: '' }
  const [date, time = ''] = dueAt.split('T')
  return { date, time: time.slice(0, 5) }
}

export function joinDueAt(date: string, time: string): string | undefined {
  if (!date) return undefined
  return time ? `${date}T${time.slice(0, 5)}` : date
}

export function addDaysLocal(days: number): string {
  const date = new Date()
  date.setDate(date.getDate() + days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export const dueQuickPicks = [
  { value: 'today', label: 'Today', days: 0 },
  { value: 'tomorrow', label: 'Tomorrow', days: 1 },
  { value: 'in-3-days', label: 'In 3 Days', days: 3 },
  { value: 'in-1-week', label: 'In 1 Week', days: 7 },
  { value: 'in-2-weeks', label: 'In 2 Weeks', days: 14 },
  { value: 'in-1-month', label: 'In 1 Month', days: 31 },
  { value: 'in-2-months', label: 'In 2 Months', days: 62 },
  { value: 'in-1-year', label: 'In 1 Year', days: 365 },
] as const

export type DueTone = 'overdue' | 'today' | 'future'

export function describeDueAt(dueAt?: string): { label: string; full: string; tone: DueTone } | null {
  const parsed = parseDueAt(dueAt)
  if (!parsed) return null
  const { date, hasTime } = parsed
  const now = new Date()
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const isOverdue = hasTime ? date.getTime() < now.getTime() : date.getTime() < now.getTime() && !isToday
  const tone: DueTone = isOverdue ? 'overdue' : isToday ? 'today' : 'future'
  const showYear = date.getFullYear() !== now.getFullYear()
  const dayLabel = isToday
    ? 'Today'
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(showYear ? { year: 'numeric' } : {}) })
  const timeLabel = hasTime ? date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''
  const label = timeLabel ? `${dayLabel}, ${timeLabel}` : dayLabel
  const full = date.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(hasTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  })
  return { label, full, tone }
}
