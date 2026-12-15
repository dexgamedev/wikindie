import { Archive, Bot, Check, Columns3, Filter, ListChecks, MoreVertical, Plus, Settings, Table2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useZoomOutToMap } from '../../hooks/useZoomOutToMap'
import { api, type CardPriority, type CardType, type KanbanBoard as Board, type KanbanCard as Card, type PageBundle, type TaskIdSettings } from '../../lib/api'
import { cardTypeLabel, cardTypeOptions } from '../../lib/cardType'
import { createKanbanColumn, getActiveColumnReorderSource, hasColumnDragPayload, isDoneColumn, sortBoardByPriority } from '../../lib/kanban'
import { pageNameFromPath } from '../../lib/paths'
import { priorityColor, priorityLabel, priorityRank } from '../../lib/priority'
import { canWrite, useAuthStore, useGuestMode, useTaskFiltersStore } from '../../lib/store'
import { compileSearchRegex, defaultTaskFilters, hasAppliedFilters, matchesKanbanCardFilters, type TaskFilterValues } from '../../lib/taskFilters'
import { useMobileTaskPanel } from '../layout/AppLayout'
import { RailButton, RailMenu, RailMenuItem, railMenuDivider, RailSlot } from '../layout/LeftRail'
import { UserIconBadge } from '../ui/AssigneeBadges'
import { Button } from '../ui/Button'
import { CardTypeIcon } from '../ui/CardTypeIcon'
import { IconPicker } from '../ui/IconPicker'
import { PageIcon } from '../ui/PageIcon'
import { SelectMenu } from '../ui/SelectMenu'
import { BoardFilterBar, useActiveFilterCount } from './BoardFilters'
import { CaptureSlip, emptyCapture, type CaptureDraft } from './CaptureSlip'
import { KanbanCardDialog } from './KanbanCardDialog'
import { KanbanColumn } from './KanbanColumn'
import type { IndexedCard } from './roundtable/boardModel'
import { Sheet } from './roundtable/parts'
import { Roundtable, roundtableStackedQuery, useMediaQuery } from './roundtable/Roundtable'

type BoardViewMode = 'agentic' | 'board' | 'table'
const boardViewStorageKey = 'wikindie:board-view'

function readStoredBoardView(): BoardViewMode {
  const value = localStorage.getItem(boardViewStorageKey)
  if (value === 'board' || value === 'table' || value === 'agentic') return value
  return 'agentic'
}

const viewOptions = [
  { id: 'agentic', label: 'Agentic', Icon: Bot },
  { id: 'board', label: 'Kanban', Icon: Columns3 },
  { id: 'table', label: 'Table', Icon: Table2 },
] as const

function isTypingTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"]'))
}

function defaultColumnIcon(title: string) {
  const clean = title.trim().toLowerCase()
  if (['todo', 'to do', 'backlog'].includes(clean)) return 'todo'
  if (['doing', 'in progress', 'progress'].includes(clean)) return 'doing'
  if (['done', 'complete', 'completed'].includes(clean)) return 'done'
  if (['blocked', 'stuck'].includes(clean)) return 'blocked'
  return undefined
}

function normalizeTaskIdPrefix(value: string) {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'TASK'
}

function defaultTaskIdPrefix(value: string) {
  const parts = value.split('/').filter(Boolean)
  return normalizeTaskIdPrefix(parts[parts.length - 1] ?? value)
}

function uniqueLabels(board: Board) {
  return [...new Set(board.columns.flatMap((column) => column.cards.flatMap((card) => card.labels ?? [])))].sort((a, b) => a.localeCompare(b))
}

function taskIdSettingsFromFrontmatter(frontmatter: Record<string, unknown> | undefined, fallback: string): TaskIdSettings {
  const raw = frontmatter?.taskIds
  if (!raw || typeof raw !== 'object') return { enabled: false, prefix: defaultTaskIdPrefix(fallback) }
  const data = raw as Record<string, unknown>
  return {
    enabled: data.enabled === true,
    prefix: normalizeTaskIdPrefix(String(data.prefix ?? fallback)),
  }
}

