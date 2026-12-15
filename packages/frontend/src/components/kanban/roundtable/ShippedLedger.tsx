import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatShortAge } from '../../../lib/age'
import { cardKey, cardShippedSnippet, cardTimestamp, compareVersionLabelsDesc, dateBucketForIso, releaseLabelForCard, type DateBucket, type IndexedCard } from './boardModel'
import { cardOpenProps, CardPeople, openableCard, pillToggle, Sheet, sheetLayout } from './parts'

type Group = { key: string; label: string; items: IndexedCard[]; defaultOpen: boolean }

function groupShipped(items: IndexedCard[], by: 'release' | 'date'): Group[] {
  if (by === 'date') {
    const order: DateBucket[] = ['Today', 'Yesterday', 'This week', 'Earlier']
    return order
      .map((bucket) => ({ key: `date:${bucket}`, label: bucket, items: items.filter((item) => dateBucketForIso(cardTimestamp(item.card)) === bucket), defaultOpen: bucket !== 'Earlier' }))
      .filter((group) => group.items.length > 0)
  }
  const byRelease = new Map<string, IndexedCard[]>()
  const unreleased: IndexedCard[] = []
  for (const item of items) {
    const release = releaseLabelForCard(item.card)
    if (!release) unreleased.push(item)
    else byRelease.set(release, [...(byRelease.get(release) ?? []), item])
  }
  const groups: Group[] = unreleased.length ? [{ key: 'release:unreleased', label: 'Unreleased', items: unreleased, defaultOpen: true }] : []
  // Only the newest group starts open; older releases stay folded to one stub line each.
  ;[...byRelease.keys()].sort(compareVersionLabelsDesc).forEach((release, index) => {
    groups.push({ key: `release:${release}`, label: release, items: byRelease.get(release)!, defaultOpen: !unreleased.length && index === 0 })
  })
  return groups
}

export function ShippedLedger({ shipped, todayCount, showAssignees, onOpen, onClose }: {
  shipped: IndexedCard[]
  showAssignees: boolean
  todayCount: number
  onOpen: (item: IndexedCard) => void
  onClose: () => void
}) {
  const [groupBy, setGroupBy] = useState<'release' | 'date'>('release')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const items = needle
      ? shipped.filter(({ card }) => `${card.id ?? ''} ${card.title} ${card.summary ?? ''} ${(card.labels ?? []).join(' ')}`.toLowerCase().includes(needle))
      : shipped
    return groupShipped(items, groupBy)
  }, [groupBy, query, shipped])

  const isOpen = (group: Group) => (query.trim() ? true : expanded[group.key] ?? group.defaultOpen)
  const layout = sheetLayout(groups.reduce((sum, group) => sum + (isOpen(group) ? group.items.length : 0), 0))

  return (
    <Sheet
      onClose={onClose}
      tone="bg-note-stone"
      width={layout.width}
      count={shipped.length}
      title={
        <>
          Shipped
          {todayCount > 0 && <span className="rounded-full border border-success/60 px-2 py-px font-mono text-[11px] font-medium normal-case tracking-normal text-success">+{todayCount} today</span>}
        </>
      }
      toolbar={
        <>
          <label className="flex items-center gap-1.5 rounded-full border-[1.5px] border-edge bg-input px-3 focus-within:border-accent">
            <Search size={12} className="text-text-muted" />
            <input aria-label="Search shipped" autoFocus className="w-32 bg-transparent py-1 text-xs text-text outline-none placeholder:text-text-muted sm:w-44" onChange={(event) => setQuery(event.target.value)} placeholder="Search shipped..." value={query} />
          </label>
          <div aria-label="Group shipped" className="inline-flex gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5" role="group">
            {(['release', 'date'] as const).map((mode) => (
              <button key={mode} aria-pressed={groupBy === mode} className={pillToggle(groupBy === mode)} onClick={() => setGroupBy(mode)} type="button">
                {mode === 'release' ? 'By release' : 'By date'}
              </button>
            ))}
          </div>
        </>
      }
    >
      {groups.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-text-muted">No shipped tasks match.</p>
      ) : groups.map((group) => {
        const open = isOpen(group)
        return (
          <div key={group.key} className="border-b-[1.5px] border-inline-rule last:border-b-0">
            <button aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs transition hover:bg-surface-hover" onClick={() => setExpanded((prev) => ({ ...prev, [group.key]: !open }))} type="button">
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span className="font-mono font-bold text-text-heading">{group.label}</span>
              <span className="font-mono tabular-nums text-text-muted">{group.items.length}</span>
              {!open && <span className="min-w-0 flex-1 truncate text-text-muted">{group.items.slice(0, 3).map((item) => item.card.title).join(' · ')}</span>}
            </button>
            {open && (
              <ul className={`grid items-start gap-2.5 px-4 pb-4 pt-1 ${layout.grid}`}>
                {group.items.map((item) => {
                  const snippet = cardShippedSnippet(item.card)
                  const stamp = cardTimestamp(item.card)
                  return (
                    <li key={cardKey(item)} className={`flex min-w-0 flex-col gap-2 rounded-2xl border-2 border-edge bg-card p-3 shadow-hard-sm ${openableCard}`} {...cardOpenProps(item.card.title, () => onOpen(item))}>
                      <span className="line-clamp-2 min-w-0 font-display text-sm font-bold leading-snug text-text-heading [overflow-wrap:anywhere]">{item.card.title}</span>
                      {snippet && <span className="-mt-1 line-clamp-2 min-w-0 text-xs text-text-muted [overflow-wrap:anywhere]">{snippet}</span>}
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 font-mono text-[11px] empty:hidden">
                        {item.card.id && <span className="shrink-0 font-semibold text-text-link">{item.card.id}</span>}
                        <CardPeople card={item.card} mode="shipped" showAssignees={showAssignees} />
                        {stamp && <span className="shrink-0 tabular-nums text-text-muted">{formatShortAge(stamp)}</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </Sheet>
  )
}
