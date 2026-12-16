import { CircleCheck, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, type TaskInfo, type TaskOverview } from '../../lib/api'
import { formatShortAge } from '../../lib/age'
import { briefingSections } from '../../lib/briefing'
import { findTreeNode, pageUrl } from '../../lib/paths'
import { useFilesStore, useGuestMode } from '../../lib/store'
import { AgentBadge, cardAgentName } from '../ui/AgentBadge'
import { AssigneeStack } from '../ui/AssigneeBadges'
import { DueBadge } from '../ui/DueBadge'
import { SegmentedPill } from '../ui/SegmentedPill'
import { ZoneRule, zoneTitle } from '../ui/ZoneHeader'

// Cards written by hand have no uid until a board save gives them one, so their title stands in.
const taskRef = (task: TaskInfo) => task.uid ?? task.id ?? task.title
const taskKey = (task: TaskInfo) => `${task.boardPath}:${taskRef(task)}`
const taskLink = (task: TaskInfo) => `${pageUrl(task.boardPath)}?task=${encodeURIComponent(taskRef(task))}`

function BoardPill({ title }: { title: string }) {
  return (
    <span className="min-w-0 max-w-40 shrink truncate rounded-full border-[1.5px] border-edge bg-surface px-2 py-px font-mono text-[10px] font-bold text-text-muted">
      {title}
    </span>
  )
}

function Age({ iso }: { iso?: string }) {
  return <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-muted">{formatShortAge(iso)}</span>
}

function Title({ task }: { task: TaskInfo }) {
  return (
    <span className="min-w-0 font-display text-sm font-bold leading-snug text-text-heading [overflow-wrap:anywhere]">
      {task.id && <span className="mr-1.5 font-mono text-[11px] font-semibold text-text-link">{task.id}</span>}
      {task.title}
    </span>
  )
}

function DiegeticColumn({
  title,
  dot,
  count,
  className = '',
  children,
}: {
  title: string
  dot: string
  count: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section aria-label={title} className={`flex min-w-0 flex-col gap-3 lg:min-h-0 ${className}`}>
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border/80 pb-2">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />
        <h3 className={zoneTitle}>{title}</h3>
        <ZoneRule />
        <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-text-muted">{count}</span>
      </div>
      <div className="workspace-scroll flex-1 px-1 pb-2 pt-1.5 lg:min-h-0 lg:overflow-y-auto">
        {children}
      </div>
    </section>
  )
}

function CalmEmpty({ text }: { text: string }) {
  return (
    <div className="grid min-h-24 place-items-center rounded-2xl border-[1.5px] border-dashed border-border/80 px-4 py-6 text-center text-xs text-text-muted">
      {text}
    </div>
  )
}

