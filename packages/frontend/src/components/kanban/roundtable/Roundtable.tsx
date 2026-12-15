import { Check, ChevronLeft, ChevronRight, Inbox, Stamp } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import type { KanbanBoard, KanbanCard } from '../../../lib/api'
import { cardTargets, isDoneColumn } from '../../../lib/kanban'
import { formatShortAge } from '../../../lib/age'
import { AgentBadge, cardAgentName } from '../../ui/AgentBadge'
import { AssigneeStack } from '../../ui/AssigneeBadges'
import { ctaButton } from '../../ui/Button'
import { ZoneRule, zoneTitle } from '../../ui/ZoneHeader'
import { cardKey, plainText, splitBoard, type AgentGroup, type IndexedCard, type VisibleColumns } from './boardModel'
import { actionButton, cardOpenProps, CardPeople, only, openableCard, QueueActions, shipButton, TaskChips, type QueueMoves } from './parts'
import { QueueSheet } from './QueueSheet'
import { ShippedLedger } from './ShippedLedger'

/* The Studio Desk stacks (active, next, decks in one scrolling column) below this size; KanbanBoard uses the same query for overflow. */
export const roundtableStackedQuery = '(max-width: 899px), (max-height: 539px)'
/* At this width Backlog and Shipped flank the stage; below it they sit in a row under it. */
const flankQuery = '(min-width: 1180px)'

export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', notify)
      return () => list.removeEventListener('change', notify)
    },
    () => window.matchMedia(query).matches,
  )
}

// Callback ref, so a region that remounts (stacked and back) is observed again.
function useElementSize() {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
  return [setEl, size] as const
}

// Cards hug their content; per-card estimates keep the desk filled without overflowing or scrolling.
const nextCardH = 118
const agentCardH = 128
const compactAgentCardH = 82
const cardGap = 8
const moreButtonH = 40
const fits = (space: number, cardH: number) => Math.floor((space + cardGap) / (cardH + cardGap))

function estimateNextCardH(item: IndexedCard, editable: boolean, showAssignees: boolean) {
  const card = item.card
  const hasTopRow = Boolean(card.id || card.type === 'bug' || card.priority || (!card.archived && card.dueAt) || item.column.status === 'custom')
  const hasPeople = Boolean(cardAgentName(card, 'active')) || (showAssignees && Boolean(card.assignees?.length))
  const hasSecondLine = hasPeople || Boolean(card.description && plainText(card.description))
  // Padding + border + title (+2nd line wrap room when no snippet) + optional chip/snippet/action rows.
  return 46 + (hasTopRow ? 22 : 0) + (hasSecondLine ? 18 : 6) + (editable ? 30 : 0)
}

function fitNextCount(items: IndexedCard[], availableH: number, editable: boolean, showAssignees: boolean) {
  if (!items.length) return 0
  if (availableH <= 0) return Math.min(items.length, 4)
  const heights = items.map((item) => estimateNextCardH(item, editable, showAssignees))
  const totalAll = heights.reduce((sum, h, i) => sum + h + (i > 0 ? cardGap : 0), 0)
  if (totalAll <= availableH) return items.length
  const budget = Math.max(0, availableH - moreButtonH)
  let used = 0
  let count = 0
  for (const h of heights) {
    const nextUsed = used + (count > 0 ? cardGap : 0) + h
    if (count > 0 && nextUsed > budget) break
    used = nextUsed
    count += 1
  }
  return Math.max(1, count)
}

type SheetState = { kind: 'queue'; tab?: string } | { kind: 'shipped' } | null

