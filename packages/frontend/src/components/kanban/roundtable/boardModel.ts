import type { KanbanCard, KanbanColumn } from '../../../lib/api'
import { isDoneColumn } from '../../../lib/kanban'
import { cardAgentName } from '../../ui/AgentBadge'

export interface IndexedCard {
  card: KanbanCard
  cardIndex: number
  column: KanbanColumn
  columnIndex: number
}

export type VisibleColumns = Array<{ column: KanbanColumn; columnIndex: number; cards: Array<{ card: KanbanCard; cardIndex: number }> }>

export const cardKey = (item: IndexedCard) => item.card.uid ?? item.card.id ?? `${item.columnIndex}:${item.cardIndex}`

export const versionLabelPattern = /^v\d+(?:\.\d+)*$/i

function parseVersionParts(label: string) {
  return label.replace(/^v/i, '').split('.').map((part) => Number(part) || 0)
}

export function compareVersionLabelsDesc(a: string, b: string) {
  const pa = parseVersionParts(a)
  const pb = parseVersionParts(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0)
    if (diff !== 0) return diff
  }
  return a.localeCompare(b)
}

export function cardTimestamp(card: KanbanCard) {
  if (card.completedAt) return card.completedAt
  let latest = ''
  let latestMs = 0
  for (const comment of card.comments ?? []) {
    const value = comment.updatedAt ?? comment.createdAt
    const ms = Date.parse(value)
    if (!Number.isNaN(ms) && ms > latestMs) {
      latestMs = ms
      latest = value
    }
  }
  return latest || undefined
}

// Markdown to one plain line: drops images, keeps link text, strips syntax characters.
export function plainText(markdown: string) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+\.|>|#{1,6})\s+/gm, '')
    .replace(/[`*_~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function cardShippedSnippet(card: KanbanCard) {
  if (card.summary?.trim()) return card.summary.trim()
  const last = card.comments?.at(-1)?.body ?? ''
  return plainText(last.split(/\r?\n/).find((line) => line.trim()) ?? '')
}

export function releaseLabelForCard(card: KanbanCard) {
  const versionTags = (card.labels ?? []).filter((label) => versionLabelPattern.test(label))
  return versionTags.length ? versionTags.sort(compareVersionLabelsDesc)[0] : null
}

export type DateBucket = 'Today' | 'Yesterday' | 'This week' | 'Earlier'

export function dateBucketForIso(iso?: string): DateBucket {
  const time = iso ? Date.parse(iso) : Number.NaN
  if (Number.isNaN(time)) return 'Earlier'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (time >= startOfToday) return 'Today'
  if (time >= startOfToday - 86_400_000) return 'Yesterday'
  if (time >= startOfToday - 6 * 86_400_000) return 'This week'
  return 'Earlier'
}

export interface AgentGroup {
  key: string
  name: string
  items: IndexedCard[]
}

// Splits the filtered board into the four places a task can live on the Roundtable.
export function splitBoard(visibleColumns: VisibleColumns) {
  const waiting: IndexedCard[] = []
  const working: IndexedCard[] = []
  const queued: IndexedCard[] = []
  const shipped: IndexedCard[] = []

  for (const { column, columnIndex, cards } of visibleColumns) {
    for (const { card, cardIndex } of cards) {
      const entry: IndexedCard = { card, cardIndex, column, columnIndex }
      if (isDoneColumn(column)) shipped.push(entry)
      else if (card.waiting) waiting.push(entry)
      else if (column.status === 'in_progress') working.push(entry)
      else queued.push(entry)
    }
  }

  waiting.sort((a, b) => Date.parse(a.card.waiting?.at ?? '') - Date.parse(b.card.waiting?.at ?? ''))
  // Next Up leads, Backlog trails, custom queues keep board order in between (sort is stable).
  const queueRank = (column: KanbanColumn) => (column.status === 'next' ? 0 : column.status === 'backlog' ? 2 : 1)
  queued.sort((a, b) => queueRank(a.column) - queueRank(b.column))
  shipped.sort((a, b) => (Date.parse(cardTimestamp(b.card) ?? '') || 0) - (Date.parse(cardTimestamp(a.card) ?? '') || 0))
  const shippedToday = shipped.filter((item) => dateBucketForIso(cardTimestamp(item.card)) === 'Today').length

  const groups = new Map<string, AgentGroup>()
  for (const item of working) {
    const name = cardAgentName(item.card, 'active') || 'Unassigned'
    const key = name.toLowerCase()
    const group = groups.get(key) ?? { key, name, items: [] }
    group.items.push(item)
    groups.set(key, group)
  }
  // The primary task, shown on the seat, is the latest one the agent started.
  for (const group of groups.values()) group.items.sort((a, b) => (Date.parse(b.card.startedAt ?? '') || 0) - (Date.parse(a.card.startedAt ?? '') || 0))

  return { waiting, working, queued, shipped, shippedToday, agentGroups: [...groups.values()] }
}
