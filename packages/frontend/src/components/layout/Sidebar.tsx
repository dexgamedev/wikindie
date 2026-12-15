import { FolderTree, Github, Pin, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { api, type TreeNode } from '../../lib/api'
import { getPageDragPayload, hasPageDragPayload } from '../../lib/pageDrag'
import { findTreeNode, pagePathFromLocation, pageUrl } from '../../lib/paths'
import { canWrite, useAuthStore, useFilesStore, usePinnedPagesStore } from '../../lib/store'
import { appVersion, githubUrl } from '../../lib/version'
import { PageIcon } from '../ui/PageIcon'
import { TreeItem } from './TreeItem'

/** Slide-out tree drawer: the escape hatch for drag reorder, nesting, and bulk tree browsing. */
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
      {open && <button className="fixed inset-0 z-40 bg-overlay" onClick={onClose} aria-label="Close tree" type="button" />}
      <aside
        aria-hidden={!open}
        className={`fixed left-0 top-0 z-50 flex h-dvh min-[900px]:left-14 w-[min(300px,calc(100vw-1.5rem))] flex-col rounded-r-3xl border-r-[1.5px] border-edge bg-card shadow-hard-lg transition-transform duration-200 ${open ? 'translate-x-0' : 'invisible -translate-x-full'}`}
      >
        <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-4">
          <span className="flex items-center gap-2 font-display text-sm font-bold text-text-heading">
            <FolderTree size={16} className="text-accent" /> Tree
          </span>
          <button className="grid size-8 place-items-center rounded-full text-text-muted transition hover:bg-surface-hover hover:text-text" onClick={onClose} title="Close tree" aria-label="Close tree" type="button">
            <X size={16} />
          </button>
        </div>

        {pinnedNodes.length > 0 && (
          <div className="mx-3 mb-2 rounded-2xl border-[1.5px] border-border bg-surface/60 p-2">
            <div className="mb-1 flex items-center gap-1.5 px-1.5 font-display text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-text-muted">
              <Pin size={11} className="text-accent" /> Quick access
            </div>
            <ul className="flex flex-col gap-0.5">
              {pinnedNodes.map((node) => {
                const active = activePath === node.path
                return (
                  <li key={node.path} className={`group flex items-center rounded-xl pr-1 transition ${active ? 'bg-accent/15' : 'hover:bg-surface-hover'}`}>
                    <Link
                      className={`flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-xs ${active ? 'font-semibold text-text-heading' : 'text-text'}`}
                      onClick={onClose}
                      to={pageUrl(node.path)}
                    >
                      <PageIcon icon={node.icon} fallback={node.type === 'board' ? 'board' : 'page'} className="shrink-0 text-sm" />
                      <span className="truncate">{node.title}</span>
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
          </div>
        )}

        <nav
          className={`workspace-scroll mx-2 min-h-0 flex-1 overflow-auto rounded-2xl px-1 py-1 ${rootDragOver ? 'bg-accent/10 ring-1 ring-accent' : ''}`}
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
            <div className="mt-2 rounded-xl border border-dashed border-edge px-3 py-2 text-center text-xs text-text-muted">
              Drop here to move to the root
            </div>
          )}
        </nav>

        <div className="flex items-center justify-between gap-2 px-4 py-3 text-[11px] text-text-muted">
          <span className="font-mono">Wikindie {appVersion}</span>
          <a className="grid size-8 place-items-center rounded-full transition hover:bg-surface-hover hover:text-text" href={githubUrl} target="_blank" rel="noreferrer" title="GitHub repository" aria-label="GitHub repository">
            <Github size={15} />
          </a>
        </div>
      </aside>
    </>
  )
}