/** Diegetic 3-column studio Briefing floating directly over the dot canvas: Needs help | Working now | Shipped. */
export function BriefingOverlay({ pagePath, onClose }: { pagePath: string; onClose: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const isGuest = useGuestMode()
  const [overview, setOverview] = useState<TaskOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const [scope, setScope] = useState<'all' | 'here'>('all')
  const node = pagePath ? findTreeNode(tree, pagePath) : undefined
  const onBoard = node?.type === 'board'

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    let current = true
    const load = () => {
      api.allTasks()
        .then((next) => {
          if (!current) return
          setOverview(next)
          setFailed(false)
        })
        .catch(() => current && setFailed(true))
    }
    load()
    window.addEventListener('wikindie:event', load)
    return () => {
      current = false
      window.removeEventListener('wikindie:event', load)
    }
  }, [])

  const sections = useMemo(() => {
    if (!overview) return null
    const inScope = (path: string) => scope === 'all' || path === pagePath || (!onBoard && path.startsWith(`${pagePath}/`))
    return briefingSections(overview, inScope)
  }, [onBoard, overview, pagePath, scope])

  const workingFlat = useMemo(
    () =>
      sections
        ? sections.workingGroups.flatMap((group) => group.tasks.map((task) => ({ agent: group.agent, task })))
        : [],
    [sections],
  )

  return (
    <div
      aria-label="Briefing"
      aria-modal="true"
      className="board-grid-bg mm-page-enter absolute inset-0 z-20 flex flex-col items-center justify-center p-4 font-sans backdrop-blur-md sm:p-8"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      role="dialog"
      style={{ backgroundColor: 'color-mix(in srgb, var(--color-canvas) 92%, transparent)' }}
    >
      <div
        className="flex max-h-[min(86dvh,760px)] w-full max-w-[1280px] flex-col gap-5"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onClose()
        }}
      >
        {/* Quiet floating top strip */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5 rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3.5 py-1.5 backdrop-blur-md">
            <span aria-hidden className="size-2 rounded-full bg-accent" />
            <h2 className="font-display text-sm font-extrabold uppercase tracking-[0.08em] text-text-heading">Briefing</h2>
            {sections && (
              <span className="hidden font-mono text-[11px] text-text-muted sm:inline">
                · {sections.boardCount} board{sections.boardCount === 1 ? '' : 's'} · {sections.needsYou.length} waiting · {sections.workingCount} working · {sections.shipped.length} shipped today
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {node && (
              <SegmentedPill
                ariaLabel="Briefing scope"
                className="border-chrome-edge bg-chrome backdrop-blur-md"
                onChange={setScope}
                options={[
                  { value: 'all' as const, label: 'All projects' },
                  { value: 'here' as const, label: onBoard ? 'This board' : 'This page' },
                ]}
                value={scope}
              />
            )}
            <button
              aria-label="Close briefing"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3 font-mono text-[11px] font-bold text-text-muted backdrop-blur-md transition hover:border-accent hover:text-text"
              onClick={onClose}
              type="button"
            >
              <span className="hidden sm:inline">Esc</span>
              <X size={14} />
            </button>
          </div>
        </header>

        {/* Body: 3 open horizontal diegetic columns floating directly on the dot canvas */}
        {!sections ? (
          <p className="py-16 text-center text-sm text-text-muted">{failed ? 'The briefing could not load. Close it and try again.' : 'Gathering the briefing...'}</p>
        ) : sections.needsYou.length + sections.workingCount + sections.shipped.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <CircleCheck className="text-success" size={28} />
            <p className="font-display text-lg font-bold text-text-heading">All clear</p>
            <p className="text-sm text-text-muted">No questions, nothing running, nothing shipped in the last 24 hours.</p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 overflow-y-auto lg:grid-cols-[minmax(0,26fr)_minmax(0,48fr)_minmax(0,26fr)] lg:gap-0 lg:divide-x lg:divide-border/80 lg:overflow-hidden">
            {/* LEFT: NEEDS HELP */}
            <DiegeticColumn className="lg:pr-6" count={sections.needsYou.length} dot="bg-accent-warm" title="Needs help">
              {sections.needsYou.length > 0 ? (
                <ul className="grid gap-3">
                  {sections.needsYou.map((task) => {
                    const agent = cardAgentName(task, 'waiting')
                    return (
                      <li key={taskKey(task)} className="min-w-0">
                        <Link
                          className="flex min-w-0 flex-col gap-1.5 rounded-2xl border-[2.5px] border-note-amber-edge bg-note-amber px-3.5 py-3 shadow-hard outline-none transition hover:-translate-y-0.5 hover:border-text-heading focus-visible:border-text-heading"
                          onClick={onClose}
                          to={taskLink(task)}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {agent && <AgentBadge className="min-w-0" compact name={agent} />}
                            <BoardPill title={task.boardTitle} />
                            <span className="ml-auto shrink-0"><Age iso={task.waiting?.at} /></span>
                          </span>
                          <span className="line-clamp-3 font-display text-sm font-bold leading-snug text-text-heading [overflow-wrap:anywhere]">
                            {task.waiting?.question}
                          </span>
                          <span className="min-w-0 truncate text-xs text-text-muted">
                            {task.id && <span className="mr-1.5 font-mono font-bold text-on-amber">{task.id}</span>}
                            {task.title}
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <CalmEmpty text="No agents blocked. All clear." />
              )}
            </DiegeticColumn>

            {/* CENTER HERO: WORKING NOW */}
            <DiegeticColumn className="lg:px-6" count={`${sections.workingCount} active`} dot="bg-success" title="Working now">
              {workingFlat.length > 0 ? (
                <ul className={`grid gap-3 ${workingFlat.length === 1 ? 'mx-auto max-w-md grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
                  {workingFlat.map(({ agent, task }) => (
                    <li key={taskKey(task)} className="min-w-0">
                      <Link
                        className={`flex h-full min-w-0 flex-col gap-2 rounded-2xl border-2 px-3.5 py-3 shadow-hard-sm outline-none transition hover:-translate-y-0.5 hover:border-accent focus-visible:border-accent ${
                          agent ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-card'
                        }`}
                        onClick={onClose}
                        to={taskLink(task)}
                      >
                        <span className="flex min-w-0 items-center justify-between gap-2">
                          {agent ? (
                            <AgentBadge className="min-w-0" compact live name={agent} />
                          ) : (
                            !isGuest && <span className="font-mono text-[10px] font-bold text-text-muted">Unassigned</span>
                          )}
                          <Age iso={task.startedAt} />
                        </span>
                        <Title task={task} />
                        <span className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2 pt-0.5">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <BoardPill title={task.boardTitle} />
                            <DueBadge dueAt={task.dueAt} hidden={task.archived} />
                          </span>
                          <AssigneeStack assignees={task.assignees} size="size-5" />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <CalmEmpty text="Nothing running right now." />
              )}
            </DiegeticColumn>

            {/* RIGHT: SHIPPED */}
            <DiegeticColumn className="lg:pl-6" count={sections.shipped.length > 0 ? `+${sections.shipped.length} today` : '0 today'} dot="bg-info" title="Shipped">
              {sections.shipped.length > 0 ? (
                <ul className="grid gap-2.5">
                  {sections.shipped.map((task) => {
                    const agent = cardAgentName(task, 'shipped')
                    return (
                      <li key={taskKey(task)} className="min-w-0">
                        <Link
                          className="flex min-w-0 flex-col gap-1.5 rounded-2xl border-2 border-edge bg-card px-3.5 py-2.5 shadow-hard-sm outline-none transition hover:-translate-y-0.5 hover:border-accent focus-visible:border-accent"
                          onClick={onClose}
                          to={taskLink(task)}
                        >
                          <span className="flex min-w-0 items-center justify-between gap-2">
                            {agent ? <AgentBadge className="min-w-0" compact name={agent} /> : <span className="font-mono text-[10px] text-text-muted">Shipped</span>}
                            <Age iso={task.completedAt} />
                          </span>
                          <Title task={task} />
                          {task.summary && <span className="line-clamp-2 text-xs text-text-muted">{task.summary}</span>}
                          <span className="flex min-w-0 items-center gap-2 pt-0.5">
                            <BoardPill title={task.boardTitle} />
                          </span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <CalmEmpty text="Nothing shipped in the last 24h." />
              )}
            </DiegeticColumn>
          </div>
        )}
      </div>
    </div>
  )
}
