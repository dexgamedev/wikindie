import fs from 'node:fs/promises'
import path from 'node:path'
import matter from 'gray-matter'
import { Router } from 'express'
import { SPACE_DIR, guestPageVisible, isHiddenPage, isHiddenPageDirectory } from '../lib/files.js'
import { isDoneColumn, normalizeKanbanBoard, parseKanban, parseKanbanColumnMetadata, parseTaskIdSettings } from '../lib/kanban.js'

export const statsRouter = Router()

export interface WorkspaceStats {
  totalPages: number
  totalBoards: number
  totalTasks: number
  doneTasks: number
  archivedTasks: number
  diskSizeBytes: number
  imageCount: number
  imageDiskSizeBytes: number
}

const ATTACHMENTS_DIR = '.wikindie/attachments'

async function collectImageStats(stats: WorkspaceStats) {
  const root = path.join(SPACE_DIR, ATTACHMENTS_DIR)
  let pageDirs
  try {
    pageDirs = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return
  }

  for (const pageDir of pageDirs) {
    if (!pageDir.isDirectory()) continue
    let attachmentDirs
    try {
      attachmentDirs = await fs.readdir(path.join(root, pageDir.name), { withFileTypes: true })
    } catch {
      continue
    }
    for (const attachmentDir of attachmentDirs) {
      if (!attachmentDir.isDirectory()) continue
      try {
        const meta = JSON.parse(await fs.readFile(path.join(root, pageDir.name, attachmentDir.name, 'meta.json'), 'utf8'))
        if (typeof meta.contentType === 'string' && meta.contentType.startsWith('image/')) {
          stats.imageCount++
          stats.imageDiskSizeBytes += Number(meta.size) || 0
        }
      } catch {
        // skip unreadable/missing attachment metadata
      }
    }
  }
}

async function collectStats(dir: string, stats: WorkspaceStats, forGuest = false) {
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '_sections') continue

    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      const rel = path.relative(SPACE_DIR, full).replaceAll(path.sep, '/')
      if (await isHiddenPageDirectory(rel)) continue
      await collectStats(full, stats, forGuest)
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue

    try {
      const [raw, fileStat] = await Promise.all([fs.readFile(full, 'utf8'), fs.stat(full)])
      const parsed = matter(raw)
      const rel = path.relative(SPACE_DIR, full).replaceAll(path.sep, '/')
      if (isHiddenPage(rel, parsed.data)) continue
      if (forGuest && !(await guestPageVisible(rel, parsed.data))) continue
      stats.diskSizeBytes += fileStat.size
      if (parsed.data.kanban === true) {
        stats.totalBoards++
        const board = normalizeKanbanBoard(parseKanban(parsed.content), parseTaskIdSettings(parsed.data), parseKanbanColumnMetadata(parsed.data))
        for (const col of board.columns) {
          const activeCards = col.cards.filter((card) => !card.archived)
          stats.totalTasks += activeCards.length
          stats.archivedTasks += col.cards.length - activeCards.length
          if (isDoneColumn(col)) stats.doneTasks += activeCards.length
        }
      } else {
        stats.totalPages++
      }
    } catch {
      // skip unreadable files
    }
  }
}

export async function readWorkspaceStats(options?: { forGuest?: boolean }) {
  const stats: WorkspaceStats = { totalPages: 0, totalBoards: 0, totalTasks: 0, doneTasks: 0, archivedTasks: 0, diskSizeBytes: 0, imageCount: 0, imageDiskSizeBytes: 0 }
  const forGuest = options?.forGuest === true
  await Promise.all([collectStats(SPACE_DIR, stats, forGuest), collectImageStats(stats)])
  return stats
}

statsRouter.get('/', async (req, res) => {
  const stats = await readWorkspaceStats({ forGuest: req.user?.id === 'guest' })
  res.json({ stats })
})
