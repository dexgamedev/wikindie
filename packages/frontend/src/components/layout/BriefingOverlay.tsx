import { CircleCheck } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api, type TaskInfo, type TaskOverview } from '../../lib/api'
import { briefingSections } from '../../lib/briefing'
import { findTreeNode, pageUrl } from '../../lib/paths'
import { useFilesStore, useGuestMode } from '../../lib/store'
import { pillToggle, Sheet } from '../kanban/roundtable/parts'
import { AgentBadge, cardAgentName } from '../ui/AgentBadge'
import { AssigneeStack } from '../ui/AssigneeBadges'
import { zoneCount, ZoneRule, zoneTitle } from '../ui/ZoneHeader'
import { formatShortAge } from '../../lib/age'

// Cards written by hand have no uid until a board save gives them one, so their title stands in.
const taskRef = (task: TaskInfo) => task.uid ?? task.id ?? task.title
const taskKey = (task: TaskInfo) => `${task.boardPath}:${taskRef(task)}`
const taskLink = (task: TaskInfo) => `${pageUrl(task.boardPath)}?task=${encodeURIComponent(taskRef(task))}`

function BoardPill({ title }: { title: string }) {
  return <span className="min-w-0 max-w-44 shrink truncate rounded-full border-[1.5px] border-edge bg-card px-2 py-px font-mono text-[10px] font-bold text-text-muted">{title}</span>
}

function Age({ iso }: { iso?: string }) {
  return <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-muted">{formatShortAge(iso)}</span>
}

function Title({ task, className = '' }: { task: TaskInfo; className?: string }) {
  return (
    <span className={`min-w-0 font-display text-sm font-bold leading-snug text-text-heading [overflow-wrap:anywhere] ${className}`}>
      {task.id && <span className="mr-1.5 font-mono text-[11px] font-semibold text-text-link">{task.id}</span>}
      {task.title}
    </span>
  )
}

function Section({ title, dot, count, children }: { title: string; dot: string; count: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="mb-2 flex min-w-0 items-center gap-2.5">
        <span aria-hidden className={`size-2 shrink-0 rounded-full ${dot}`} />
        <h4 className={zoneTitle}>{title}</h4>
        <ZoneRule />
        <span className={zoneCount}>{count}</span>
      </div>
      {children}
    </section>
  )
}

const row = 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border-2 border-edge bg-card px-3 py-2 outline-none transition hover:border-accent focus-visible:border-accent'

/** What needs an answer, what agents are doing, and what shipped, across every board. */
export function BriefingOverlay({ pagePath, onClose }: { pagePath: string; onClose: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const isGuest = useGuestMode()
  const [overview, setOverview] = useState<TaskOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const [scope, setScope] = useState<'all' | 'here'>('all')
  const node = pagePath ? findTreeNode(tree, pagePath) : undefined
  const onBoard = node?.type === 'board'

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

  return (
    <Sheet
      count={sections && sections.needsYou.length > 0 ? <span className="text-accent">{sections.needsYou.length} waiting</span> : undefined}
      footer={sections && (
        <p className="font-mono text-[11px] text-text-muted">
          {sections.boardCount} board{sections.boardCount === 1 ? '' : 's'} · {sections.needsYou.length} waiting · {sections.workingCount} working · {sections.shipped.length} shipped today
        </p>
      )}
      onClose={onClose}
      title="Briefing"
      toolbar={node && (
        <div aria-label="Briefing scope" className="inline-flex gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5" role="group">
          {(['all', 'here'] as const).map((value) => (
            <button key={value} aria-pressed={scope === value} className={pillToggle(scope === value)} onClick={() => setScope(value)} type="button">
              {value === 'all' ? 'All projects' : onBoard ? 'This board' : 'This page'}
            </button>
          ))}
        </div>
      )}
      width="max-w-3xl"
    >
      {!sections ? (
        <p className="px-4 py-10 text-center text-sm text-text-muted">{failed ? 'The briefing could not load. Close it and try again.' : 'Gathering the briefing...'}</p>
      ) : sections.needsYou.length + sections.workingCount + sections.shipped.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
          <CircleCheck className="text-success" size={26} />
          <p className="font-display text-lg font-bold text-text-heading">All clear</p>
          <p className="text-sm text-text-muted">No questions, nothing running, nothing shipped in the last 24 hours.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-5 p-4">
          {sections.needsYou.length > 0 && (
            <Section count={sections.needsYou.length} dot="bg-accent-warm" title="Needs you">
              <ul className="grid gap-2.5">
                {sections.needsYou.map((task) => {
                  const agent = cardAgentName(task, 'waiting')
                  return (
                    <li key={taskKey(task)} className="min-w-0">
                      <Link className="flex min-w-0 flex-col gap-1.5 rounded-2xl border-[2.5px] border-note-amber-edge bg-note-amber px-3.5 py-2.5 shadow-hard outline-none transition hover:border-text-heading focus-visible:border-text-heading" onClick={onClose} to={taskLink(task)}>
                        <span className="flex min-w-0 items-center gap-2">
                          {agent && <AgentBadge className="min-w-0" compact name={agent} />}
                          <BoardPill title={task.boardTitle} />
                          <span className="ml-auto shrink-0"><Age iso={task.waiting?.at} /></span>
                        </span>
                        <span className="line-clamp-3 font-display text-base font-bold leading-snug text-text-heading [overflow-wrap:anywhere]">{task.waiting?.question}</span>
                        <span className="min-w-0 truncate text-xs text-text-muted">
                          {task.id && <span className="mr-1.5 font-mono font-bold text-on-amber">{task.id}</span>}
                          {task.title}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </Section>
          )}
          {sections.workingCount > 0 && (
            <Section count={sections.workingCount} dot="bg-success" title="Working now">
              <div className="grid gap-3">
                {sections.workingGroups.map((group) => (
                  <div key={group.agent} className="min-w-0">
                    {group.agent ? <AgentBadge live name={group.agent} /> : !isGuest && <span className="font-mono text-[11px] font-bold text-text-muted">Unassigned</span>}
                    <ul className="mt-1.5 grid gap-1.5">
                      {group.tasks.map((task) => (
                        <li key={taskKey(task)} className="min-w-0">
                          <Link className={row} onClick={onClose} to={taskLink(task)}>
                            <Title className="flex-1 basis-48" task={task} />
                            <BoardPill title={task.boardTitle} />
                            <AssigneeStack assignees={task.assignees} size="size-5" />
                            <Age iso={task.startedAt} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Section>
          )}
          {sections.shipped.length > 0 && (
            <Section count={sections.shipped.length} dot="bg-text-muted" title="Shipped today">
              <ul className="grid gap-1.5">
                {sections.shipped.map((task) => {
                  const agent = cardAgentName(task, 'shipped')
                  return (
                    <li key={taskKey(task)} className="min-w-0">
                      <Link className={row} onClick={onClose} to={taskLink(task)}>
                        <Title className="flex-1 basis-48" task={task} />
                        {agent && <AgentBadge className="min-w-0" compact name={agent} />}
                        <BoardPill title={task.boardTitle} />
                        <Age iso={task.completedAt} />
                        {task.summary && <span className="w-full truncate text-xs text-text-muted">{task.summary}</span>}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </Section>
          )}
        </div>
      )}
    </Sheet>
  )
}
