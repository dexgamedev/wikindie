import { Bug, Check, ChevronDown, ChevronRight, CornerDownLeft, MessageSquare, Play, Plus, Search } from 'lucide-react'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type { CardType, KanbanBoard, KanbanCard, KanbanColumn } from '../../lib/api'
import { cardTypeOptions } from '../../lib/cardType'
import { isDoneColumn } from '../../lib/kanban'
import { priorityColor, priorityLabel } from '../../lib/priority'
import { formatShortAge } from '../layout/NeedsYouBanner'
import { AgentBadge, cardAgentName } from '../ui/AgentBadge'
import { CardTypeIcon } from '../ui/CardTypeIcon'
import { SelectMenu } from '../ui/SelectMenu'

export interface IndexedCard {
  card: KanbanCard
  cardIndex: number
  column: KanbanColumn
  columnIndex: number
}

const versionLabelPattern = /^v\d+(?:\.\d+)*$/i

function parseVersionParts(label: string) {
  return label
    .replace(/^v/i, '')
    .split('.')
    .map((part) => Number(part) || 0)
}

function compareVersionLabelsDesc(a: string, b: string) {
  const pa = parseVersionParts(a)
  const pb = parseVersionParts(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0)
    if (diff !== 0) return diff
  }
  return a.localeCompare(b)
}

function cardTimestamp(card: KanbanCard) {
  if (card.completedAt) return card.completedAt
  if (card.comments?.length) {
    let latest = ''
    let latestMs = 0
    for (const comment of card.comments) {
      const value = comment.updatedAt ?? comment.createdAt
      const ms = Date.parse(value)
      if (!Number.isNaN(ms) && ms > latestMs) {
        latestMs = ms
        latest = value
      }
    }
    if (latest) return latest
  }
  return undefined
}

