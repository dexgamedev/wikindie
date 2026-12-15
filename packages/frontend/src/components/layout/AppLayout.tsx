import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api, type TaskInfo } from '../../lib/api'
import { pagePathFromLocation } from '../../lib/paths'
import { useFilesStore } from '../../lib/store'
import { connectWebSocket } from '../../lib/websocket'
import { BriefingOverlay } from './BriefingOverlay'
import { ContextPill, LeftRail, RailSlotContext } from './LeftRail'
import { SearchOverlay, SearchResultsGrid } from './SearchOverlay'
import { Sidebar } from './Sidebar'

const AttentionContext = createContext<TaskInfo[]>([])

export function useAttentionItems() {
  return useContext(AttentionContext)
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const setTree = useFilesStore((state) => state.setTree)
  const location = useLocation()
  const [treeOpen, setTreeOpen] = useState(false)
  const [briefingOpen, setBriefingOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [attentionItems, setAttentionItems] = useState<TaskInfo[]>([])
  // State, not a ref: pages portal into the slot on their first render, so the host must trigger a re-render once mounted.
  const [railSlot, setRailSlot] = useState<HTMLElement | null>(null)
  const returnFocus = useRef<Element | null>(null)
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
    setBriefingOpen(false)
    setSearchOpen(false)
    setQuery('')
  }, [location.pathname])

  const openSearch = useCallback(() => {
    if (!searchOpen) returnFocus.current = document.activeElement
    setBriefingOpen(false)
    setSearchOpen(true)
  }, [searchOpen])

  const closeSearch = useCallback(() => {
    setSearchOpen(false)
    setQuery('')
    if (returnFocus.current instanceof HTMLElement) returnFocus.current.focus()
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        openSearch()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openSearch])

  const searching = searchOpen && Boolean(query)

  // Children stay mounted while searching so unsaved editor drafts and board state survive.
  return (
    <div className="board-grid-bg grid h-dvh grid-cols-1 overflow-hidden text-text min-[900px]:grid-cols-[56px_minmax(0,1fr)]">
      <AttentionContext.Provider value={attentionItems}>
        <RailSlotContext.Provider value={railSlot}>
          <LeftRail
            attentionItems={attentionItems}
            briefingOpen={briefingOpen}
            onOpenBriefing={() => {
              if (searchOpen) closeSearch()
              setBriefingOpen((open) => !open)
            }}
            onOpenSearch={() => (searchOpen ? closeSearch() : openSearch())}
            onToggleTree={() => setTreeOpen((open) => !open)}
            pagePath={pagePath}
            searchOpen={searchOpen}
            slotRef={setRailSlot}
            treeOpen={treeOpen}
          />
          <Sidebar open={treeOpen} onClose={() => setTreeOpen(false)} />
          <main className="relative isolate min-h-0 min-w-0 overflow-hidden max-[899px]:pb-[calc(76px+max(10px,env(safe-area-inset-bottom)))]">
            <div className={searching ? 'hidden' : 'h-full'}>{children}</div>
            {searching && <SearchResultsGrid query={query} onClear={closeSearch} />}
            {!searchOpen && !briefingOpen && <ContextPill onOpenTree={() => setTreeOpen(true)} pagePath={pagePath} />}
            {searchOpen && <SearchOverlay onClose={closeSearch} query={query} setQuery={setQuery} />}
            {briefingOpen && <BriefingOverlay onClose={() => setBriefingOpen(false)} pagePath={pagePath} />}
          </main>
        </RailSlotContext.Provider>
      </AttentionContext.Provider>
    </div>
  )
}
