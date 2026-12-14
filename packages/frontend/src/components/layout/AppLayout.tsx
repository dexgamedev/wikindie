import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api, type TaskInfo } from '../../lib/api'
import { pagePathFromLocation } from '../../lib/paths'
import { useFilesStore } from '../../lib/store'
import { connectWebSocket } from '../../lib/websocket'
import { FloatingDock, SearchResultsGrid } from './FloatingDock'
import { Sidebar } from './Sidebar'
import { TaskPanel } from './TaskPanel'

const LayoutContext = createContext<{ openTasks: () => void; attentionItems: TaskInfo[] }>({ openTasks: () => {}, attentionItems: [] })

export function useMobileTaskPanel() {
  return useContext(LayoutContext)
}

export function useAttentionItems() {
  return useContext(LayoutContext).attentionItems
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const setTree = useFilesStore((state) => state.setTree)
  const location = useLocation()
  const [treeOpen, setTreeOpen] = useState(false)
  const [tasksOpen, setTasksOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [attentionItems, setAttentionItems] = useState<TaskInfo[]>([])
  const pagePath = useMemo(() => pagePathFromLocation(location.pathname), [location.pathname])

  const refreshAttention = useCallback(() => {
    api.attention().then(({ items }) => setAttentionItems(items)).catch(() => {})
  }, [])

  useEffect(() => {
    const refreshTree = () => api.tree().then(({ tree }) => setTree(tree)).catch(console.error)
    refreshTree()
    refreshAttention()
    return connectWebSocket((event) => {
      window.dispatchEvent(new CustomEvent('wikindie:event', { detail: event }))
      if (event.type === 'tree:changed') {
        refreshTree()
        refreshAttention()
      } else if (event.type === 'file:changed') {
        refreshAttention()
      }
    })
  }, [refreshAttention, setTree])

  useEffect(() => {
    const count = attentionItems.length
    document.title = count > 0 ? `(${count}) Wikindie` : 'Wikindie'
    return () => {
      document.title = 'Wikindie'
    }
  }, [attentionItems.length])

  useEffect(() => {
    setTreeOpen(false)
    setTasksOpen(false)
    setQuery('')
  }, [location.pathname])

  // Children stay mounted while searching so unsaved editor drafts and board state survive.
  return (
    <div className="board-grid-bg flex h-dvh min-h-0 flex-col overflow-hidden text-text">
      <FloatingDock
        attentionItems={attentionItems}
        onToggleTree={() => setTreeOpen((open) => !open)}
        pagePath={pagePath}
        query={query}
        setQuery={setQuery}
        treeOpen={treeOpen}
      />
      <LayoutContext.Provider value={{ openTasks: () => setTasksOpen(true), attentionItems }}>
        <Sidebar open={treeOpen} onClose={() => setTreeOpen(false)} />
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div className={query ? 'hidden' : 'h-full'}>{children}</div>
          {query && <SearchResultsGrid query={query} onClear={() => setQuery('')} />}
        </main>
        {tasksOpen && <TaskPanel onClose={() => setTasksOpen(false)} pagePath={pagePath} />}
      </LayoutContext.Provider>
    </div>
  )
}
