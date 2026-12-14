import { ChevronRight, LayoutGrid, Network } from 'lucide-react'
import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAttentionItems } from '../components/layout/AppLayout'
import { NewMenu } from '../components/layout/FloatingDock'
import { PageIcon } from '../components/ui/PageIcon'
import { api, type TaskInfo, type TreeNode, type WorkspaceStats } from '../lib/api'
import { breadcrumbsFromPath, countDescendants, findTreeNode, pageUrl } from '../lib/paths'
import { canWrite, useAuthStore, useFilesStore } from '../lib/store'

const MindMapView = lazy(() => import('../components/welcome/MindMapView').then((module) => ({ default: module.MindMapView })))

type AtlasMode = 'cards' | 'map'
const atlasModeKey = 'wikindie:atlas-mode'

export function needsYouCount(items: TaskInfo[], path: string) {
  return items.filter((task) => task.boardPath === path || task.boardPath.startsWith(`${path}/`)).length
}

export function WelcomePage() {
  const username = useAuthStore((s) => s.username)
  const mayWrite = canWrite(useAuthStore((s) => s.role))
  const tree = useFilesStore((s) => s.tree)
  const attention = useAttentionItems()
  const [stats, setStats] = useState<WorkspaceStats | null>(null)
  const [mode, setModeState] = useState<AtlasMode>(() => (localStorage.getItem(atlasModeKey) === 'cards' ? 'cards' : 'map'))
  const [focus, setFocus] = useState('')

  useEffect(() => {
    api.stats().then(({ stats }) => setStats(stats)).catch(console.error)
  }, [tree])

  const setMode = (next: AtlasMode) => {
    setModeState(next)
    localStorage.setItem(atlasModeKey, next)
  }

  const focusNode = focus ? findTreeNode(tree, focus) : undefined
  const nodes = focusNode?.children ?? tree
  const stat = (label: string, value?: number) => (
    <span>
      <strong className="font-mono tabular-nums text-text">{value ?? '-'}</strong> {label}
    </span>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-3 pb-2 pt-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="font-display text-2xl font-bold tracking-tight text-text-heading">
            Atlas{username && <span className="ml-2 text-base font-medium text-text-muted">Hi, <span className="text-accent-warm">{username}</span></span>}
          </h1>
          <div className="flex items-center gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5 text-xs shadow-hard-sm" role="group" aria-label="Atlas view">
            {([
              { id: 'map', label: 'Mind Map', Icon: Network },
              { id: 'cards', label: 'Cards', Icon: LayoutGrid },
            ] as const).map(({ id, label, Icon }) => (
              <button
                key={id}
                aria-pressed={mode === id}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition ${mode === id ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`}
                onClick={() => setMode(id)}
                type="button"
              >
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
          <div className="hidden items-center gap-3 text-xs text-text-muted sm:flex">
            {stat('pages', stats?.totalPages)}
            {stat('boards', stats?.totalBoards)}
            {stat('open', stats ? stats.totalTasks - stats.doneTasks : undefined)}
            {stat('shipped', stats?.doneTasks)}
          </div>
          {mayWrite && <NewMenu parentPath={focusNode?.path} className="ml-auto" />}
        </div>
      </div>

      {mode === 'map' ? (
        <Suspense fallback={<div className="grid flex-1 place-items-center text-sm text-text-muted">Loading map...</div>}>
          <MindMapView tree={tree} attention={attention} focus={focus} onFocus={setFocus} />
        </Suspense>
      ) : (
        <div className="workspace-scroll board-grid-bg @container min-h-0 flex-1 overflow-y-auto px-3 pb-10 pt-2 sm:px-6">
          {focusNode && (
            <nav aria-label="Atlas path" className="mb-3 flex flex-wrap items-center gap-1 text-sm">
              <button className="rounded-full px-2 py-0.5 font-semibold text-accent hover:bg-accent/10" onClick={() => setFocus('')} type="button">All</button>
              {breadcrumbsFromPath(focusNode.path).map((crumb) => (
                <Fragment key={crumb.path}>
                  <ChevronRight size={14} className="text-text-muted/60" />
                  <button
                    className={`rounded-full px-2 py-0.5 hover:bg-accent/10 ${crumb.path === focusNode.path ? 'font-semibold text-text-heading' : 'text-text-muted'}`}
                    onClick={() => setFocus(crumb.path)}
                    type="button"
                  >
                    {findTreeNode(tree, crumb.path)?.title ?? crumb.label}
                  </button>
                </Fragment>
              ))}
              <Link className="ml-2 rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 text-xs font-semibold text-text hover:border-accent" to={pageUrl(focusNode.path)}>
                Open {focusNode.type === 'board' ? 'board' : 'page'}
              </Link>
            </nav>
          )}
          {nodes.length === 0 ? (
            <div className="mx-auto mt-10 max-w-md rounded-3xl border-[1.5px] border-dashed border-edge bg-card/70 px-6 py-10 text-center">
              <p className="font-display text-lg font-bold text-text-heading">No pages yet</p>
              <p className="mt-1 text-sm text-text-muted">Use New to make your first page or board.</p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
              {nodes.map((node) => (
                <AtlasCard key={node.path} node={node} attention={attention} onExplore={setFocus} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const maxPills = 6

function AtlasCard({ node, attention, onExplore }: { node: TreeNode; attention: TaskInfo[]; onExplore: (path: string) => void }) {
  const isBoard = node.type === 'board'
  const children = node.children ?? []
  const total = useMemo(() => countDescendants(node), [node])
  const waiting = needsYouCount(attention, node.path)

  return (
    <li className={`flex flex-col rounded-3xl border-[1.5px] p-4 shadow-hard transition hover:-translate-y-0.5 hover:shadow-hard-lg ${isBoard ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-note-cream'}`}>
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border-[1.5px] border-edge bg-card text-2xl">
          <PageIcon icon={node.icon} fallback={isBoard ? 'board' : 'page'} />
        </span>
        <div className="min-w-0 flex-1">
          <Link className="line-clamp-2 font-display text-lg font-bold leading-snug text-text-heading hover:text-accent" to={pageUrl(node.path)}>
            {node.title}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-edge bg-card/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">{isBoard ? 'Board' : children.length ? 'Project' : 'Page'}</span>
            {waiting > 0 && (
              <span className="flex items-center gap-1 rounded-full border border-note-amber-edge bg-note-amber px-2 py-0.5 text-[11px] font-semibold text-accent">
                <span className="size-1.5 animate-pulse rounded-full bg-accent" /> Needs you {waiting}
              </span>
            )}
          </div>
        </div>
      </div>

      {children.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {children.slice(0, maxPills).map((child) => (
            <li key={child.path} className="min-w-0 max-w-full">
              <Link
                className={`flex min-w-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium text-text transition hover:border-accent ${child.type === 'board' ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-card'}`}
                title={child.title}
                to={pageUrl(child.path)}
              >
                <PageIcon icon={child.icon} fallback={child.type === 'board' ? 'board' : 'page'} />
                <span className="max-w-[160px] truncate">{child.title}</span>
                {needsYouCount(attention, child.path) > 0 && <span className="size-1.5 shrink-0 rounded-full bg-accent" title="Needs you" />}
              </Link>
            </li>
          ))}
          {children.length > maxPills && (
            <li>
              <button className="rounded-full border border-dashed border-edge px-2.5 py-1 text-xs font-medium text-text-muted hover:border-accent hover:text-text" onClick={() => onExplore(node.path)} type="button">
                +{children.length - maxPills} more
              </button>
            </li>
          )}
        </ul>
      )}

      {children.length > 0 && (
        <button
          className="mt-auto flex items-center gap-1 self-start rounded-full pt-3 text-xs font-semibold text-accent hover:underline"
          onClick={() => onExplore(node.path)}
          type="button"
        >
          Explore {total} inside <ChevronRight size={13} />
        </button>
      )}
    </li>
  )
}
