import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import { SPACE_DIR, guestPageVisible, isHiddenPage, isHiddenPageDirectory, normalizePagePath, pageIdFromFrontmatter, readPageMarkdownByPath } from '../lib/files.js'

export const recentsRouter = Router()

export interface RecentPage {
  id?: string
  path: string
  title: string
  icon?: string
  mtime: string
  type: 'page' | 'board'
}

async function collectPages(dir: string, pages: RecentPage[], forGuest = false) {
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
      await collectPages(full, pages, forGuest)
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue

    const rel = path.relative(SPACE_DIR, full).replaceAll(path.sep, '/')
    const pagePath = normalizePagePath(rel)
    if (!pagePath) continue

    try {
      const [file, stat] = await Promise.all([readPageMarkdownByPath(rel, false), fs.stat(full)])
      if (isHiddenPage(rel, file.frontmatter)) continue
      if (forGuest && !(await guestPageVisible(rel, file.frontmatter))) continue
      const title = String(file.frontmatter.title ?? pagePath.split('/').at(-1) ?? pagePath)
      const type = file.frontmatter.kanban === true ? 'board' : 'page'
      const icon = typeof file.frontmatter.icon === 'string' ? file.frontmatter.icon : undefined
      pages.push({ id: pageIdFromFrontmatter(file.frontmatter), path: pagePath, title, icon, mtime: stat.mtime.toISOString(), type })
    } catch {
    }
  }
}

export async function readRecentPages(limit = 10, options?: { forGuest?: boolean }) {
  const pages: RecentPage[] = []
  await collectPages(SPACE_DIR, pages, options?.forGuest === true)
  pages.sort((a, b) => b.mtime.localeCompare(a.mtime))
  return pages.slice(0, Math.min(limit, 50))
}

recentsRouter.get('/', async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 10), 50)
  const forGuest = req.user?.id === 'guest'
  res.json({ pages: await readRecentPages(limit, { forGuest }) })
})