export function KanbanBoard({
  path,
  initial,
  title,
  icon,
  frontmatter,
  onPageChange,
}: {
  path: string
  initial: Board
  title?: string
  icon?: string
  frontmatter?: Record<string, unknown>
  onPageChange?: (page: PageBundle) => void
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const role = useAuthStore((state) => state.role)
  const isGuestMode = useGuestMode()
  const filterPagePath = useTaskFiltersStore((state) => state.pagePath)
  const priorityFilter = useTaskFiltersStore((state) => state.priorityFilter)
  const typeFilter = useTaskFiltersStore((state) => state.typeFilter)
  const assigneeFilter = useTaskFiltersStore((state) => state.assigneeFilter)
  const labelFilter = useTaskFiltersStore((state) => state.labelFilter)
  const stateFilter = useTaskFiltersStore((state) => state.stateFilter)
  const searchPattern = useTaskFiltersStore((state) => state.searchPattern)
  const setTaskFilterPath = useTaskFiltersStore((state) => state.setTaskFilterPath)
  const mayWrite = canWrite(role)
  const showAssignees = !isGuestMode
  const { openTasks } = useMobileTaskPanel()
  const [board, setBoard] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [users, setUsers] = useState<string[]>([])
  const [addingColumn, setAddingColumn] = useState(false)
  const [newColumnTitle, setNewColumnTitle] = useState('')
  const [metaEditing, setMetaEditing] = useState(false)
  const [metaTitle, setMetaTitle] = useState(title || pageNameFromPath(path))
  const [metaIcon, setMetaIcon] = useState(icon || '')
  const [taskIdsEnabled, setTaskIdsEnabled] = useState(() => taskIdSettingsFromFrontmatter(frontmatter, title || path).enabled)
  const [taskIdPrefix, setTaskIdPrefix] = useState(() => taskIdSettingsFromFrontmatter(frontmatter, title || path).prefix)
  const [viewMode, setViewModeState] = useState<BoardViewMode>(readStoredBoardView)
  const [activeCard, setActiveCard] = useState<null | { columnIndex: number; cardIndex: number }>(null)
  const [captureOpen, setCaptureOpen] = useState(false)
  const [capture, setCapture] = useState<CaptureDraft>(emptyCapture)
  const captureReturnFocus = useRef<Element | null>(null)
  const boardSectionRef = useRef<HTMLElement>(null)
  const boardScrollRef = useRef<HTMLDivElement>(null)
  const zoomOutProgress = useZoomOutToMap({
    containerRef: boardSectionRef,
    scrollContainerRef: boardScrollRef,
    pagePath: path,
    disabled: Boolean(activeCard) || metaEditing || addingColumn || captureOpen,
  })
  const [filtersOpen, setFiltersOpen] = useState(false)
  const roundtableStacked = useMediaQuery(roundtableStackedQuery)
  // The Roundtable fits the viewport, so the board area never scrolls and plain wheel-down zooms out to the map.
  const roundtableFits = viewMode === 'agentic' && !roundtableStacked
  const activeFilterCount = useActiveFilterCount(showAssignees)
  const setViewMode = (mode: BoardViewMode) => {
    setViewModeState(mode)
    localStorage.setItem(boardViewStorageKey, mode)
  }
  const displayTitle = title || pageNameFromPath(path)
  const cardCount = useMemo(() => board.columns.reduce((sum, column) => sum + column.cards.length, 0), [board])
  const doneCount = useMemo(() => board.columns.reduce((sum, column) => sum + (isDoneColumn(column) ? column.cards.filter((card) => !card.archived).length : 0), 0), [board])
  const archivedCount = useMemo(() => board.columns.reduce((sum, column) => sum + column.cards.filter((card) => card.archived).length, 0), [board])
  const labelOptions = useMemo(() => uniqueLabels(board), [board])
  const assigneeOptions = useMemo(
    () => [...new Set(board.columns.flatMap((column) => column.cards.flatMap((card) => card.assignees ?? [])))].sort((a, b) => a.localeCompare(b)),
    [board],
  )
  const taskFilters = useMemo<TaskFilterValues>(
    () => (filterPagePath === path ? { priorityFilter, typeFilter, assigneeFilter: showAssignees ? assigneeFilter : 'all', labelFilter, stateFilter, searchPattern } : defaultTaskFilters),
    [assigneeFilter, filterPagePath, labelFilter, path, priorityFilter, searchPattern, showAssignees, stateFilter, typeFilter],
  )
  const search = useMemo(() => compileSearchRegex(taskFilters.searchPattern), [taskFilters.searchPattern])
  const filtersApplied = hasAppliedFilters(taskFilters, search.regex)
  const cardMatchesFilter = useMemo(
    () => (card: Card, column: Board['columns'][number]) => matchesKanbanCardFilters(card, column, taskFilters, search.regex, showAssignees),
    [search.regex, showAssignees, taskFilters],
  )
  const visibleColumns = useMemo(
    () => board.columns
      .map((column, columnIndex) => ({
        column,
        columnIndex,
        cards: column.cards
          .map((card, cardIndex) => ({ card, cardIndex }))
          .filter(({ card }) => cardMatchesFilter(card, column)),
      })),
    [board.columns, cardMatchesFilter],
  )
  const shownCardCount = useMemo(
    () => visibleColumns.reduce((sum, column) => sum + column.cards.length, 0),
    [visibleColumns],
  )
  const showFilteredCount = filtersApplied || shownCardCount !== cardCount
  const tableCards = useMemo(
    () => visibleColumns
      .flatMap(({ column, columnIndex, cards }) => cards.map(({ card, cardIndex }) => ({ card, cardIndex, column, columnIndex })))
      .sort((a, b) => priorityRank(a.card.priority) - priorityRank(b.card.priority) || a.card.title.localeCompare(b.card.title)),
    [visibleColumns],
  )

  useEffect(() => {
    setBoard(initial)
  }, [initial, path])

  // The board owns its filter scope, so inline filters work without the task panel.
  useEffect(() => {
    setTaskFilterPath(path)
  }, [path, setTaskFilterPath])

  const linkedTaskKey = searchParams.get('task')
  useEffect(() => {
    if (!linkedTaskKey) return
    for (let columnIndex = 0; columnIndex < board.columns.length; columnIndex += 1) {
      const cardIndex = board.columns[columnIndex].cards.findIndex(
        (card) => card.id === linkedTaskKey || card.uid === linkedTaskKey,
      )
      if (cardIndex >= 0) {
        setActiveCard({ columnIndex, cardIndex })
        return
      }
    }
  }, [board.columns, linkedTaskKey])

  useEffect(() => {
    setMetaTitle(title || pageNameFromPath(path))
    setMetaIcon(icon || '')
    const taskIdSettings = taskIdSettingsFromFrontmatter(frontmatter, title || path)
    setTaskIdsEnabled(taskIdSettings.enabled)
    setTaskIdPrefix(taskIdSettings.prefix)
    setMetaEditing(false)
  }, [frontmatter, icon, path, title])

  useEffect(() => {
    if (!showAssignees) {
      setUsers([])
      return
    }

    let cancelled = false
    api.users()
      .then((result) => {
        if (!cancelled) setUsers(result.users.map((user) => user.username))
      })
      .catch(() => {
        if (!cancelled) setUsers([])
      })
    return () => {
      cancelled = true
    }
  }, [showAssignees])

  const update = async (next: Board) => {
    if (!mayWrite) return
    const sorted = sortBoardByPriority(next)
    setBoard(sorted)
    setSaving(true)
    try {
      const updated = await api.saveKanban(path, sorted)
      setBoard(updated.board)
      onPageChange?.(updated)
    } finally {
      setSaving(false)
    }
  }

  const addComment = async (input: { taskId?: string; cardUid?: string; columnId?: string; index?: number; body: string; clearWaiting?: boolean }) => {
    if (!mayWrite) return
    setSaving(true)
    try {
      const updated = await api.addTaskComment(path, input)
      setBoard(updated.board)
      onPageChange?.(updated)
    } finally {
      setSaving(false)
    }
  }

  const updateComment = async (commentId: string, body: string) => {
    if (!mayWrite) return
    setSaving(true)
    try {
      const updated = await api.updateTaskComment(path, commentId, body)
      setBoard(updated.board)
      onPageChange?.(updated)
    } finally {
      setSaving(false)
    }
  }

  const deleteComment = async (commentId: string) => {
    if (!mayWrite) return
    setSaving(true)
    try {
      const updated = await api.deleteTaskComment(path, commentId)
      setBoard(updated.board)
      onPageChange?.(updated)
    } finally {
      setSaving(false)
    }
  }

  const addColumn = () => {
    if (!mayWrite) return
    const title = newColumnTitle.trim()
    if (!title) return
    void update({ columns: [...board.columns, { ...createKanbanColumn(title, board.columns), icon: defaultColumnIcon(title) }] })
    setAddingColumn(false)
    setNewColumnTitle('')
  }

  const saveMeta = async () => {
    if (!mayWrite) return
    const cleanTitle = metaTitle.trim()
    if (!cleanTitle) return
    setSaving(true)
    try {
      const currentTaskIdSettings = taskIdSettingsFromFrontmatter(frontmatter, title || path)
      const nextTaskIdSettings = { enabled: taskIdsEnabled, prefix: normalizeTaskIdPrefix(taskIdPrefix || cleanTitle) }
      const patch: Record<string, unknown> = {
        title: cleanTitle,
        icon: metaIcon || undefined,
      }
      if (currentTaskIdSettings.enabled !== nextTaskIdSettings.enabled || currentTaskIdSettings.prefix !== nextTaskIdSettings.prefix) patch.taskIds = nextTaskIdSettings

      const updated = await api.patchPageMeta(path, patch)
      if (updated.board) setBoard(updated.board)
      onPageChange?.({ ...updated, board: updated.board ?? board })
      setMetaEditing(false)
    } finally {
      setSaving(false)
    }
  }

  const moveCard = (fromColumn: number, fromCard: number, toColumn: number) => {
    if (!mayWrite || fromColumn === toColumn) return
    const next = structuredClone(board)
    const [card] = next.columns[fromColumn].cards.splice(fromCard, 1)
    next.columns[toColumn].cards.push(card)
    void update(next)
  }

  const quickAddCard = (cardTitle: string, type: CardType, columnIndex: number, description?: string) => {
    if (!mayWrite || !board.columns[columnIndex]) return
    const next = structuredClone(board)
    next.columns[columnIndex].cards.push({ title: cardTitle, type, description, assignees: [], labels: [] })
    void update(next)
  }

  const dismissWaiting = (target: IndexedCard) => {
    if (!mayWrite) return
    const next = structuredClone(board)
    const current = next.columns[target.columnIndex]?.cards[target.cardIndex]
    if (!current) return
    current.waiting = undefined
    void update(next)
  }

  const replyWaiting = async (target: IndexedCard, body: string) => {
    await addComment({
      taskId: target.card.id,
      cardUid: target.card.uid,
      columnId: target.column.id,
      index: target.cardIndex,
      body,
      clearWaiting: true,
    })
  }

  const closeActiveCard = () => {
    setActiveCard(null)
    if (searchParams.has('task')) {
      const nextParams = new URLSearchParams(searchParams)
      nextParams.delete('task')
      setSearchParams(nextParams, { replace: true })
    }
  }

  const activeDialogColumn = activeCard ? board.columns[activeCard.columnIndex] : undefined
  const activeDialogCard = activeCard && activeDialogColumn ? activeDialogColumn.cards[activeCard.cardIndex] : undefined

  const moveColumn = (fromColumn: number, targetColumn: number, position: 'before' | 'after') => {
    if (!mayWrite || fromColumn === targetColumn) return
    const next = structuredClone(board)
    const [column] = next.columns.splice(fromColumn, 1)
    let insertIndex = position === 'before' ? targetColumn : targetColumn + 1
    if (fromColumn < insertIndex) insertIndex -= 1
    next.columns.splice(Math.max(0, Math.min(insertIndex, next.columns.length)), 0, column)
    void update(next)
  }

  const archiveDone = () => {
    if (!mayWrite) return
    const next = structuredClone(board)
    let changed = false
    for (const column of next.columns) {
      if (!isDoneColumn(column)) continue
      for (const card of column.cards) {
        if (!card.archived) {
          card.archived = true
          changed = true
        }
      }
    }
    if (changed) void update(next)
  }

  const openCapture = () => {
    if (!mayWrite) return
    if (!captureOpen) captureReturnFocus.current = document.activeElement
    setCaptureOpen(true)
  }

  const closeCapture = () => {
    setCaptureOpen(false)
    if (captureReturnFocus.current instanceof HTMLElement) captureReturnFocus.current.focus()
  }

  // `C` opens the capture slip, unless the user is typing, holds a modifier, or a dialog is open.
  useEffect(() => {
    if (!mayWrite) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'c' || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement) || document.querySelector('[aria-modal="true"], [role="dialog"]')) return
      event.preventDefault()
      captureReturnFocus.current = document.activeElement
      setCaptureOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mayWrite])

  const acceptColumnDrag = (event: React.DragEvent) => {
    if (!mayWrite) return
    if (getActiveColumnReorderSource() === null && !hasColumnDragPayload(event.dataTransfer)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  const filterBar = <BoardFilterBar assignees={assigneeOptions} labels={labelOptions} showAssignees={showAssignees} />

  return (
    <section
      ref={boardSectionRef}
      className="relative flex h-full min-h-0 flex-col transition-transform duration-150"
      onDragEnter={acceptColumnDrag}
      onDragOver={acceptColumnDrag}
      style={zoomOutProgress > 0 ? { transform: `scale(${1 - zoomOutProgress * 0.05})` } : undefined}
    >
      <h1 className="sr-only">{displayTitle}</h1>
      <RailSlot>
        {mayWrite && <RailButton active={captureOpen} icon={<Plus size={20} strokeWidth={2.5} />} label="New task" short="Task" shortcut="C" tone="cta" onClick={() => (captureOpen ? closeCapture() : openCapture())} />}
        {viewOptions.map(({ id, label, Icon }) => (
          <RailButton key={id} active={viewMode === id} icon={<Icon size={18} />} label={`${label} view`} short={label} only="desktop" onClick={() => setViewMode(id)} />
        ))}
        <RailMenu
          active={activeFilterCount > 0}
          badge={activeFilterCount}
          icon={<Filter size={18} />}
          label="Filter tasks"
          only="desktop"
          onOpenChange={setFiltersOpen}
          open={filtersOpen}
          popoverClassName="w-[380px] p-0 [&>div]:border-0 [&>div]:shadow-none"
        >
          {filterBar}
        </RailMenu>
        <RailMenu icon={<MoreVertical size={18} />} label="Board options" short="More" popoverClassName="w-[240px]">
          {(close) => (
            <>
              <div className="mb-1 grid grid-cols-3 gap-1 min-[900px]:hidden" role="group" aria-label="Board view">
                {viewOptions.map(({ id, label, Icon }) => (
                  <button key={id} aria-pressed={viewMode === id} className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-semibold transition ${viewMode === id ? 'bg-text text-content' : 'text-text-muted hover:bg-surface-hover'}`} onClick={() => { setViewMode(id); close() }} type="button">
                    <Icon size={15} /> {label}
                  </button>
                ))}
              </div>
              <div className="min-[900px]:hidden">
                <RailMenuItem icon={<Filter size={15} />} onSelect={() => { close(); setFiltersOpen(true) }}>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</RailMenuItem>
              </div>
              <RailMenuItem icon={<ListChecks size={15} />} onSelect={() => { close(); openTasks() }}>Task overview</RailMenuItem>
              {mayWrite ? (
                <>
                  {railMenuDivider}
                  <RailMenuItem icon={<Settings size={15} />} onSelect={() => { close(); setMetaEditing(true) }}>Edit title, icon, task IDs</RailMenuItem>
                  {viewMode !== 'agentic' && <RailMenuItem icon={<Plus size={15} />} onSelect={() => { close(); setAddingColumn(true) }}>Add column</RailMenuItem>}
                  <RailMenuItem icon={<Archive size={15} />} onSelect={() => { close(); archiveDone() }}>Archive shipped</RailMenuItem>
                </>
              ) : (
                <div className="px-3 py-2 text-xs text-text-muted">Read only</div>
              )}
            </>
          )}
        </RailMenu>
      </RailSlot>
      {saving && <span className="pointer-events-none absolute right-4 top-5 z-20 rounded-full border-[1.5px] border-chrome-edge bg-chrome px-2.5 py-0.5 font-mono text-[11px] text-text-muted backdrop-blur-md">Saving...</span>}

      <div
        ref={boardScrollRef}
        className={`board-scroll board-grid-bg flex min-h-0 flex-1 flex-col overflow-x-hidden ${
          roundtableFits ? 'overflow-y-hidden' : 'overflow-y-auto'
        } ${viewMode === 'agentic' ? '' : 'px-4 pb-5 pt-16 sm:px-6 md:px-8'}`}
      >
      {mayWrite && metaEditing && (
        <Sheet title="Board settings" width="max-w-2xl" onClose={() => setMetaEditing(false)}>
          <div className="space-y-5 p-4 sm:p-5">
            <div className="space-y-1.5">
              <label htmlFor="board-meta-title" className="block text-xs font-semibold uppercase tracking-wide text-text-muted">Title</label>
              <input
                id="board-meta-title"
                value={metaTitle}
                onChange={(event) => setMetaTitle(event.target.value)}
                placeholder="Board title"
                className="w-full rounded border border-border bg-input px-3 py-2 text-lg font-semibold text-text outline-none transition focus:border-accent"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label className="block text-xs font-semibold uppercase tracking-wide text-text-muted">Icon</label>
                <span className="flex items-center gap-2 text-xs text-text-muted">
                  Selected
                  <span className="grid size-9 place-items-center rounded-md border border-border bg-input text-xl">
                    <PageIcon icon={metaIcon} fallback="board" />
                  </span>
                </span>
              </div>
              <div className="rounded-md border border-border bg-input p-2">
                <IconPicker onSelect={setMetaIcon} />
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wide text-text-muted">Task IDs</label>
              <div className="rounded-md border border-border bg-input p-3">
                <label className="mb-3 flex items-start gap-3 text-sm text-text">
                  <input
                    checked={taskIdsEnabled}
                    className="mt-1 size-4 accent-accent"
                    onChange={(event) => setTaskIdsEnabled(event.target.checked)}
                    type="checkbox"
                  />
                  <span>
                    <span className="block font-semibold">Automatic task IDs</span>
                    <span className="block text-xs text-text-muted">Disabled by default. Existing IDs stay unchanged; new IDs use this board prefix.</span>
                  </span>
                </label>
                <label className="grid gap-1 text-xs text-text-muted">
                  ID prefix
                  <input
                    value={taskIdPrefix}
                    onChange={(event) => setTaskIdPrefix(event.target.value.toUpperCase())}
                    className="w-full rounded border border-border bg-card px-3 py-2 text-sm font-semibold tracking-wide text-text outline-none transition focus:border-accent"
                    placeholder="TASK"
                  />
                </label>
                <p className="mt-2 text-xs text-text-muted">Example next ID format: <span className="font-semibold text-text">[{normalizeTaskIdPrefix(taskIdPrefix || metaTitle)}-1]</span></p>
              </div>
            </div>

            <div className="flex gap-2 border-t border-border pt-4">
              <Button variant="primary" onClick={() => void saveMeta()}>Save changes</Button>
              <Button onClick={() => setMetaEditing(false)}>Cancel</Button>
            </div>
          </div>
        </Sheet>
      )}
      {mayWrite && addingColumn && (
        <Sheet title="Add column" width="max-w-md" onClose={() => setAddingColumn(false)}>
          <form
            className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center"
            onSubmit={(event) => {
              event.preventDefault()
              addColumn()
            }}
          >
            <input
              autoFocus
              className="min-w-0 flex-1 rounded-full border-[1.5px] border-accent bg-input px-3.5 py-2 text-sm text-text outline-none"
              value={newColumnTitle}
              onChange={(event) => setNewColumnTitle(event.target.value)}
              placeholder="Column title"
            />
            <Button className="w-full justify-center sm:w-auto" type="submit">Add</Button>
          </form>
        </Sheet>
      )}
      {viewMode === 'agentic' ? (
        <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col">
          <Roundtable
            board={board}
            filtered={filtersApplied}
            stacked={roundtableStacked}
            visibleColumns={visibleColumns}
            editable={mayWrite}
            onOpenCard={setActiveCard}
            onMove={moveCard}
            onReplyWaiting={replyWaiting}
            onDismissWaiting={dismissWaiting}
          />
        </div>
      ) : viewMode === 'board' ? (
        <div className="workspace-scroll min-h-0 flex-1 overflow-x-auto overflow-y-visible pb-3 pr-2">
          <div className="grid min-w-0 grid-cols-1 items-start gap-3 sm:w-max sm:grid-flow-col sm:auto-cols-[280px] sm:grid-cols-none sm:gap-4">
            {visibleColumns.map(({ column, columnIndex, cards }) => (
              <KanbanColumn
                key={`${column.id}-${columnIndex}`}
                column={column}
                columnIndex={columnIndex}
                board={board}
                editable={mayWrite}
                availableLabels={labelOptions}
                visibleCards={cards}
                showAssignees={showAssignees}
                users={users}
                onUpdate={update}
                onMove={moveCard}
                onMoveColumn={moveColumn}
                onAddComment={addComment}
                onUpdateComment={updateComment}
                onDeleteComment={deleteComment}
              />
            ))}
          </div>
        </div>
      ) : (
        <KanbanTableView board={board} editable={mayWrite} availableLabels={labelOptions} rows={tableCards} showAssignees={showAssignees} users={users} onUpdate={update} onAddComment={addComment} onUpdateComment={updateComment} onDeleteComment={deleteComment} />
      )}
      {shownCardCount === 0 && viewMode !== 'agentic' && (
        <div className="mt-5 rounded-2xl border-2 border-dashed border-edge bg-card p-6 text-center text-sm text-text-muted">
          No tasks match the current filters.
        </div>
      )}
      {activeCard && activeDialogColumn && activeDialogCard && (
        <KanbanCardDialog
          card={activeDialogCard}
          editable={mayWrite}
          availableLabels={labelOptions}
          columns={board.columns}
          columnIndex={activeCard.columnIndex}
          onMoveColumn={(targetColumnIndex) => {
            moveCard(activeCard.columnIndex, activeCard.cardIndex, targetColumnIndex)
            closeActiveCard()
          }}
          onDismissWaiting={() => {
            dismissWaiting({
              card: activeDialogCard,
              cardIndex: activeCard.cardIndex,
              column: activeDialogColumn,
              columnIndex: activeCard.columnIndex,
            })
          }}
          onClose={closeActiveCard}
          onAddComment={(body, clearWaiting) =>
            addComment({
              taskId: activeDialogCard.id,
              cardUid: activeDialogCard.uid,
              columnId: activeDialogColumn.id,
              index: activeCard.cardIndex,
              body,
              clearWaiting,
            })
          }
          onUpdateComment={updateComment}
          onDeleteComment={deleteComment}
          onSave={(patch) => {
            const next = structuredClone(board)
            const current = next.columns[activeCard.columnIndex]?.cards[activeCard.cardIndex]
            if (!current) return
            next.columns[activeCard.columnIndex].cards[activeCard.cardIndex] = {
              ...current,
              assignees: current.assignees ?? [],
              labels: current.labels ?? [],
              ...patch,
            }
            void update(next)
          }}
          open
          showAssignees={showAssignees}
          users={users}
        />
      )}
      </div>

      {zoomOutProgress > 0 && (
        <div className="pointer-events-none absolute bottom-12 left-1/2 z-40 w-56 -translate-x-1/2 overflow-hidden rounded-full border-[1.5px] border-accent bg-card/95 px-3.5 py-2 text-center shadow-hard">
          <span className="block text-xs font-semibold text-text-heading">Zooming out to Mind Map...</span>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface">
            <div className="h-full w-full origin-left rounded-full bg-accent" style={{ transform: `scaleX(${zoomOutProgress})` }} />
          </div>
        </div>
      )}
      {mayWrite && captureOpen && <CaptureSlip board={board} draft={capture} onChange={setCapture} onClose={closeCapture} onSubmit={quickAddCard} />}
      {/* The Roundtable keeps each count on the object that owns it, so it has no footer. */}
      {viewMode !== 'agentic' && (
      <footer className="flex h-9 shrink-0 items-center justify-between gap-3 border-t border-border bg-content px-4 font-mono text-[11px] text-text-muted md:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span>{showFilteredCount ? `${shownCardCount}/${cardCount} shown` : `${cardCount - doneCount - archivedCount} open`}</span>
          <span>{doneCount} shipped</span>
          {archivedCount > 0 && <span>{archivedCount} archived</span>}
        </div>
        <div className="shrink-0">
          {viewMode === 'board' ? 'Kanban' : 'Table'}
        </div>
      </footer>
      )}
    </section>
  )
}

function KanbanTableView({
  board,
  editable,
  availableLabels,
  rows,
  showAssignees,
  users,
  onUpdate,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
}: {
  board: Board
  editable: boolean
  availableLabels: string[]
  rows: Array<{ card: Card; cardIndex: number; column: Board['columns'][number]; columnIndex: number }>
  showAssignees: boolean
  users: string[]
  onUpdate: (board: Board) => void
  onAddComment: (input: { taskId?: string; cardUid?: string; columnId?: string; index?: number; body: string; clearWaiting?: boolean }) => Promise<void>
  onUpdateComment: (commentId: string, body: string) => Promise<void>
  onDeleteComment: (commentId: string) => Promise<void>
}) {
  const [editing, setEditing] = useState<null | { cardIndex: number; columnIndex: number }>(null)
  const defaultColumnIndex = Math.max(0, board.columns.findIndex((column) => column.status === 'backlog'))
  const [adding, setAdding] = useState(false)
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskColumn, setNewTaskColumn] = useState(defaultColumnIndex)
  const [newTaskType, setNewTaskType] = useState<CardType>('task')
  const [newTaskPriority, setNewTaskPriority] = useState<CardPriority | undefined>()
  const [newTaskAssignees, setNewTaskAssignees] = useState<string[]>([])
  const editingColumn = editing ? board.columns[editing.columnIndex] : undefined
  const editingCard = editing && editingColumn ? editingColumn.cards[editing.cardIndex] : undefined

  const updateCard = (patch: Partial<Card>) => {
    if (!editable || !editing) return
    const next = structuredClone(board)
    const current = next.columns[editing.columnIndex]?.cards[editing.cardIndex]
    if (!current) return
    next.columns[editing.columnIndex].cards[editing.cardIndex] = { ...current, assignees: current.assignees ?? [], labels: current.labels ?? [], ...patch }
    onUpdate(next)
  }

  const addTask = () => {
    if (!editable) return
    const title = newTaskTitle.trim()
    if (!title || !board.columns[newTaskColumn]) return
    const next = structuredClone(board)
    next.columns[newTaskColumn].cards.push({ title, type: newTaskType, priority: newTaskPriority, assignees: newTaskAssignees, labels: [] })
    onUpdate(next)
    setNewTaskTitle('')
    setNewTaskType('task')
    setNewTaskPriority(undefined)
    setNewTaskAssignees([])
    setAdding(false)
  }

  const resetAddTask = () => {
    setAdding(false)
    setNewTaskTitle('')
    setNewTaskColumn(defaultColumnIndex)
    setNewTaskType('task')
    setNewTaskPriority(undefined)
    setNewTaskAssignees([])
  }

  const toggleNewAssignee = (username: string) => {
    setNewTaskAssignees((current) => current.includes(username) ? current.filter((name) => name !== username) : [...current, username])
  }

  return (
    <div className="relative mb-1 mr-1 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border-[1.5px] border-edge bg-card shadow-hard">
      <div className="workspace-scroll min-h-0 flex-1 overflow-auto">
      <table className="min-w-[680px] w-full border-collapse text-left text-sm">
        <thead className="sticky top-0 z-10 bg-panel text-xs uppercase tracking-wide text-text-muted">
          <tr>
            <th className="border-b border-border px-3 py-2 font-semibold">Task</th>
            <th className="border-b border-border px-3 py-2 font-semibold">Column</th>
            <th className="border-b border-border px-3 py-2 font-semibold">Priority</th>
            {showAssignees && <th className="border-b border-border px-3 py-2 font-semibold">Assignees</th>}
            <th className="border-b border-border px-3 py-2 font-semibold">State</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ card, cardIndex, column, columnIndex }) => (
            <tr
              key={`${column.id}-${card.id ?? `${card.title}-${cardIndex}`}`}
              className="cursor-pointer border-b border-border/70 transition hover:bg-accent/8"
              onClick={() => setEditing({ cardIndex, columnIndex })}
            >
              <td className="max-w-[320px] px-3 py-2 align-middle">
                <span className="mb-1 flex flex-wrap gap-1">
                  {card.id && <span className="rounded-full border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">{card.id}</span>}
                  {card.labels?.map((label) => <span key={label} className="rounded-full border border-border bg-input px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">#{label}</span>)}
                </span>
                <span className="flex min-w-0 items-start gap-1.5">
                  <CardTypeIcon className="mt-[3px] size-3.5" title={`${cardTypeLabel(card.type)} card`} type={card.type} />
                  <span className="block break-words text-text">{card.title}</span>
                </span>
                {(card.description || card.comments?.length) && (
                  <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-text-muted">
                    {card.description && <span className="whitespace-nowrap">Details</span>}
                    {!!card.comments?.length && <span className="whitespace-nowrap">{card.comments.length} comment{card.comments.length === 1 ? '' : 's'}</span>}
                  </span>
                )}
              </td>
              <td className="px-3 py-2 align-middle text-text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <PageIcon icon={column.icon} fallback="column" className="size-4" /> {column.title}
                </span>
              </td>
              <td className="px-3 py-2 align-middle">
                <span className="inline-flex items-center gap-1.5 text-text-muted">
                  <span className={`size-2 rounded-full ${priorityColor(card.priority)}`} /> {priorityLabel(card.priority)}
                </span>
              </td>
              {showAssignees && <td className="px-3 py-2 align-middle text-text-muted">{card.assignees?.length ? card.assignees.map((assignee) => `@${assignee}`).join(', ') : 'Unassigned'}</td>}
              <td className="px-3 py-2 align-middle text-text-muted">{card.archived ? 'Archived' : 'Active'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <div className="p-6 text-center text-sm text-text-muted">No cards match the current filters.</div>}
      </div>
      {editable && (
        <div className={`shrink-0 border-t border-border bg-panel ${adding ? 'max-h-[60%] overflow-y-auto p-3' : ''}`}>
          {adding ? (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                addTask()
              }}
            >
              <label className="grid gap-1.5 text-sm font-medium text-text">
                Title
                <input
                  autoFocus
                  className="rounded-xl border border-border bg-card px-3 py-2 text-sm font-normal text-text outline-none transition focus:border-accent"
                  onChange={(event) => setNewTaskTitle(event.target.value)}
                  placeholder="Task title"
                  value={newTaskTitle}
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="grid gap-1.5 text-sm font-medium text-text">
                  <span>Column</span>
                  <SelectMenu
                    ariaLabel="Column"
                    buttonClassName="w-full rounded-xl py-2 font-normal"
                    onChange={(value) => setNewTaskColumn(Number(value))}
                    options={board.columns.map((column, index) => ({ value: String(index), label: column.title }))}
                    value={String(newTaskColumn)}
                  />
                </div>
                <div className="grid gap-1.5 text-sm font-medium text-text">
                  Type
                  <div className="flex rounded-full border border-border bg-card p-0.5">
                    {cardTypeOptions.map((option) => (
                      <button
                        key={option.value}
                        className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-sm font-normal transition ${newTaskType === option.value ? 'bg-accent/15 text-text' : 'text-text-muted hover:text-text'}`}
                        onClick={() => setNewTaskType(option.value)}
                        type="button"
                      >
                        <CardTypeIcon className="size-4" type={option.value} />
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-1.5 text-sm font-medium text-text">
                  <span>Priority</span>
                  <SelectMenu
                    ariaLabel="Priority"
                    buttonClassName="w-full rounded-xl py-2 font-normal"
                    onChange={(value) => setNewTaskPriority(value === 'none' ? undefined : value as CardPriority)}
                    options={[
                      { value: 'none', label: 'No priority', dotClass: priorityColor(undefined) },
                      { value: 'high', label: 'High', dotClass: priorityColor('high') },
                      { value: 'medium', label: 'Medium', dotClass: priorityColor('medium') },
                      { value: 'low', label: 'Low', dotClass: priorityColor('low') },
                    ]}
                    value={newTaskPriority ?? 'none'}
                  />
                </div>
              </div>
              {showAssignees && users.length > 0 && (
                <div className="grid gap-1.5 text-sm font-medium text-text">
                  Assignees
                  <div className="flex flex-wrap gap-1.5">
                    {users.map((username) => {
                      const selected = newTaskAssignees.includes(username)
                      return (
                        <button
                          key={username}
                          className={`flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-normal transition ${selected ? 'border-accent bg-accent/15 text-text' : 'border-border text-text-muted hover:border-accent hover:text-text'}`}
                          onClick={() => toggleNewAssignee(username)}
                          type="button"
                        >
                          <UserIconBadge username={username} className="size-5" />
                          <span>{username}</span>
                          {selected && <Check size={12} className="text-accent" />}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button onClick={resetAddTask} type="button">Cancel</Button>
                <Button type="submit" variant="primary">Add task</Button>
              </div>
            </form>
          ) : (
            <button
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-text-muted transition hover:bg-accent/8 hover:text-text"
              onClick={() => { setNewTaskColumn(defaultColumnIndex); setAdding(true) }}
              type="button"
            >
              <Plus size={14} /> Add task
            </button>
          )}
        </div>
      )}
      {editing && editingColumn && editingCard && (
        <KanbanCardDialog
          card={editingCard}
          editable={editable}
          availableLabels={availableLabels}
          columns={board.columns}
          columnIndex={editing.columnIndex}
          onMoveColumn={(targetColumnIndex) => {
            if (!editable || targetColumnIndex === editing.columnIndex) return
            const next = structuredClone(board)
            const [moved] = next.columns[editing.columnIndex].cards.splice(editing.cardIndex, 1)
            next.columns[targetColumnIndex].cards.push(moved)
            onUpdate(next)
            setEditing(null)
          }}
          onDismissWaiting={() => updateCard({ waiting: undefined })}
          onClose={() => setEditing(null)}
          onAddComment={(body, clearWaiting) => onAddComment({ taskId: editingCard.id, cardUid: editingCard.uid, columnId: editingColumn.id, index: editing.cardIndex, body, clearWaiting })}
          onUpdateComment={onUpdateComment}
          onDeleteComment={onDeleteComment}
          onSave={updateCard}
          open
          showAssignees={showAssignees}
          users={users}
        />
      )}
    </div>
  )
}