// Markdown to one plain line: drops images, keeps link text, strips syntax characters.
function plainText(markdown: string) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+\.|>|#{1,6})\s+/gm, '')
    .replace(/[`*_~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function cardShippedSnippet(card: KanbanCard) {
  if (card.summary?.trim()) return card.summary.trim()
  const comments = card.comments ?? []
  if (!comments.length) return ''
  const last = comments[comments.length - 1]?.body ?? ''
  return plainText(last.split(/\r?\n/).find((line) => line.trim()) ?? '')
}

function releaseLabelForCard(card: KanbanCard) {
  const versionTags = (card.labels ?? []).filter((label) => versionLabelPattern.test(label))
  if (!versionTags.length) return null
  versionTags.sort(compareVersionLabelsDesc)
  return versionTags[0]
}

function dateBucketForIso(iso?: string): 'Today' | 'Yesterday' | 'This week' | 'Earlier' {
  if (!iso) return 'Earlier'
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return 'Earlier'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86_400_000
  const startOfWeek = startOfToday - 6 * 86_400_000
  if (time >= startOfToday) return 'Today'
  if (time >= startOfYesterday) return 'Yesterday'
  if (time >= startOfWeek) return 'This week'
  return 'Earlier'
}

const cardKey = (item: IndexedCard) => item.card.uid ?? item.card.id ?? `${item.columnIndex}:${item.cardIndex}`

const sectionIds = {
  waiting: 'board-needs-you',
  working: 'board-working',
  queued: 'board-queued',
  shipped: 'board-shipped',
} as const

const scrollToSection = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

const actionButton = 'inline-flex items-center gap-1 rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 text-[11px] font-semibold text-text transition hover:border-text hover:bg-text hover:text-content'
const shipButton = 'inline-flex items-center gap-1 rounded-full border-[1.5px] border-success/60 bg-card px-2.5 py-0.5 text-[11px] font-semibold text-success transition hover:border-success hover:bg-success hover:text-content'

export function SimpleBoardView({
  board,
  filterPill,
  filterBar,
  filtered,
  visibleColumns,
  editable,
  onOpenCard,
  onMove,
  onQuickAdd,
  onReplyWaiting,
  onDismissWaiting,
}: {
  board: KanbanBoard
  filterPill: ReactNode
  filterBar: ReactNode
  filtered: boolean
  visibleColumns: Array<{ column: KanbanColumn; columnIndex: number; cards: Array<{ card: KanbanCard; cardIndex: number }> }>
  editable: boolean
  onOpenCard: (target: { columnIndex: number; cardIndex: number }) => void
  onMove: (fromColumn: number, fromCard: number, toColumn: number) => void
  onQuickAdd: (title: string, type: CardType, columnIndex: number) => void
  onReplyWaiting: (target: IndexedCard, body: string) => Promise<void>
  onDismissWaiting: (target: IndexedCard) => void
}) {
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<CardType>('task')
  const [targetColumn, setTargetColumn] = useState<number | null>(null)
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null)
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [replyBusyKey, setReplyBusyKey] = useState<string | null>(null)

  const [shippedOpen, setShippedOpen] = useState(false)
  const [shippedGroupBy, setShippedGroupBy] = useState<'release' | 'date'>('release')
  const [shippedQuery, setShippedQuery] = useState('')
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})

  const inProgressColumnIndex = useMemo(
    () => board.columns.findIndex((column) => column.status === 'in_progress'),
    [board.columns],
  )
  const doneColumnIndex = useMemo(
    () => board.columns.findIndex((column) => isDoneColumn(column)),
    [board.columns],
  )
  const defaultAddColumnIndex = useMemo(() => {
    const nextIdx = board.columns.findIndex((column) => column.status === 'next')
    if (nextIdx >= 0) return nextIdx
    const backlogIdx = board.columns.findIndex((column) => column.status === 'backlog')
    if (backlogIdx >= 0) return backlogIdx
    const firstActive = board.columns.findIndex((column) => !isDoneColumn(column))
    return firstActive >= 0 ? firstActive : 0
  }, [board.columns])
  // Queue targets come from the board, not the filtered view, so an empty Backlog can still receive tasks.
  const queueTargets = useMemo(() => {
    const all = board.columns.map((column, index) => ({ column, index })).filter(({ column }) => !isDoneColumn(column))
    const queues = all.filter(({ column }) => column.status !== 'in_progress')
    return queues.length ? queues : all
  }, [board.columns])
  const addColumnIndex = targetColumn !== null && queueTargets.some(({ index }) => index === targetColumn) ? targetColumn : defaultAddColumnIndex

  const { waitingCards, workingCards, queuedSections, shippedCards, shippedTodayCount } = useMemo(() => {
    const waiting: IndexedCard[] = []
    const working: IndexedCard[] = []
    const queued: Array<{ column: KanbanColumn; columnIndex: number; items: IndexedCard[] }> = []
    const shipped: IndexedCard[] = []

    for (const { column, columnIndex, cards } of visibleColumns) {
      if (isDoneColumn(column)) {
        for (const { card, cardIndex } of cards) {
          shipped.push({ card, cardIndex, column, columnIndex })
        }
        continue
      }

      const queuedForColumn: IndexedCard[] = []
      for (const { card, cardIndex } of cards) {
        const entry: IndexedCard = { card, cardIndex, column, columnIndex }
        if (card.waiting) {
          waiting.push(entry)
        } else if (column.status === 'in_progress') {
          working.push(entry)
        } else {
          queuedForColumn.push(entry)
        }
      }

      if (queuedForColumn.length > 0) {
        queued.push({ column, columnIndex, items: queuedForColumn })
      }
    }

    waiting.sort((a, b) => Date.parse(b.card.waiting?.at ?? '') - Date.parse(a.card.waiting?.at ?? ''))
    // Next Up leads, Backlog trails, custom queues keep board order in between (sort is stable).
    const queueRank = (column: KanbanColumn) => (column.status === 'next' ? 0 : column.status === 'backlog' ? 2 : 1)
    queued.sort((a, b) => queueRank(a.column) - queueRank(b.column))
    const todayCount = shipped.filter((item) => dateBucketForIso(cardTimestamp(item.card)) === 'Today').length

    return {
      waitingCards: waiting,
      workingCards: working,
      queuedSections: queued,
      shippedCards: shipped,
      shippedTodayCount: todayCount,
    }
  }, [visibleColumns])

  const filteredShipped = useMemo(() => {
    const query = shippedQuery.trim().toLowerCase()
    if (!query) return shippedCards
    return shippedCards.filter(({ card }) => {
      const haystack = `${card.id ?? ''} ${card.title} ${card.summary ?? ''} ${(card.labels ?? []).join(' ')}`.toLowerCase()
      return haystack.includes(query)
    })
  }, [shippedCards, shippedQuery])

  const shippedGroups = useMemo(() => {
    if (shippedGroupBy === 'date') {
      const order: Array<'Today' | 'Yesterday' | 'This week' | 'Earlier'> = ['Today', 'Yesterday', 'This week', 'Earlier']
      const map = new Map<string, IndexedCard[]>()
      for (const item of filteredShipped) {
        const bucket = dateBucketForIso(cardTimestamp(item.card))
        const list = map.get(bucket)
        if (list) list.push(item)
        else map.set(bucket, [item])
      }
      return order
        .filter((key) => map.has(key))
        .map((key) => ({
          key: `date:${key}`,
          label: key,
          items: map.get(key)!,
          defaultOpen: key !== 'Earlier',
        }))
    }

    const byRelease = new Map<string, IndexedCard[]>()
    const unreleased: IndexedCard[] = []
    for (const item of filteredShipped) {
      const release = releaseLabelForCard(item.card)
      if (!release) {
        unreleased.push(item)
      } else {
        const list = byRelease.get(release)
        if (list) list.push(item)
        else byRelease.set(release, [item])
      }
    }

    const sortedReleases = [...byRelease.keys()].sort(compareVersionLabelsDesc)
    const groups: Array<{ key: string; label: string; items: IndexedCard[]; defaultOpen: boolean }> = []
    if (unreleased.length > 0) {
      groups.push({ key: 'release:unreleased', label: 'Unreleased', items: unreleased, defaultOpen: true })
    }
    sortedReleases.forEach((release, index) => {
      groups.push({
        key: `release:${release}`,
        label: release,
        items: byRelease.get(release)!,
        defaultOpen: unreleased.length === 0 && index === 0,
      })
    })
    return groups
  }, [filteredShipped, shippedGroupBy])

  const submitQuickAdd = (event: FormEvent) => {
    event.preventDefault()
    if (!editable) return
    const clean = newTitle.trim()
    if (!clean) return
    onQuickAdd(clean, newType, addColumnIndex)
    setNewTitle('')
    setNewType('task')
  }

  const submitReply = async (item: IndexedCard) => {
    const key = cardKey(item)
    const body = (replyDrafts[key] ?? '').trim()
    if (!body || !editable) return
    setReplyBusyKey(key)
    try {
      await onReplyWaiting(item, body)
      setReplyDrafts((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    } finally {
      setReplyBusyKey(null)
    }
  }

  const isGroupOpen = (group: { key: string; defaultOpen: boolean }) => {
    if (shippedQuery.trim()) return true
    if (group.key in expandedGroups) return expandedGroups[group.key]
    return group.defaultOpen
  }

  const toggleGroup = (key: string, currentOpen: boolean) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !currentOpen }))
  }

  const totalQueued = queuedSections.reduce((sum, section) => sum + section.items.length, 0)

  const activeAgents = useMemo(() => {
    const counts = new Map<string, { name: string; working: number; waiting: number }>()
    for (const item of workingCards) {
      const name = cardAgentName(item.card, 'active')
      if (!name) continue
      const key = name.toLowerCase()
      const current = counts.get(key) ?? { name, working: 0, waiting: 0 }
      current.working += 1
      counts.set(key, current)
    }
    for (const item of waitingCards) {
      const name = cardAgentName(item.card, 'waiting')
      if (!name) continue
      const key = name.toLowerCase()
      const current = counts.get(key) ?? { name, working: 0, waiting: 0 }
      current.waiting += 1
      counts.set(key, current)
    }
    return [...counts.values()].sort((a, b) => (b.working + b.waiting) - (a.working + a.waiting) || a.name.localeCompare(b.name))
  }, [waitingCards, workingCards])

  const matchesSelectedAgent = (item: IndexedCard, mode: 'active' | 'waiting' | 'any') => {
    if (!selectedAgent) return true
    const name = cardAgentName(item.card, mode)
    return Boolean(name && name.toLowerCase() === selectedAgent.toLowerCase())
  }

  const shownWaitingCards = selectedAgent ? waitingCards.filter((item) => matchesSelectedAgent(item, 'waiting')) : waitingCards
  const shownWorkingCards = selectedAgent ? workingCards.filter((item) => matchesSelectedAgent(item, 'active')) : workingCards

  const open = (item: IndexedCard) => () => onOpenCard({ columnIndex: item.columnIndex, cardIndex: item.cardIndex })

  const queuedActions = (item: IndexedCard) => editable && (
    <>
      {inProgressColumnIndex >= 0 && inProgressColumnIndex !== item.columnIndex && (
        <button className={actionButton} onClick={() => onMove(item.columnIndex, item.cardIndex, inProgressColumnIndex)} title="Start task" type="button">
          <Play size={11} /> Start
        </button>
      )}
      {doneColumnIndex >= 0 && (
        <button className={shipButton} onClick={() => onMove(item.columnIndex, item.cardIndex, doneColumnIndex)} title="Mark shipped" type="button">
          <Check size={12} /> Ship
        </button>
      )}
    </>
  )

  return (
    <div className="@container w-full space-y-8 pb-16">
      {/* Command strip: counters plus the always-ready composer */}
      <section className="grid gap-4 rounded-3xl border-[1.5px] border-edge bg-card p-3 shadow-hard sm:p-4 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @5xl:items-stretch">
        <div className="grid grid-cols-2 gap-2 @lg:grid-cols-4">
          <StatTile
            dot="bg-accent"
            tone={waitingCards.length > 0 ? 'amber' : undefined}
            label="Needs you"
            onClick={() => scrollToSection(sectionIds.waiting)}
            value={waitingCards.length}
          />
          <StatTile
            dot="bg-success"
            label="Working"
            live={workingCards.length > 0}
            tone={workingCards.length > 0 ? 'sage' : undefined}
            onClick={() => scrollToSection(sectionIds.working)}
            value={workingCards.length}
          />
          <StatTile dot="bg-info" label="Queued" onClick={() => scrollToSection(sectionIds.queued)} value={totalQueued} />
          <StatTile
            dot="bg-text-muted"
            label="Shipped"
            note={shippedTodayCount > 0 ? `+${shippedTodayCount} today` : undefined}
            onClick={() => {
              setShippedOpen(true)
              window.setTimeout(() => scrollToSection(sectionIds.shipped), 0)
            }}
            value={shippedCards.length}
          />
        </div>

        {editable ? (
          <form className="flex min-w-0 flex-col justify-between gap-2" onSubmit={submitQuickAdd}>
            <div className="flex min-w-0 items-stretch overflow-hidden rounded-full border-[1.5px] border-edge bg-input p-1 transition focus-within:border-accent focus-within:shadow-[0_0_0_4px_var(--color-accent-soft)]">
              <span className="grid w-8 shrink-0 place-items-center text-text-muted">
                <Plus size={16} />
              </span>
              <input
                aria-label="New task title"
                className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-text outline-none placeholder:text-text-muted"
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder={newType === 'bug' ? 'Add bug...' : 'Add task or bug...'}
                value={newTitle}
              />
              <button
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-text px-4 text-xs font-bold text-content transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!newTitle.trim()}
                type="submit"
              >
                Add <CornerDownLeft size={12} />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <div className="inline-flex gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5" role="group" aria-label="Type">
                {cardTypeOptions.map((option) => (
                  <button
                    key={option.value}
                    aria-pressed={newType === option.value}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold transition ${newType === option.value ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`}
                    onClick={() => setNewType(option.value)}
                    type="button"
                  >
                    <CardTypeIcon className={`size-3.5 ${newType === option.value ? '!text-content' : ''}`} type={option.value} />
                    {option.label}
                  </button>
                ))}
              </div>
              {queueTargets.length > 1 ? (
                <div className="inline-flex min-w-0 items-center gap-1.5">
                  <span>Into</span>
                  <SelectMenu
                    ariaLabel="Target column"
                    onChange={(value) => setTargetColumn(Number(value))}
                    options={queueTargets.map(({ column, index }) => ({ value: String(index), label: column.title }))}
                    value={String(addColumnIndex)}
                  />
                </div>
              ) : board.columns[addColumnIndex] ? (
                <span>Into <span className="font-semibold text-text">{board.columns[addColumnIndex].title}</span></span>
              ) : null}
              <span className="ml-auto">{filterPill}</span>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
            <span>Read only. You can open tasks but not change them.</span>
            {filterPill}
          </div>
        )}
        {activeAgents.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-dashed border-border pt-3 @5xl:col-span-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-text-muted">Active agents</span>
            {activeAgents.map((entry) => {
              const active = selectedAgent?.toLowerCase() === entry.name.toLowerCase()
              const total = entry.working + entry.waiting
              return (
                <button
                  key={entry.name}
                  className={`inline-flex items-center gap-1.5 rounded-full transition ${active ? 'ring-2 ring-accent ring-offset-2 ring-offset-card' : 'hover:opacity-90'}`}
                  onClick={() => setSelectedAgent((current) => (current?.toLowerCase() === entry.name.toLowerCase() ? null : entry.name))}
                  title={active ? 'Clear agent filter' : `Filter active work by ${entry.name}`}
                  type="button"
                >
                  <AgentBadge live={entry.working > 0} name={`${entry.name} · ${total}`} />
                </button>
              )
            })}
            {selectedAgent && (
              <button
                className="rounded-full px-2 py-0.5 text-xs font-semibold text-text-muted transition hover:bg-surface-hover hover:text-text"
                onClick={() => setSelectedAgent(null)}
                type="button"
              >
                Show all
              </button>
            )}
          </div>
        )}
        {filterBar && <div className="min-w-0 @5xl:col-span-2">{filterBar}</div>}
      </section>

      {/* Needs you: agent questions, shown only when there are some */}
      {shownWaitingCards.length > 0 && (
        <section id={sectionIds.waiting} className="scroll-mt-4">
          <SectionLabel count={shownWaitingCards.length} dot="bg-accent" label="Needs you" tone="accent" />
          <div className="grid grid-cols-1 gap-4 @4xl:grid-cols-2">
            {shownWaitingCards.map((item) => {
              const key = cardKey(item)
              const draft = replyDrafts[key] ?? ''
              const busy = replyBusyKey === key
              const waitingAgent = cardAgentName(item.card, 'waiting')
              return (
                <article key={key} className="flex min-w-0 flex-col overflow-hidden rounded-3xl border-[1.5px] border-note-amber-edge bg-note-amber shadow-hard transition hover:-translate-y-0.5">
                  <header className="flex items-center justify-between gap-2 px-4 pt-3 text-[11px] font-bold uppercase tracking-wider text-accent">
                    <span className="flex min-w-0 items-center gap-2">
                      <span>Question</span>
                      {waitingAgent && <AgentBadge compact name={waitingAgent} />}
                    </span>
                    <span className="shrink-0 font-mono normal-case">{formatShortAge(item.card.waiting?.at)}</span>
                  </header>
                  <div className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-2.5">
                    <button className="min-w-0 text-left text-sm text-text-muted hover:text-text-heading" onClick={open(item)} type="button">
                      {item.card.id && <span className="mr-2 font-mono text-xs font-medium text-accent">{item.card.id}</span>}
                      <span className="break-words font-medium underline-offset-2 hover:underline">{item.card.title}</span>
                    </button>
                    <p className="break-words font-display text-base font-semibold leading-snug text-text-heading">
                      {item.card.waiting?.question}
                    </p>
                  </div>
                  {editable && (
                    <form
                      className="flex flex-wrap items-stretch gap-2 px-4 pb-3.5"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void submitReply(item)
                      }}
                    >
                      <input
                        aria-label="Answer"
                        className="min-w-0 flex-1 basis-48 rounded-full border-[1.5px] border-note-amber-edge bg-input px-3.5 py-1.5 text-sm text-text outline-none placeholder:text-text-muted focus:border-accent"
                        disabled={busy}
                        onChange={(event) => setReplyDrafts((prev) => ({ ...prev, [key]: event.target.value }))}
                        placeholder="Write answer..."
                        value={draft}
                      />
                      <button
                        className="shrink-0 rounded-full bg-text px-4 text-xs font-bold text-content transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                        disabled={busy || !draft.trim()}
                        type="submit"
                      >
                        Reply
                      </button>
                      <button
                        className="shrink-0 rounded-full px-3 text-xs font-semibold text-text-muted transition hover:bg-card hover:text-text"
                        disabled={busy}
                        onClick={() => onDismissWaiting(item)}
                        type="button"
                      >
                        Dismiss
                      </button>
                    </form>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      )}

      {/* Working: live tasks, shown only when there are some */}
      {shownWorkingCards.length > 0 && (
        <section id={sectionIds.working} className="scroll-mt-4">
          <SectionLabel count={shownWorkingCards.length} dot="bg-success" label="Working" live />
          <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @6xl:grid-cols-3">
            {shownWorkingCards.map((item) => {
              const activeAgent = cardAgentName(item.card, 'active')
              return (
                <TaskTile
                  key={cardKey(item)}
                  item={item}
                  onOpen={open(item)}
                  tone="sage"
                  top={
                    <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-text-muted">
                      {activeAgent ? (
                        <AgentBadge live name={activeAgent} />
                      ) : (
                        <span className="flex min-w-0 items-center gap-1.5">
                          <LiveDot />
                          <span className="truncate font-semibold text-success">active</span>
                        </span>
                      )}
                      {item.card.startedAt && <span className="shrink-0 tabular-nums">{formatShortAge(item.card.startedAt)}</span>}
                    </div>
                  }
                  actions={editable && doneColumnIndex >= 0 && (
                    <button className={shipButton} onClick={() => onMove(item.columnIndex, item.cardIndex, doneColumnIndex)} title="Mark shipped" type="button">
                      <Check size={12} /> Ship
                    </button>
                  )}
                />
              )
            })}
          </div>
        </section>
      )}

      {/* Queued: every queue column as its own card grid */}
      <section id={sectionIds.queued} className="scroll-mt-4">
        <SectionLabel count={totalQueued} dot="bg-info" label="Queued" />
        {queuedSections.length === 0 ? (
          <p className="rounded-2xl border-2 border-dashed border-edge bg-card px-4 py-6 text-center text-sm text-text-muted">
            {filtered ? 'No queued tasks match the filters.' : waitingCards.length === 0 && workingCards.length === 0 ? 'Nothing queued. Add a task above.' : 'Nothing queued.'}
          </p>
        ) : (
          <div className="space-y-6">
            {queuedSections.map((section) => (
              <div key={`${section.column.id}-${section.columnIndex}`} className="min-w-0">
                {queuedSections.length > 1 && (
                  <h3 className="mb-2.5 inline-flex items-center gap-2 rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 text-[11px] font-semibold text-text">
                    {section.column.title}
                    <span className="font-mono tabular-nums text-text-muted">{section.items.length}</span>
                  </h3>
                )}
                <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4">
                  {section.items.map((item) => (
                    <TaskTile key={cardKey(item)} item={item} onOpen={open(item)} actions={queuedActions(item)} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Shipped: one contained panel, closed by default, grouped by release or date */}
      {shippedCards.length > 0 && (
        <section id={sectionIds.shipped} className="scroll-mt-4 overflow-hidden rounded-3xl border-[1.5px] border-edge bg-note-stone shadow-hard-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <button
              aria-expanded={shippedOpen}
              className="flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wider text-text-heading"
              onClick={() => setShippedOpen((value) => !value)}
              type="button"
            >
              {shippedOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              Shipped
              <span className="font-mono text-xs font-medium tabular-nums text-text-muted">{shippedCards.length}</span>
              {shippedTodayCount > 0 && (
                <span className="rounded-full border border-success/60 px-2 py-px font-mono text-[11px] font-medium normal-case tracking-normal text-success">
                  {shippedTodayCount} today
                </span>
              )}
            </button>

            {shippedOpen && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 rounded-full border-[1.5px] border-edge bg-input px-3 focus-within:border-accent">
                  <Search size={12} className="text-text-muted" />
                  <input
                    aria-label="Filter shipped"
                    className="w-32 bg-transparent py-1 text-xs text-text outline-none placeholder:text-text-muted sm:w-44"
                    onChange={(event) => setShippedQuery(event.target.value)}
                    placeholder="Filter shipped..."
                    value={shippedQuery}
                  />
                </label>
                <div className="inline-flex gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5" role="group" aria-label="Group shipped">
                  {(['release', 'date'] as const).map((mode) => (
                    <button
                      key={mode}
                      aria-pressed={shippedGroupBy === mode}
                      className={`rounded-full px-2.5 py-0.5 font-semibold transition ${shippedGroupBy === mode ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`}
                      onClick={() => setShippedGroupBy(mode)}
                      type="button"
                    >
                      {mode === 'release' ? 'By release' : 'By date'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {shippedOpen && (
            <div className="border-t border-border">
              {shippedGroups.length === 0 ? (
                <p className="px-4 py-4 text-xs text-text-muted">No shipped tasks match.</p>
              ) : (
                shippedGroups.map((group) => {
                  const groupOpen = isGroupOpen(group)
                  return (
                    <div key={group.key} className="border-b border-border last:border-b-0">
                      <button
                        aria-expanded={groupOpen}
                        className="flex w-full items-center gap-2 px-4 py-2 text-left text-xs transition hover:bg-surface-hover"
                        onClick={() => toggleGroup(group.key, groupOpen)}
                        type="button"
                      >
                        {groupOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span className="font-mono font-bold text-text-heading">{group.label}</span>
                        <span className="font-mono tabular-nums text-text-muted">{group.items.length}</span>
                        {!groupOpen && (
                          <span className="min-w-0 flex-1 truncate text-text-muted">
                            {group.items.slice(0, 3).map((item) => item.card.title).join(' · ')}
                          </span>
                        )}
                      </button>

                      {groupOpen && (
                        <ul className="grid grid-cols-1 gap-x-6 px-4 @4xl:grid-cols-2 @7xl:grid-cols-3">
                          {group.items.map((item) => {
                            const snippet = cardShippedSnippet(item.card)
                            const stamp = cardTimestamp(item.card)
                            return (
                              <li key={cardKey(item)} className="min-w-0 border-b border-border/70">
                                <button className="group block w-full min-w-0 py-2 text-left" onClick={open(item)} type="button">
                                  <span className="flex min-w-0 items-center gap-2">
                                    {item.card.id && <span className="shrink-0 font-mono text-[11px] font-medium text-accent">{item.card.id}</span>}
                                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-text group-hover:text-text-heading group-hover:underline">
                                      {item.card.title}
                                    </span>
                                    {cardAgentName(item.card, 'shipped') && (
                                      <AgentBadge compact name={cardAgentName(item.card, 'shipped')!} />
                                    )}
                                    {stamp && (
                                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-muted">
                                        {formatShortAge(stamp)}
                                      </span>
                                    )}
                                  </span>
                                  {snippet && <span className="mt-0.5 block truncate text-xs text-text-muted">{snippet}</span>}
                                </button>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

function LiveDot() {
  return (
    <span className="relative flex size-2 shrink-0">
      <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
      <span className="relative inline-flex size-2 rounded-full bg-success" />
    </span>
  )
}

function StatTile({
  label,
  value,
  dot,
  note,
  tone,
  live,
  onClick,
}: {
  label: string
  value: number
  dot: string
  note?: string
  tone?: 'amber' | 'sage'
  live?: boolean
  onClick: () => void
}) {
  const toneClass = tone === 'amber' ? 'border-note-amber-edge bg-note-amber' : tone === 'sage' ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-surface'
  return (
    <button
      className={`flex min-w-0 flex-col items-start gap-1.5 rounded-2xl border-[1.5px] px-3.5 py-2.5 text-left transition hover:-translate-y-0.5 hover:shadow-hard-sm ${toneClass}`}
      onClick={onClick}
      type="button"
    >
      <span className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${tone === 'amber' ? 'text-accent' : tone === 'sage' ? 'text-success' : 'text-text-muted'}`}>
        {live ? <LiveDot /> : <span className={`size-2 rounded-full ${dot}`} />}
        {label}
      </span>
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-display text-3xl font-extrabold leading-none tabular-nums text-text-heading">{value}</span>
        {note && <span className="whitespace-nowrap font-mono text-[11px] font-medium text-success">{note}</span>}
      </span>
    </button>
  )
}

function SectionLabel({ label, count, dot, live, tone }: { label: string; count: number; dot: string; live?: boolean; tone?: 'accent' }) {
  const toneClass = tone === 'accent' ? 'border-note-amber-edge bg-note-amber' : live ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-card'
  return (
    <h2
      className={`mb-3 inline-flex items-center gap-2 rounded-full border-[1.5px] px-3 py-1 font-display text-xs font-bold uppercase tracking-wider text-text-heading shadow-hard-sm ${toneClass}`}
    >
      {live ? <LiveDot /> : <span className={`size-2 rounded-full ${dot}`} />}
      {label}
      <span className="font-mono font-medium tabular-nums text-text-muted">{count}</span>
    </h2>
  )
}

function TaskTile({
  item,
  onOpen,
  top,
  actions,
  tone,
}: {
  item: IndexedCard
  onOpen: () => void
  top?: ReactNode
  actions?: ReactNode
  tone?: 'sage'
}) {
  const { card } = item
  const labels = (card.labels ?? []).filter((label) => !versionLabelPattern.test(label))
  const snippet = card.description ? plainText(card.description) : ''
  const commentCount = card.comments?.length ?? 0
  const hasFooter = labels.length > 0 || commentCount > 0 || Boolean(actions)

  return (
    <article className={`group relative flex min-w-0 flex-col rounded-2xl border-[1.5px] shadow-hard-sm transition hover:-translate-y-0.5 hover:shadow-hard ${tone === 'sage' ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-note-cream'}`}>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 px-4 py-3">
        {top}
        {(card.id || card.type === 'bug' || card.priority || (!top && card.agent)) && (
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            {card.id && <span className="mr-0.5 font-medium text-accent">{card.id}</span>}
            {!top && card.agent && <AgentBadge compact name={card.agent} />}
            {card.type === 'bug' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-danger/12 px-2 py-px font-semibold text-danger">
                <Bug size={11} /> bug
              </span>
            )}
            {card.priority && (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-px text-text-muted" title={priorityLabel(card.priority)}>
                <span className={`size-1.5 rounded-full ${priorityColor(card.priority)}`} />
                {card.priority}
              </span>
            )}
          </div>
        )}
        {/* Stretched button: the whole tile opens the task, footer actions sit above it. */}
        <button
          className="break-words text-left font-display text-[15px] font-semibold leading-snug text-text-heading outline-none after:absolute after:inset-0 focus-visible:underline"
          onClick={onOpen}
          type="button"
        >
          {card.title}
        </button>
        {snippet && <p className="line-clamp-2 break-words text-xs leading-relaxed text-text-muted">{snippet}</p>}
      </div>
      {hasFooter && (
        <footer className="flex min-h-9 items-center justify-between gap-2 border-t border-dashed border-border px-4 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-text-muted">
            {labels.slice(0, 3).map((label) => <span key={label} className="truncate">#{label}</span>)}
            {labels.length > 3 && <span>+{labels.length - 3}</span>}
            {commentCount > 0 && (
              <span className="inline-flex items-center gap-1" title={`${commentCount} comment${commentCount === 1 ? '' : 's'}`}>
                <MessageSquare size={11} /> {commentCount}
              </span>
            )}
          </div>
          {actions && <div className="relative z-10 flex shrink-0 items-center gap-1.5">{actions}</div>}
        </footer>
      )}
    </article>
  )
}
