import type { KanbanBoard, KanbanColumn, KanbanColumnStatus } from './api'
import { priorityRank } from './priority'

let activeDragSourceColumn: number | null = null
let activeColumnReorderSource: number | null = null

const kanbanColumnDragType = 'application/x-wikindie-kanban-column'

export const kanbanColumnStatusOptions: Array<{ value: KanbanColumnStatus; label: string }> = [
  { value: 'backlog', label: 'Backlog' },
  { value: 'next', label: 'Next Up' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'done', label: 'Done' },
  { value: 'custom', label: 'Custom' },
]

export function inferColumnStatus(title: string): KanbanColumnStatus {
  const clean = title.trim().toLowerCase()
  if (clean === 'backlog') return 'backlog'
  if (clean === 'next up') return 'next'
  if (clean === 'in progress') return 'in_progress'
  if (clean === 'done') return 'done'
  return 'custom'
}

function slugifyColumnId(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'column'
}

function columnIdForStatus(title: string, status: KanbanColumnStatus) {
  return status === 'custom' ? slugifyColumnId(title) : status.replace('_', '-')
}

function uniqueColumnId(base: string, columns: KanbanColumn[]) {
  const used = new Set(columns.map((column) => column.id))
  let id = slugifyColumnId(base)
  let next = 2
  while (used.has(id)) id = `${slugifyColumnId(base)}-${next++}`
  return id
}

export function createKanbanColumn(title: string, columns: KanbanColumn[]): KanbanColumn {
  const status = inferColumnStatus(title)
  return {
    id: uniqueColumnId(columnIdForStatus(title, status), columns),
    title,
    status,
    cards: [],
  }
}

export function isDoneColumn(column: Pick<KanbanColumn, 'status'>) {
  return column.status === 'done'
}

/** Columns a card may move to from its lifecycle buttons. Shipping is only offered once work has started. */
export function cardTargets(columns: Array<Pick<KanbanColumn, 'status'>>, columnIndex: number): { promote?: number; start?: number; defer?: number; ship?: number } {
  const first = (status: KanbanColumnStatus) => {
    const index = columns.findIndex((column) => column.status === status)
    return index < 0 ? undefined : index
  }
  const status = columns[columnIndex]?.status
  if (!status || status === 'done') return {}
  if (status === 'in_progress') return { ship: first('done') }
  if (status === 'backlog') return { promote: first('next') ?? first('custom'), start: first('in_progress') }
  return { start: first('in_progress'), defer: first('backlog') }
}

export function setActiveDragSource(columnIndex: number | null) {
  activeDragSourceColumn = columnIndex
}

export function getActiveDragSource() {
  return activeDragSourceColumn
}

export function setActiveColumnReorderSource(columnIndex: number | null) {
  activeColumnReorderSource = columnIndex
}

export function getActiveColumnReorderSource() {
  return activeColumnReorderSource
}

export function setColumnDragPayload(dataTransfer: DataTransfer, columnIndex: number) {
  dataTransfer.effectAllowed = 'move'
  dataTransfer.setData(kanbanColumnDragType, String(columnIndex))
  setActiveColumnReorderSource(columnIndex)
}

export function hasColumnDragPayload(dataTransfer: DataTransfer) {
  return Array.from(dataTransfer.types).includes(kanbanColumnDragType)
}

export function getColumnDragPayload(dataTransfer: DataTransfer) {
  const raw = dataTransfer.getData(kanbanColumnDragType)
  if (!raw.trim()) return activeColumnReorderSource
  const index = Number(raw)
  return Number.isInteger(index) && index >= 0 ? index : activeColumnReorderSource
}

function cardRecencyTimestamp(card: KanbanBoard['columns'][number]['cards'][number]) {
  if (card.completedAt) {
    const time = Date.parse(card.completedAt)
    if (!Number.isNaN(time)) return time
  }
  if (card.comments?.length) {
    let latest = 0
    for (const comment of card.comments) {
      const time = Date.parse(comment.updatedAt ?? comment.createdAt)
      if (!Number.isNaN(time) && time > latest) latest = time
    }
    if (latest > 0) return latest
  }
  return 0
}

export function sortBoardByPriority(board: KanbanBoard): KanbanBoard {
  return {
    columns: board.columns.map((column) => ({
      ...column,
      cards: isDoneColumn(column)
        ? column.cards
            .map((card, index) => ({ card, index, recency: cardRecencyTimestamp(card) }))
            .sort((a, b) => b.recency - a.recency || a.index - b.index)
            .map(({ card }) => card)
        : column.cards
            .map((card, index) => ({ card, index }))
            .sort((a, b) => priorityRank(a.card.priority) - priorityRank(b.card.priority) || a.index - b.index)
            .map(({ card }) => card),
    })),
  }
}