export function Roundtable({
  board,
  visibleColumns,
  editable,
  stacked,
  filtered,
  showAssignees,
  onOpenCard,
  onMove,
  onReplyWaiting,
  onDismissWaiting,
}: {
  board: KanbanBoard
  visibleColumns: VisibleColumns
  editable: boolean
  stacked: boolean
  filtered: boolean
  showAssignees: boolean
  onOpenCard: (target: { columnIndex: number; cardIndex: number }) => void
  onMove: (fromColumn: number, fromCard: number, toColumn: number) => void
  onReplyWaiting: (target: IndexedCard, body: string) => Promise<void>
  onDismissWaiting: (target: IndexedCard) => void
}) {
  const { waiting, queued, shipped, shippedToday, agentGroups } = useMemo(() => splitBoard(visibleColumns), [visibleColumns])

  // Drafts live here, not in DecisionNote: the spotlight swaps questions as live updates arrive.
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [pickedWaitingKey, setPickedWaitingKey] = useState<string | null>(null)
  const lastWaitingIndex = useRef(0)
  const [seatPage, setSeatPage] = useState(0)
  const [fanOutKey, setFanOutKey] = useState<string | null>(null)
  const [sheet, setSheet] = useState<SheetState>(null)
  const flank = useMediaQuery(flankQuery)

  const canShip = editable && board.columns.some(isDoneColumn)
  const open = (item: IndexedCard) => onOpenCard({ columnIndex: item.columnIndex, cardIndex: item.cardIndex })
  const ship = (item: IndexedCard) => {
    const { ship: target } = cardTargets(board.columns, item.columnIndex)
    if (target !== undefined) onMove(item.columnIndex, item.cardIndex, target)
  }
  const movesFor = (item: IndexedCard): QueueMoves => {
    if (!editable) return {}
    const { promote, start, defer } = cardTargets(board.columns, item.columnIndex)
    const moveTo = (target?: number) => (target === undefined ? undefined : () => onMove(item.columnIndex, item.cardIndex, target))
    return { onPromote: moveTo(promote), onStart: moveTo(start), onDefer: moveTo(defer) }
  }

  // Page questions by card key: a reply removes the card, and the same index then shows the next question.
  let waitingIndex = waiting.findIndex((item) => cardKey(item) === pickedWaitingKey)
  if (waitingIndex < 0) waitingIndex = Math.min(lastWaitingIndex.current, Math.max(0, waiting.length - 1))
  lastWaitingIndex.current = waitingIndex
  const question = waiting[waitingIndex]

  // Agent cards keep their place: known agents stay put, new ones join at the end. Card order reshuffles on every save.
  const seatOrder = useRef<string[]>([])
  const agents = useMemo(() => {
    const byKey = new Map(agentGroups.map((group) => [group.key, group]))
    const order = [...seatOrder.current.filter((key) => byKey.has(key)), ...agentGroups.map((group) => group.key).filter((key) => !seatOrder.current.includes(key))]
    seatOrder.current = order
    return order.map((key) => byKey.get(key)!)
  }, [agentGroups])

  useEffect(() => {
    if (fanOutKey && !agents.some((group) => group.key === fanOutKey)) setFanOutKey(null)
  }, [agents, fanOutKey])

  // Left hero: Next Up plus any custom queue columns. A board with only a Backlog queue surfaces its Backlog instead.
  const backlog = queued.filter((item) => item.column.status === 'backlog')
  const hasFrontColumn = board.columns.some((column) => !isDoneColumn(column) && column.status !== 'in_progress' && column.status !== 'backlog')
  const heroItems = hasFrontColumn ? queued.filter((item) => item.column.status !== 'backlog') : backlog
  const hasBacklogColumn = board.columns.some((column) => column.status === 'backlog')

  // Capacity from the measured regions, so a wrapping bar or a DecisionNote never pushes the dock off-screen.
  const [nextRegionRef, nextRegion] = useElementSize()
  const [agentRegionRef, agentRegion] = useElementSize()
  const nextCap = stacked ? 6 : fitNextCount(heroItems, nextRegion.h, editable, showAssignees)
  const agentCols = stacked ? 1 : agentRegion.w >= 560 ? 2 : 1
  // Too short for one full agent card (small window plus a DecisionNote): fall back to one-line cards.
  const compactAgents = !stacked && agentRegion.h > 0 && fits(agentRegion.h, agentCardH) === 0
  const perPage = stacked ? Math.max(1, agents.length) : Math.max(1, fits(agentRegion.h, compactAgents ? compactAgentCardH : agentCardH)) * agentCols
  const seatPages = Math.max(1, Math.ceil(agents.length / perPage))
  const page = Math.min(seatPage, seatPages - 1)
  const pageAgents = agents.slice(page * perPage, page * perPage + perPage)
  // A lone agent keeps the first column of the 2-column grid, so it stays card-sized on wide screens.
  const gridCols = stacked ? undefined : agentCols

  const workingCount = agentGroups.reduce((sum, group) => sum + group.items.length, 0)
  const openQueue = (tab?: string) => setSheet({ kind: 'queue', tab })

  /* ---------- Right hero: Active now ---------- */

  const decision = question && (
    <DecisionNote
      key="question"
      count={waiting.length}
      draft={replyDrafts[cardKey(question)] ?? ''}
      editable={editable}
      index={waitingIndex}
      item={question}
      showAssignees={showAssignees}
      onDismiss={() => onDismissWaiting(question)}
      onDraft={(value) => setReplyDrafts((prev) => ({ ...prev, [cardKey(question)]: value }))}
      onOpen={() => open(question)}
      onPage={(step) => setPickedWaitingKey(cardKey(waiting[(waitingIndex + step + waiting.length) % waiting.length]))}
      onReply={async (body) => {
        const key = cardKey(question)
        await onReplyWaiting(question, body)
        setReplyDrafts(({ [key]: _done, ...rest }) => rest)
      }}
    />
  )

  // One agent and no question: center its card so the pane looks composed, not half-empty.
  const loneAgent = !stacked && !question && pageAgents.length === 1 && agents.length === 1

  const activeHero = (
    <section aria-label="Active" className={`flex min-w-0 flex-col gap-3 ${stacked ? '' : 'min-h-0 pl-6'}`}>
      <header className="flex shrink-0 items-center gap-2.5 border-b border-border/80 pb-2">
        <span className="relative flex size-2 shrink-0">
          {workingCount > 0 && <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />}
          <span className={`relative inline-flex size-2 rounded-full ${workingCount > 0 ? 'bg-success' : 'bg-text-muted/50'}`} />
        </span>
        <h3 className={zoneTitle}>Active</h3>
        <ZoneRule />
        {agents.length > 1 && (
          <span className="hidden min-w-0 items-center gap-1 overflow-hidden sm:flex">
            {agents.slice(0, 4).map((group) => <AgentBadge key={group.key} className="min-w-0 shrink" compact name={group.name} />)}
            {agents.length > 4 && <span className="shrink-0 font-mono text-[10px] text-text-muted">+{agents.length - 4}</span>}
          </span>
        )}
        <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-text-muted">
          {workingCount} working{waiting.length > 0 && <span className="text-accent"> · {waiting.length} waiting</span>}
        </span>
        {seatPages > 1 && (
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border-[1.5px] border-edge bg-card px-0.5 font-mono text-[11px] text-text-muted">
            <button aria-label="Previous agents" className="grid size-6 place-items-center rounded-full hover:bg-surface-hover hover:text-text" onClick={() => setSeatPage((page - 1 + seatPages) % seatPages)} type="button"><ChevronLeft size={13} /></button>
            <span className="tabular-nums">{page + 1} / {seatPages}</span>
            <button aria-label="Next agents" className="grid size-6 place-items-center rounded-full hover:bg-surface-hover hover:text-text" onClick={() => setSeatPage((page + 1) % seatPages)} type="button"><ChevronRight size={13} /></button>
          </span>
        )}
      </header>
      <div className={`flex min-w-0 flex-col gap-3 ${stacked ? '' : 'min-h-0 flex-1'}`}>
        {decision}
        <div ref={stacked ? undefined : agentRegionRef} className={stacked ? 'min-w-0' : 'min-h-0 min-w-0 flex-1'}>
          {loneAgent ? (
            <div className="flex h-full items-start justify-start pt-1">
              <div className="w-fit min-w-[270px] max-w-[min(420px,100%)]">
                <AgentCard
                  alignRight={false}
                  compact={compactAgents}
                  editable={canShip}
                  showAssignees={showAssignees}
                  fanOut={fanOutKey === pageAgents[0].key}
                  group={pageAgents[0]}
                  onFanOut={(on) => setFanOutKey(on ? pageAgents[0].key : null)}
                  onOpen={open}
                  onShip={ship}
                />
              </div>
            </div>
          ) : pageAgents.length > 0 ? (
            <div className={`grid content-start items-start gap-3 ${stacked ? 'sm:grid-cols-2' : ''}`} style={gridCols ? { gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` } : undefined}>
              {pageAgents.map((group, index) => (
                <AgentCard
                  key={group.key}
                  alignRight={gridCols ? index % gridCols === gridCols - 1 && gridCols > 1 : false}
                  compact={compactAgents}
                  editable={canShip}
                  showAssignees={showAssignees}
                  fanOut={fanOutKey === group.key}
                  group={group}
                  onFanOut={(on) => setFanOutKey(on ? group.key : null)}
                  onOpen={open}
                  onShip={ship}
                />
              ))}
            </div>
          ) : !question && (
            <div className="grid min-h-24 place-items-center rounded-2xl border-[1.5px] border-dashed border-border/80 px-4 py-6 text-center">
              <p className="max-w-sm text-sm text-text-muted [overflow-wrap:anywhere]">
                {filtered ? 'Nothing active matches the filters.' : 'Nothing active right now. Start a card from Next up or let an agent claim one.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  )

  /* ---------- Left hero: Next Up ---------- */

  const heroShown = heroItems.slice(0, nextCap)
  const heroMore = heroItems.length - heroShown.length
  const heroTab = !hasFrontColumn ? 'backlog' : heroItems.some((item) => item.column.status === 'next') ? 'next' : heroItems[0]?.column.title
  const nextHero = (
    <section aria-label="Next up" className={`relative flex min-w-0 flex-col gap-3 ${stacked ? '' : 'min-h-0 pr-6'}`}>
      <header className="flex shrink-0 items-center gap-2.5 border-b border-border/80 pb-2">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-info" />
        <h3 className={zoneTitle}>Next up</h3>
        <ZoneRule />
        {!hasFrontColumn && heroItems.length > 0 && <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-text-muted">Backlog</span>}
        <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-text-muted">{heroItems.length}</span>
      </header>
      <div ref={stacked ? undefined : nextRegionRef} className={`flex min-w-0 flex-col gap-2 ${stacked ? '' : 'min-h-0 flex-1'}`}>
        {heroShown.length > 0 ? (
          <ul className="grid min-w-0 content-start gap-2">
            {heroShown.map((item) => (
              <NextCard key={cardKey(item)} item={item} moves={movesFor(item)} onOpen={() => open(item)} showAssignees={showAssignees} />
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-2xl border-[1.5px] border-dashed border-border/80 px-3.5 py-3.5">
            <p className="text-sm text-text-muted">{filtered ? 'No next targets match the filters.' : 'No next targets.'}</p>
            {backlog.length > 0 && hasFrontColumn && (
              <button className={actionButton} onClick={() => openQueue('backlog')} type="button"><Inbox size={11} /> Pull from Backlog</button>
            )}
          </div>
        )}
        {heroMore > 0 && (
          <button className="shrink-0 self-stretch rounded-full border-2 border-edge bg-card px-3 py-1.5 text-xs font-bold text-text-heading shadow-hard-sm transition hover:border-accent" onClick={() => openQueue(heroTab)} type="button">
            +{heroMore} more in {hasFrontColumn ? 'Next Up' : 'Backlog'} ▸
          </button>
        )}
      </div>
    </section>
  )

  /* ---------- Backlog and Shipped decks ---------- */

  const deckItems = hasBacklogColumn ? backlog : queued
  const backlogDeck = (row: boolean) => (
    <Deck
      count={deckItems.length}
      icon={<Inbox className="shrink-0 text-info" size={14} />}
      label={hasBacklogColumn ? 'Backlog' : 'Queued'}
      onOpen={() => openQueue(hasBacklogColumn ? 'backlog' : undefined)}
      row={row}
      sub="queued"
    />
  )
  const shippedDeck = (row: boolean) => (
    <Deck
      count={shipped.length}
      icon={<Stamp className="shrink-0 text-success" size={14} />}
      label="Shipped"
      onOpen={() => setSheet({ kind: 'shipped' })}
      row={row}
      sub={shippedToday > 0 ? <span className="font-semibold text-success">+{shippedToday} today</span> : 'all time'}
    />
  )

  const sheets = (
    <>
      {sheet?.kind === 'queue' && (
        <QueueSheet initialTab={sheet.tab} movesFor={movesFor} onClose={() => setSheet(null)} onOpen={open} queued={queued} showAssignees={showAssignees} />
      )}
      {sheet?.kind === 'shipped' && <ShippedLedger onClose={() => setSheet(null)} onOpen={open} shipped={shipped} showAssignees={showAssignees} todayCount={shippedToday} />}
    </>
  )

  if (stacked) {
    return (
      <div className="flex w-full min-w-0 flex-col gap-3 px-3 pb-3 pt-16">
        {activeHero}
        {nextHero}
        <div className="grid grid-cols-2 gap-3">
          {backlogDeck(true)}
          {shippedDeck(true)}
        </div>
        {sheets}
      </div>
    )
  }

  /*
   * Centered stage. Size follows what needs attention now (waiting question, working agents,
   * visible Next Up), never the backlog or shipped totals, so a quiet board stays compact.
   */
  const dense = waiting.length > 0 || agents.length >= 2 || heroItems.length >= 3
  const reserve = flank ? '7rem' : 'calc(7rem + 78px)'
  const stageStyle: React.CSSProperties = {
    width: flank
      ? dense
        ? 'min(calc(100% - 236px), max(820px, 70vw), 1220px)'
        : 'min(calc(100% - 236px), max(760px, 62vw), 1040px)'
      : dense
        ? 'min(100%, max(780px, 82vw), 1040px)'
        : 'min(100%, max(740px, 76vw), 960px)',
    height: dense ? `min(72dvh, 660px, calc(100% - ${reserve}))` : `min(46dvh, 340px, calc(100% - ${reserve}))`,
    minHeight: dense ? undefined : `min(268px, calc(100% - ${reserve}))`,
  }
  const stage = (
    <div
      className={`grid shrink-0 grid-cols-[minmax(236px,296px)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] divide-x divide-border/80 transition-[width,height] duration-200 ${
        flank ? 'border-x border-border/80 px-6' : ''
      }`}
      style={stageStyle}
    >
      {nextHero}
      {activeHero}
    </div>
  )

  if (flank) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 items-center justify-center gap-6 px-6">
        {backlogDeck(false)}
        {stage}
        {shippedDeck(false)}
        {sheets}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col items-center justify-center gap-3.5 px-4">
      {stage}
      <div className="flex shrink-0 justify-between gap-3.5" style={{ width: stageStyle.width }}>
        {backlogDeck(true)}
        {shippedDeck(true)}
      </div>
      {sheets}
    </div>
  )
}

/* ---------- Needs you spotlight ---------- */

function DecisionNote({ item, index, count, draft, editable, showAssignees, onDraft, onReply, onDismiss, onOpen, onPage }: {
  item: IndexedCard
  index: number
  count: number
  draft: string
  editable: boolean
  showAssignees: boolean
  onDraft: (value: string) => void
  onReply: (body: string) => Promise<void>
  onDismiss: () => void
  onOpen: () => void
  onPage: (step: number) => void
}) {
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const body = draft.trim()
    if (!body || busy) return
    setBusy(true)
    try {
      await onReply(body)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex min-w-0 shrink-0 cursor-pointer flex-col gap-2 rounded-2xl border-[3px] border-note-amber-edge bg-note-amber px-4 py-3 shadow-hard-lg outline-none transition hover:border-text-heading focus-visible:border-text-heading" {...cardOpenProps(item.card.title, onOpen)}>
      <header className="flex min-w-0 items-center gap-2 border-b-[1.5px] border-inline-rule pb-2 text-[11px] font-bold uppercase tracking-wider text-on-amber">
        <span className="flex shrink-0 items-center gap-1.5 font-display font-extrabold tracking-[0.08em]"><span aria-hidden className="size-2 rounded-full bg-accent-warm ring-[1.5px] ring-cta-edge" />Needs you</span>
        <span className="shrink-0 font-mono font-medium normal-case tabular-nums text-text-muted">{index + 1} of {count}</span>
        {count > 1 && (
          <span className="flex shrink-0 gap-0.5">
            <button aria-label="Previous question" className="grid size-6 place-items-center rounded-full border border-note-amber-edge text-text-muted transition hover:bg-card hover:text-text" onClick={only(() => onPage(-1))} type="button"><ChevronLeft size={13} /></button>
            <button aria-label="Next question" className="grid size-6 place-items-center rounded-full border border-note-amber-edge text-text-muted transition hover:bg-card hover:text-text" onClick={only(() => onPage(1))} type="button"><ChevronRight size={13} /></button>
          </span>
        )}
        <span className="min-w-0 flex-1 truncate font-medium normal-case tracking-normal text-text-muted">
          {item.card.id && <span className="mr-1.5 font-mono font-bold text-on-amber">{item.card.id}</span>}
          {item.card.title}
        </span>
        <span className="flex shrink-0 items-center gap-1.5 normal-case tracking-normal">
          <CardPeople card={item.card} className="max-w-44" mode="waiting" showAssignees={showAssignees} />
          <span className="font-mono font-medium text-text-muted">{formatShortAge(item.card.waiting?.at)}</span>
        </span>
      </header>
      <p className="line-clamp-2 font-display text-base font-bold leading-snug text-text-heading [overflow-wrap:anywhere]" title={item.card.waiting?.question}>
        {item.card.waiting?.question}
      </p>
      {editable && (
        <form className="flex min-w-0 cursor-default items-stretch gap-1.5" onClick={(event) => event.stopPropagation()} onSubmit={submit}>
          <input
            aria-label="Reply"
            className="min-w-0 flex-1 rounded-full border-[1.5px] border-note-amber-edge bg-input px-3.5 py-1 text-sm text-text outline-none placeholder:text-text-muted focus:border-accent"
            disabled={busy}
            onChange={(event) => onDraft(event.target.value)}
            placeholder="Write reply..."
            value={draft}
          />
          <button className={`shrink-0 rounded-full px-4 py-1 text-xs ${ctaButton}`} disabled={busy || !draft.trim()} type="submit">Reply</button>
          <button className="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold text-text-muted transition hover:bg-card hover:text-text" disabled={busy} onClick={onDismiss} type="button">Dismiss</button>
        </form>
      )}
    </section>
  )
}

/* ---------- Cards ---------- */

/** Title plus one line under it: the snippet, or `line` in its place. With a second line the title keeps to one, so the height stays fixed. */
function CardTitle({ card, line }: { card: KanbanCard; line?: ReactNode }) {
  const snippet = !line && card.description ? plainText(card.description) : ''
  return (
    <>
      <span className={`${snippet || line ? 'line-clamp-1' : 'line-clamp-2'} min-w-0 shrink-0 font-display text-sm font-bold leading-snug text-text-heading [overflow-wrap:anywhere]`} title={card.title}>{card.title}</span>
      {snippet && <p className="min-w-0 truncate text-xs text-text-muted">{snippet}</p>}
      {line}
    </>
  )
}

function NextCard({ item, moves, showAssignees, onOpen }: { item: IndexedCard; moves: QueueMoves; showAssignees: boolean; onOpen: () => void }) {
  // The narrow pane has no room for people beside the buttons, so they take the snippet's line.
  const hasPeople = Boolean(cardAgentName(item.card, 'active')) || (showAssignees && Boolean(item.card.assignees?.length))
  const hasMoves = Boolean(moves.onPromote || moves.onStart || moves.onDefer)
  return (
    <li className={`flex min-w-0 flex-col gap-1 overflow-hidden rounded-2xl border-2 border-edge bg-card px-3 py-2 shadow-hard ${openableCard}`} style={{ maxHeight: nextCardH }} {...cardOpenProps(item.card.title, onOpen)}>
      <span className="flex min-w-0 items-center gap-2 empty:hidden">
        <TaskChips card={item.card} />
        {item.column.status === 'custom' && <span className="ml-auto min-w-0 truncate font-mono text-[10px] uppercase tracking-wider text-text-muted">{item.column.title}</span>}
      </span>
      <CardTitle card={item.card} line={hasPeople && <CardPeople card={item.card} showAssignees={showAssignees} />} />
      {hasMoves && (
        <span className="mt-0.5 flex">
          <QueueActions {...moves} />
        </span>
      )}
    </li>
  )
}

function AgentCard({ group, editable, showAssignees, fanOut, alignRight, compact, onFanOut, onOpen, onShip }: {
  group: AgentGroup
  compact: boolean
  editable: boolean
  showAssignees: boolean
  fanOut: boolean
  alignRight: boolean
  onFanOut: (open: boolean) => void
  onOpen: (item: IndexedCard) => void
  onShip: (item: IndexedCard) => void
}) {
  const ref = useRef<HTMLElement>(null)
  const [primary, ...rest] = group.items
  const assignees = showAssignees ? primary.card.assignees ?? [] : []
  // Opens toward the larger free side inside the board, so the list never adds scroll height.
  const [room, setRoom] = useState({ up: false, max: 240 })

  useEffect(() => {
    if (!fanOut) return
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onFanOut(false)
    }
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onFanOut(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [fanOut, onFanOut])

  const toggle = () => {
    const card = ref.current?.getBoundingClientRect()
    const bounds = ref.current?.closest('.board-scroll')?.getBoundingClientRect()
    if (card && bounds) {
      const below = bounds.bottom - card.bottom
      const above = card.top - bounds.top
      setRoom({ up: above > below, max: Math.max(120, Math.min(280, Math.max(above, below) - 16)) })
    }
    onFanOut(!fanOut)
  }

  return (
    <article ref={ref} className={`relative min-w-0 ${fanOut ? 'z-30' : ''}`}>
      {/* Stacked paper behind the card when the agent holds more than one task. */}
      {rest.length > 0 && <span aria-hidden className="absolute inset-0 translate-x-1 translate-y-1 rounded-2xl border-[2.5px] border-note-sage-edge bg-note-sage" />}
      <div className={`relative flex min-w-0 flex-col gap-1 overflow-hidden rounded-2xl border-[2.5px] border-note-sage-edge bg-note-sage px-3 py-2.5 shadow-hard ${openableCard}`} style={{ maxHeight: compact ? compactAgentCardH : agentCardH }} {...cardOpenProps(primary.card.title, () => onOpen(primary))}>
        <header className="flex min-w-0 shrink-0 items-center gap-1.5 border-b-[1.5px] border-inline-rule pb-1.5">
          <AgentBadge className="min-w-0" live={group.name !== 'Unassigned'} name={group.name} />
          {primary.card.startedAt && <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-muted">{formatShortAge(primary.card.startedAt)}</span>}
          {rest.length > 0 && (
            <button aria-expanded={fanOut} className="shrink-0 rounded-full border-[1.5px] border-note-sage-edge bg-card px-2 py-px font-mono text-[11px] font-bold text-on-sage transition hover:bg-success hover:text-content" onClick={only(toggle)} title={`${group.items.length} active tasks`} type="button">
              +{rest.length}
            </button>
          )}
          {editable && <span className="ml-auto shrink-0 pl-2.5"><button className={shipButton} onClick={only(() => onShip(primary))} type="button"><Check size={12} /> Ship</button></span>}
        </header>
        {compact ? (
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-display text-sm font-bold text-text-heading" title={primary.card.title}>
              {primary.card.id && <span className="mr-1.5 font-mono text-[11px] font-semibold text-text-link">{primary.card.id}</span>}
              {primary.card.title}
            </span>
            <AssigneeStack assignees={assignees} size="size-5" />
          </span>
        ) : (
          <>
            <CardTitle card={primary.card} />
            <span className="mt-0.5 flex min-w-0 items-center gap-2 empty:hidden">
              <TaskChips card={primary.card} />
              <AssigneeStack assignees={assignees} size="size-5" />
            </span>
          </>
        )}
      </div>
      {fanOut && (
        <div className={`absolute z-30 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-2xl border-[2.5px] border-note-sage-edge bg-card p-2 shadow-hard-lg ${room.up ? 'bottom-full mb-2' : 'top-full mt-2'} ${alignRight ? 'right-0' : 'left-0'}`} role="dialog" style={{ maxHeight: room.max }}>
          <p className="shrink-0 px-1.5 pb-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-text-muted">{group.name} · {group.items.length} active</p>
          <div className="workspace-scroll flex min-h-0 flex-col gap-1 overflow-y-auto">
            {group.items.map((item) => (
              <div key={cardKey(item)} className={`flex min-w-0 items-center gap-2 rounded-xl border-[1.5px] border-transparent px-2 py-1.5 hover:bg-surface-hover ${openableCard}`} {...cardOpenProps(item.card.title, () => { onFanOut(false); onOpen(item) })}>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate font-display text-sm font-bold text-text-heading">
                    {item.card.id && <span className="mr-1.5 font-mono text-[11px] font-semibold text-text-link">{item.card.id}</span>}
                    {item.card.title}
                  </span>
                  <CardPeople card={item.card} showAssignees={showAssignees} />
                </span>
                {editable && <button className={shipButton} onClick={only(() => onShip(item))} type="button"><Check size={12} /> Ship</button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </article>
  )
}

/* ---------- Decks ---------- */

/** A frosted stacked-card tile: a tall 104px deck beside the stage, or a one-line row below it. */
function Deck({ label, count, sub, icon, row, onOpen }: { label: string; count: number; sub: ReactNode; icon: ReactNode; row: boolean; onOpen: () => void }) {
  const tile = 'rounded-2xl border-[1.5px] border-chrome-edge bg-chrome shadow-deck backdrop-blur-md transition group-hover:-translate-y-0.5 group-hover:border-accent'
  if (row) {
    return (
      <button className="group min-w-0 flex-1 text-left sm:max-w-[17rem]" onClick={onOpen} type="button">
        <span className={`flex min-w-0 items-center gap-2 px-3.5 py-2.5 ${tile}`}>
          {icon}
          <span className="shrink-0 font-display text-xs font-extrabold uppercase tracking-[0.08em] text-text-heading">{label}</span>
          <span className="font-display text-lg font-extrabold tabular-nums text-text-heading">{count}</span>
          <span className="ml-auto min-w-0 truncate text-[11px] text-text-muted max-sm:hidden">{sub}</span>
        </span>
      </button>
    )
  }
  return (
    <button aria-label={`${label}: ${count}`} className="group flex w-[92px] shrink-0 flex-col items-center gap-2" onClick={onOpen} type="button">
      <span className="flex items-center gap-1.5 font-display text-[11.5px] font-extrabold uppercase tracking-[0.08em] text-text-muted transition group-hover:text-text-heading">
        {icon}
        {label}
      </span>
      <span className={`flex size-[88px] flex-col items-center justify-center gap-0.5 text-center ${tile}`}>
        <span className="font-display text-4xl font-extrabold leading-none tabular-nums text-text-heading">{count}</span>
        <span className="max-w-full truncate font-mono text-[10px] text-text-muted">{sub}</span>
      </span>
    </button>
  )
}
