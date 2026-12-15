import { FolderTree, Github, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { getPageDragPayload, hasPageDragPayload } from '../../lib/pageDrag'
import { pageUrl } from '../../lib/paths'
import { canWrite, useAuthStore, useFilesStore } from '../../lib/store'
import { appVersion, githubUrl } from '../../lib/version'
import { TreeItem } from './TreeItem'

/** Slide-out tree drawer: the escape hatch for drag reorder, nesting, and bulk tree browsing. */
export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const setTree = useFilesStore((state) => state.setTree)
  const role = useAuthStore((state) => state.role)
  const navigate = useNavigate()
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
