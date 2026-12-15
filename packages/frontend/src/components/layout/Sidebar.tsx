import { FolderTree, Github, Pin, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api, type TreeNode } from '../../lib/api'
import { getPageDragPayload, hasPageDragPayload } from '../../lib/pageDrag'
import { findTreeNode, flattenTree, pagePathFromLocation, pageUrl } from '../../lib/paths'
import { canWrite, useAuthStore, useFilesStore, usePinnedPagesStore } from '../../lib/store'
import { appVersion, githubUrl } from '../../lib/version'
import { PageIcon } from '../ui/PageIcon'
import { zoneTitle } from '../ui/ZoneHeader'
import { TreeItem } from './TreeItem'

/** Slide-out tree drawer styled in the Pitch Ink / Warm Paper diegetic studio grammar. */
export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const setTree = useFilesStore((state) => state.setTree)
  const pinnedPaths = usePinnedPagesStore((state) => state.pinnedPaths)
  const unpin = usePinnedPagesStore((state) => state.unpin)
  const remapPath = usePinnedPagesStore((state) => state.remapPath)
  const role = useAuthStore((state) => state.role)
  const location = useLocation()
  const navigate = useNavigate()
  const activePath = pagePathFromLocation(location.pathname)
  const totalPages = useMemo(() => flattenTree(tree).length, [tree])
  const pinnedNodes = useMemo(
    () => pinnedPaths.map((path) => findTreeNode(tree, path)).filter((node): node is TreeNode => Boolean(node)),
    [pinnedPaths, tree],
  )
  const mayWrite = canWrite(role)
  const [pageDragActive, setPageDragActive] = useState(false)
  const [rootDragOver, setRootDragOver] = useState(false)

  useEffect(() => {
    if (!open) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose, open])

  const refreshTree = async () => setTree((await api.tree()).tree)

  const setPageDragging = (active: boolean) => {
    setPageDragActive(active)
    if (!active) setRootDragOver(false)
  }

  const dropOnRoot = async (event: React.DragEvent) => {
    event.preventDefault()
    if (!mayWrite) return
    setRootDragOver(false)
    setPageDragging(false)
    const payload = getPageDragPayload(event.dataTransfer)
    if (!payload) return
    const newPath = payload.path.split('/').pop() ?? payload.path
    if (newPath === payload.path) return
    await api.movePage(payload.path, newPath)
    remapPath(payload.path, newPath)
    await refreshTree()
    navigate(pageUrl(newPath))
  }

  return (
    <>
      {open && <button className="fixed inset-0 z-40 bg-overlay backdrop-blur-[2px]" onClick={onClose} aria-label="Close tree" type="button" />}
      <aside
        aria-hidden={!open}
        className={`fixed left-0 top-0 z-50 flex h-dvh w-[min(324px,calc(100vw-1.25rem))] flex-col rounded-r-3xl border-r-[2.5px] border-hero-edge bg-panel font-sans text-text shadow-hard-lg transition-transform duration-200 min-[900px]:left-14 ${open ? 'translate-x-0' : 'invisible -translate-x-full'}`}
      >
        <header className="flex shrink-0 items-center gap-2.5 border-b border-border/80 px-4 py-3.5">
          <FolderTree size={15} className="shrink-0 text-accent" />
          <h2 className={zoneTitle}>Pages</h2>
          <span className="ml-auto font-mono text-[11px] font-bold tabular-nums text-text-muted">{totalPages}</span>
          <button
            className="grid size-7 place-items-center rounded-full border-[1.5px] border-edge bg-card text-text-muted transition hover:border-accent hover:text-text"
            onClick={onClose}
            title="Close tree"
            aria-label="Close tree"
            type="button"
          >
            <X size={14} />
          </button>
        </header>

        <div className="workspace-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3.5">
          {pinnedNodes.length > 0 && (
            <section aria-label="Quick access" className="flex flex-col gap-2">
              <div className="flex items-center gap-2 border-b border-border/70 px-1 pb-1.5">
                <Pin size={11} className="shrink-0 text-accent" />
                <span className="font-display text-[11px] font-extrabold uppercase tracking-[0.08em] text-text-muted">Quick access</span>
                <span className="ml-auto font-mono text-[10px] font-bold tabular-nums text-text-muted">{pinnedNodes.length}</span>
              </div>
              <ul className="flex flex-col gap-1">
                {pinnedNodes.map((node) => {
                  const active = activePath === node.path
                  const isBoard = node.type === 'board'
                  return (
                    <li
                      key={node.path}
                      className={`group flex items-center rounded-xl border-[1.5px] pr-1 transition ${
                        active
                          ? 'border-accent/70 bg-accent-soft'
                          : isBoard
                            ? 'border-note-sage-edge/50 bg-note-sage/50 hover:border-accent'
                            : 'border-edge/60 bg-card/80 hover:border-accent'
                      }`}
                    >
                      <Link
                        className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5"
                        onClick={onClose}
                        to={pageUrl(node.path)}
                      >
                        <PageIcon icon={node.icon} fallback={isBoard ? 'board' : 'page'} className="shrink-0 text-[15px]" />
                        <span className="min-w-0 truncate font-display text-[13px] font-bold text-text-heading">{node.title}</span>
                        {isBoard && (
                          <span className="ml-auto shrink-0 rounded-full border border-success/40 bg-card px-1.5 py-px font-mono text-[9px] font-bold uppercase text-on-sage">
                            Board
                          </span>
                        )}
                      </Link>
                      <button
                        aria-label={`Unpin ${node.title}`}
                        className="grid size-6 shrink-0 place-items-center rounded-lg text-text-muted opacity-0 transition hover:bg-danger/15 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                        onClick={() => unpin(node.path)}
                        title={`Unpin ${node.title}`}
                        type="button"
                      >
                        <X size={12} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          <section aria-label="Workspace tree" className="flex min-h-0 flex-1 flex-col gap-2">
            {pinnedNodes.length > 0 && (
              <div className="flex items-center gap-2 border-b border-border/70 px-1 pb-1.5">
                <span aria-hidden className="size-1.5 rounded-full bg-text-muted" />
                <span className="font-display text-[11px] font-extrabold uppercase tracking-[0.08em] text-text-muted">All pages</span>
              </div>
            )}
            <nav
              className={`flex min-h-0 flex-1 flex-col gap-0.5 rounded-2xl ${rootDragOver ? 'bg-accent/10 p-1 ring-1 ring-accent' : ''}`}
              onDragOver={(event) => {
                if (!mayWrite) return
                if (!pageDragActive && !hasPageDragPayload(event.dataTransfer)) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setPageDragging(true)
                setRootDragOver(true)
              }}
              onDragLeave={() => setRootDragOver(false)}
              onDrop={dropOnRoot}
            >
              {tree.map((node) => (
                <TreeItem key={node.path} node={node} collapsed={false} siblings={tree} onRefresh={refreshTree} onPageDragChange={setPageDragging} />
              ))}
              {mayWrite && pageDragActive && (
                <div className="mt-2 rounded-xl border-[1.5px] border-dashed border-edge px-3 py-2 text-center font-mono text-[11px] text-text-muted">
                  Drop here to move to root
                </div>
              )}
            </nav>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-border/80 px-4 py-2.5 text-[11px] text-text-muted">
          <span className="font-mono font-semibold">Wikindie {appVersion}</span>
          <a
            className="grid size-7 place-items-center rounded-full border border-transparent transition hover:border-edge hover:bg-surface-hover hover:text-text"
            href={githubUrl}
            target="_blank"
            rel="noreferrer"
            title="GitHub repository"
            aria-label="GitHub repository"
          >
            <Github size={14} />
          </a>
        </footer>
      </aside>
    </>
  )
}
