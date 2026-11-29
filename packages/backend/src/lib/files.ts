import fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import matter from 'gray-matter'
import { AppError, notFound } from './errors.js'
import { AGENT_RULES_MARKER, agentRules, defaultAgentInstructions, defaultSpaceFiles } from './defaultSpace.js'
import { normalizeIcon } from './icons.js'
import {
  defaultKanbanBoard,
  defaultKanbanFrontmatter,
  isDoneColumn,
  normalizeKanbanBoard,
  parseKanban,
  parseKanbanColumnMetadata,
  parseTaskComments,
  parseTaskIdSettings,
  serializeKanban,
  withKanbanColumnMetadata,
  type CardPriority,
  type CardType,
  type TaskComment,
  type KanbanColumnStatus,
} from './kanban.js'

export const SPACE_DIR = path.resolve(process.env.SPACE_DIR ?? './space')

export interface MarkdownFile {
  content: string
  frontmatter: Record<string, unknown>
}

export interface PageSection {
  title: string
  path: string
}

export interface PageBundle extends MarkdownFile {
  id: string
  path: string
  type: 'page' | 'board'
  diskSizeBytes: number
  sections: Array<{ title: string; path: string; content: string }>
}

export interface BoardSummaryColumn {
  id: string
  title: string
  status: KanbanColumnStatus
  icon?: string
  total: number
  active: number
  done: number
  archived: number
}

export interface BoardSummary {
  id?: string
  path: string
  title: string
  icon?: string
  columns: BoardSummaryColumn[]
  totalCards: number
  activeCards: number
  doneCards: number
  archivedCards: number
}

export interface TaskInfo {
  uid?: string
  id?: string
  title: string
  description?: string
  comments?: TaskComment[]
  priority?: CardPriority
  type?: CardType
  assignees: string[]
  labels: string[]
  archived?: boolean
  boardId?: string
  boardPath: string
  boardTitle: string
  columnId: string
  columnTitle: string
  columnStatus: KanbanColumnStatus
  columnIcon?: string
}

export type TaskOverviewScope = 'board' | 'page'

export interface TaskOverview {
  scope: TaskOverviewScope
  boards: BoardSummary[]
  tasks: TaskInfo[]
}

export interface CreatePageMeta {
  icon?: string
  content?: string
}

const pageIdPattern = /^pg_[a-f0-9]{32}$/

export function generatePageId() {
  return `pg_${randomUUID().replaceAll('-', '')}`
}

export function isPageId(value: unknown): value is string {
  return typeof value === 'string' && pageIdPattern.test(value)
}

export function pageIdFromFrontmatter(frontmatter: Record<string, unknown>) {
  return isPageId(frontmatter.id) ? frontmatter.id : undefined
}

export const AGENT_INSTRUCTIONS_PATH = '_AGENT.md'

export function isHiddenPage(relativePath: string, frontmatter: Record<string, unknown>) {
  return relativePath === AGENT_INSTRUCTIONS_PATH || frontmatter.hidden === true
}

export async function isHiddenPageDirectory(relativeDirPath: string) {
  const indexPath = joinStoragePath(relativeDirPath, '_Index.md')
  if (!(await exists(indexPath))) return false

  try {
    const file = await readPageMarkdownByPath(indexPath, false)
    return isHiddenPage(indexPath, file.frontmatter)
  } catch {
    return false
  }
}

// Public-read mode: when the server runs with WIKINDIE_PUBLIC_READONLY, unauthenticated
// visitors act as a guest whose reads are limited to pages that opted in with frontmatter
// `public: true` (or that inherit the flag from a public ancestor). Guests never reach
// these helpers with a truthy flag unless public mode is on, so instances without the
// env var behave exactly as before.
export function isPublicPage(frontmatter: Record<string, unknown>) {
  return frontmatter.public === true
}

async function hasPublicAncestor(pagePath: string) {
  const parts = normalizePagePath(pagePath).split('/').filter(Boolean)
  for (let depth = 1; depth < parts.length; depth++) {
    const ancestor = parts.slice(0, depth).join('/')
    try {
      const file = await readPageMarkdownByPath(pageToIndexPath(ancestor), false)
      if (isPublicPage(file.frontmatter)) return true
    } catch {
      // No index file for this ancestor; keep walking up.
    }
  }
  return false
}

export async function guestPageVisible(relativePath: string, frontmatter: Record<string, unknown>) {
  if (isHiddenPage(relativePath, frontmatter)) return false
  if (isPublicPage(frontmatter)) return true
  return hasPublicAncestor(relativePath)
}


function withStablePageId(frontmatter: Record<string, unknown>, currentFrontmatter?: Record<string, unknown>) {
  const currentId = currentFrontmatter ? pageIdFromFrontmatter(currentFrontmatter) : undefined
  const requestedId = pageIdFromFrontmatter(frontmatter)
  if (currentId && requestedId && requestedId !== currentId) throw new AppError(400, 'Page id cannot be changed')
  return { ...frontmatter, id: requestedId ?? currentId ?? generatePageId() }
}

export function safePath(relativePath = '') {
  const resolved = path.resolve(SPACE_DIR, relativePath)
  if (resolved !== SPACE_DIR && !resolved.startsWith(SPACE_DIR + path.sep)) {
    throw new AppError(403, 'Path traversal detected')
  }
  return resolved
}

export function normalizeFilePath(input: string) {
  const clean = input.replaceAll('\\', '/').replace(/^\/+/, '')
  return clean.endsWith('.md') ? clean : `${clean}.md`
}

export function normalizePagePath(input: string) {
  const clean = input.replaceAll('\\', '/').replace(/^\/+/, '').replace(/\.md$/, '').replace(/\/_Index$/, '')
  return clean.replace(/\/+$/, '')
}

export function pageToLeafPath(pagePath: string) {
  return `${normalizePagePath(pagePath)}.md`
}

export function pageToIndexPath(pagePath: string) {
  return `${normalizePagePath(pagePath)}/_Index.md`
}

export function pageTitleFromPath(pagePath: string) {
  const parts = normalizePagePath(pagePath).split('/').filter(Boolean)
  return parts.length ? parts[parts.length - 1] : 'Home'
}

async function exists(relativePath: string) {
  try {
    await fs.stat(safePath(relativePath))
    return true
  } catch {
    return false
  }
}

const fileLocks = new Map<string, Promise<void>>()
const heldLocks = new AsyncLocalStorage<Set<string>>()

// Serializes read-then-write on one file. Reentrant, so a locked operation can call other locked helpers.
// ponytail: in-process only, which holds while the app is one container.
async function withFileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const held = heldLocks.getStore()
  if (held?.has(key)) return fn()
  const run = (fileLocks.get(key) ?? Promise.resolve()).then(() => heldLocks.run(new Set(held).add(key), fn))
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  fileLocks.set(key, tail)
  void tail.then(() => {
    if (fileLocks.get(key) === tail) fileLocks.delete(key)
  })
  return run
}

async function withPageLock<T>(pagePath: string, fn: () => Promise<T>) {
  return withFileLock((await resolvePageStoragePath(pagePath, true)).relativePath, fn)
}

async function readMarkdownByPath(relativePath: string): Promise<MarkdownFile> {
  const raw = await fs.readFile(safePath(relativePath), 'utf8')
  const parsed = matter(raw)
  return { content: parsed.content, frontmatter: parsed.data }
}

async function writeMarkdownByPath(relativePath: string, content: string, frontmatter: Record<string, unknown> = {}) {
  const fullPath = safePath(relativePath)
  await fs.mkdir(path.dirname(fullPath), { recursive: true })
  const body = Object.keys(frontmatter).length ? matter.stringify(content, frontmatter) : content
  await fs.writeFile(fullPath, body.trimEnd() + '\n', 'utf8')
}

export async function readPageMarkdownByPath(relativePath: string, persistId = true, options?: { forGuest?: boolean }): Promise<MarkdownFile & { id: string }> {
  const file = await readMarkdownByPath(relativePath)
  const nextFrontmatter = withStablePageId(file.frontmatter)
  if (options?.forGuest && !(await guestPageVisible(relativePath, nextFrontmatter))) throw notFound('Page not found')
  if (!persistId || nextFrontmatter.id === file.frontmatter.id) return { content: file.content, frontmatter: nextFrontmatter, id: String(nextFrontmatter.id) }
  // Reread under the lock, or parallel readers each persist a different id.
  return withFileLock(relativePath, async () => {
    const latest = await readMarkdownByPath(relativePath)
    const frontmatter = withStablePageId(latest.frontmatter)
    if (frontmatter.id !== latest.frontmatter.id) await writeMarkdownByPath(relativePath, latest.content, frontmatter)
    if (options?.forGuest && !(await guestPageVisible(relativePath, frontmatter))) throw notFound('Page not found')
    return { content: latest.content, frontmatter, id: String(frontmatter.id) }
  })
}

async function markdownFileSize(relativePath: string) {
  const stat = await fs.stat(safePath(normalizeFilePath(relativePath)))
  return stat.size
}

export async function resolvePageStoragePath(pagePath: string, forWrite = false) {
  const normalized = normalizePagePath(pagePath)
  const indexPath = pageToIndexPath(normalized)
  const leafPath = pageToLeafPath(normalized)
  if (await exists(indexPath)) return { pagePath: normalized, relativePath: indexPath, index: true }
  if (await exists(leafPath)) return { pagePath: normalized, relativePath: leafPath, index: false }
  if (forWrite) return { pagePath: normalized, relativePath: leafPath, index: false }
  throw notFound('Page not found')
}

async function ensurePageContainer(pagePath: string) {
  const normalized = normalizePagePath(pagePath)
  if (!normalized) return

  const indexPath = pageToIndexPath(normalized)
  if (await exists(indexPath)) return

  const leafPath = pageToLeafPath(normalized)
  if (await exists(leafPath)) {
    await fs.mkdir(safePath(normalized), { recursive: true })
    await fs.rename(safePath(leafPath), safePath(indexPath))
    return
  }

  await fs.mkdir(safePath(normalized), { recursive: true })
  await writeMarkdownByPath(indexPath, `# ${pageTitleFromPath(normalized)}\n`, { id: generatePageId() })
}

function pageParent(pagePath: string) {
  const parts = normalizePagePath(pagePath).split('/').filter(Boolean)
  parts.pop()
  return parts.join('/')
}

async function ensureMoveTargetParent(parentPath: string) {
  const normalized = normalizePagePath(parentPath)
  if (!normalized) return
  const indexPath = pageToIndexPath(normalized)
  if (await exists(indexPath)) return
  const leafPath = pageToLeafPath(normalized)
  if (await exists(leafPath)) {
    await ensurePageContainer(normalized)
    return
  }
  throw notFound('Target parent page not found')
}

function parseSections(frontmatter: Record<string, unknown>): PageSection[] {
  const raw = frontmatter.sections
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const title = String((item as Record<string, unknown>).title ?? '').trim()
      const sectionPath = String((item as Record<string, unknown>).path ?? '').trim()
      if (!title || !sectionPath) return null
      return { title, path: sectionPath.replaceAll('\\', '/').replace(/^\/+/, '') }
    })
    .filter((section): section is PageSection => Boolean(section))
}

// Append only, so whatever the workspace owner wrote in _AGENT.md stays byte for byte.
// ponytail: the marker means later rule changes do not reach existing files, replace the marked block if rules start changing.
async function appendAgentRules() {
  const fullPath = safePath(defaultAgentInstructions.relativePath)
  try {
    if ((await fs.readFile(fullPath, 'utf8')).includes(AGENT_RULES_MARKER)) return
    await fs.appendFile(fullPath, `\n${agentRules}`, 'utf8')
  } catch (error) {
    console.warn('Could not add the agent rules to _AGENT.md:', error)
  }
}

export async function ensureSpace() {
  await fs.mkdir(SPACE_DIR, { recursive: true })

  if (!(await exists(defaultAgentInstructions.relativePath))) {
    await writeMarkdownByPath(
      defaultAgentInstructions.relativePath,
      defaultAgentInstructions.content,
      defaultAgentInstructions.frontmatter ?? {},
    )
  }
  await appendAgentRules()

  const entries = await fs.readdir(SPACE_DIR)
  const meaningfulEntries = entries.filter(
    (entry) => !['.DS_Store', '.gitkeep', 'Thumbs.db', defaultAgentInstructions.relativePath].includes(entry),
  )
  if (meaningfulEntries.length > 0) return

  if (process.env.NODE_ENV === 'production' && process.env.WIKINDIE_INIT_DEFAULT_SPACE !== 'true') {
    console.log(`Starting with an empty workspace at ${SPACE_DIR}. Set WIKINDIE_INIT_DEFAULT_SPACE=true to seed the starter workspace.`)
    return
  }

  await Promise.allSettled(
    defaultSpaceFiles.map(async (file) => {
      if (await exists(file.relativePath)) return
      await writeMarkdownByPath(file.relativePath, file.content, file.frontmatter ?? {})
    }),
  )
}

export async function readMarkdown(relativePath: string): Promise<MarkdownFile> {
  const fullPath = safePath(normalizeFilePath(relativePath))
  try {
    const raw = await fs.readFile(fullPath, 'utf8')
    const parsed = matter(raw)
    return { content: parsed.content, frontmatter: parsed.data }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw notFound('Page not found')
    throw error
  }
}

export async function writeMarkdown(
  relativePath: string,
  content: string,
  frontmatter: Record<string, unknown> = {},
) {
  const relPath = normalizeFilePath(relativePath)
  await writeMarkdownByPath(relPath, content, frontmatter)
  return readMarkdown(relPath)
}

export async function readPage(pagePath: string, options?: { forGuest?: boolean }): Promise<PageBundle> {
  const resolved = await resolvePageStoragePath(pagePath)
  const page = await readPageMarkdownByPath(resolved.relativePath, true, options)
  const sections = parseSections(page.frontmatter)
  const pageDiskSizeBytes = await markdownFileSize(resolved.relativePath)

  const loadedSections = await Promise.all(
    sections.map(async (section) => {
      const relativeSectionPath = `${resolved.pagePath}/${section.path}`.replace(/\/+/g, '/')
      try {
        const file = await readMarkdown(relativeSectionPath)
        return { section: { ...section, content: file.content }, diskSizeBytes: await markdownFileSize(relativeSectionPath) }
      } catch {
        await writeMarkdown(relativeSectionPath, `# ${section.title}\n`, {})
        return { section: { ...section, content: `# ${section.title}\n` }, diskSizeBytes: await markdownFileSize(relativeSectionPath) }
      }
    }),
  )
  const sectionDiskSizeBytes = loadedSections.reduce((sum, item) => sum + item.diskSizeBytes, 0)

  return {
    ...page,
    id: page.id,
    path: resolved.pagePath,
    type: page.frontmatter.kanban === true ? 'board' : 'page',
    diskSizeBytes: pageDiskSizeBytes + sectionDiskSizeBytes,
    sections: loadedSections.map((item) => item.section),
  }
}

export interface PageIdResolution {
  id: string
  path: string
  relativePath: string
}

async function collectPageIdMatches(dirPath: string, pageId: string, matches: PageIdResolution[], forGuest = false) {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(safePath(dirPath), { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '_sections') continue

    const rel = joinStoragePath(dirPath, entry.name)
    if (entry.isDirectory()) {
      await collectPageIdMatches(rel, pageId, matches, forGuest)
      continue
    }

    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const file = await readMarkdownByPath(rel).catch(() => null)
    if (!file || pageIdFromFrontmatter(file.frontmatter) !== pageId) continue
    if (forGuest && !(await guestPageVisible(rel, file.frontmatter))) continue
    matches.push({ id: pageId, path: normalizePagePath(rel), relativePath: rel })
  }
}

export async function resolvePageId(pageId: string, options?: { forGuest?: boolean }): Promise<PageIdResolution> {
  if (!isPageId(pageId)) throw new AppError(400, 'Invalid page id')

  const matches: PageIdResolution[] = []
  await collectPageIdMatches('', pageId, matches, options?.forGuest === true)
  if (matches.length === 0) throw notFound('Page not found')
  if (matches.length > 1) throw new AppError(409, `Duplicate page id: ${pageId}`)
  return matches[0]
}

export async function readPageById(pageId: string, options?: { forGuest?: boolean }) {
  const resolved = await resolvePageId(pageId, options)
  return readPage(resolved.path, options)
}

function summarizeBoardWithTasks(pagePath: string, file: MarkdownFile): { summary: BoardSummary; tasks: TaskInfo[] } | null {
  if (file.frontmatter.kanban !== true) return null

  const board = parseKanban(file.content)
  const normalizedBoard = normalizeKanbanBoard(board, parseTaskIdSettings(file.frontmatter), parseKanbanColumnMetadata(file.frontmatter), true, parseTaskComments(file.frontmatter))
  const boardPath = normalizePagePath(pagePath)
  const boardId = pageIdFromFrontmatter(file.frontmatter)
  const boardTitle = String(file.frontmatter.title ?? pageTitleFromPath(pagePath))
  const columns = normalizedBoard.columns.map((column) => {
    const active = column.cards.filter((card) => !card.archived).length
    const done = isDoneColumn(column) ? column.cards.filter((card) => !card.archived).length : 0
    const archived = column.cards.filter((card) => card.archived).length
    return { id: column.id, title: column.title, status: column.status, icon: column.icon, total: column.cards.length, active, done, archived }
  })
  const totalCards = columns.reduce((sum, column) => sum + column.total, 0)
  const activeCards = columns.reduce((sum, column) => sum + column.active, 0)
  const doneCards = columns.reduce((sum, column) => sum + column.done, 0)
  const archivedCards = columns.reduce((sum, column) => sum + column.archived, 0)
  const tasks = normalizedBoard.columns.flatMap((column) =>
    column.cards.map((card) => ({
      id: card.id,
      uid: card.uid,
      title: card.title,
      description: card.description,
      comments: card.comments,
      priority: card.priority,
      type: card.type,
      assignees: [...card.assignees],
      labels: [...card.labels],
      archived: card.archived,
      boardId,
      boardPath,
      boardTitle,
      columnId: column.id,
      columnTitle: column.title,
      columnStatus: column.status,
      columnIcon: column.icon,
    })),
  )

  return {
    summary: {
      id: boardId,
      path: boardPath,
      title: boardTitle,
      icon: typeof file.frontmatter.icon === 'string' ? file.frontmatter.icon : undefined,
      columns,
      totalCards,
      activeCards,
      doneCards,
      archivedCards,
    },
    tasks,
  }
}

export function joinStoragePath(base: string, child: string) {
  return [base, child].filter(Boolean).join('/').replace(/\/+/g, '/')
}

async function collectBoardsRecursive(
  dirPath: string,
  boards: BoardSummary[],
  tasks: TaskInfo[] | undefined,
  depth: number,
  maxDepth: number,
  forGuest = false,
) {
  if (depth >= maxDepth) return

  let entries: Dirent[]
  try {
    entries = await fs.readdir(safePath(dirPath), { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '_sections') continue

    if (entry.isDirectory()) {
      const childPath = joinStoragePath(dirPath, entry.name)
      const indexPath = joinStoragePath(childPath, '_Index.md')
      if (!(await exists(indexPath))) continue
      const indexFile = await readPageMarkdownByPath(indexPath)
      if (isHiddenPage(indexPath, indexFile.frontmatter)) continue
      if (forGuest && !(await guestPageVisible(indexPath, indexFile.frontmatter))) continue
      const details = summarizeBoardWithTasks(childPath, indexFile)
      if (details) {
        boards.push(details.summary)
        tasks?.push(...details.tasks)
      }
      await collectBoardsRecursive(childPath, boards, tasks, depth + 1, maxDepth, forGuest)
      continue
    }

    if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name === '_Index.md') continue
    const leafRel = joinStoragePath(dirPath, entry.name)
    const childPath = leafRel.replace(/\.md$/, '')
    const leafFile = await readPageMarkdownByPath(leafRel)
    if (isHiddenPage(leafRel, leafFile.frontmatter)) continue
    if (forGuest && !(await guestPageVisible(leafRel, leafFile.frontmatter))) continue
    const details = summarizeBoardWithTasks(childPath, leafFile)
    if (details) {
      boards.push(details.summary)
      tasks?.push(...details.tasks)
    }
  }
}

async function readChildBoardsWithTasks(pagePath: string, options?: { forGuest?: boolean }): Promise<{ boards: BoardSummary[]; tasks: TaskInfo[] }> {
  const parent = await resolvePageStoragePath(pagePath)
  if (!parent.index) return { boards: [], tasks: [] }

  const boards: BoardSummary[] = []
  const tasks: TaskInfo[] = []
  await collectBoardsRecursive(parent.pagePath, boards, tasks, 0, 10, options?.forGuest === true)

  return { boards: boards.sort((a, b) => a.title.localeCompare(b.title)), tasks }
}

export async function readTaskOverview(pagePath: string, options?: { forGuest?: boolean }): Promise<TaskOverview> {
  const page = await readPage(pagePath, options)
  if (page.type === 'board') {
    const details = summarizeBoardWithTasks(page.path, page)
    return { scope: 'board', boards: details ? [details.summary] : [], tasks: details?.tasks ?? [] }
  }

  return { scope: 'page', ...(await readChildBoardsWithTasks(page.path, options)) }
}

const ATTACHMENT_ID_REF = /att_[a-f0-9]{32}/g

// Remove attachments belonging to a page that are no longer referenced anywhere
// in its content or sections, so deleting an image also reclaims its storage.
// The full-page scan (content + every section) ensures an image used only in a
// section is not mistaken for an orphan when the main body is saved.
async function reconcilePageAttachments(page: PageBundle) {
  const pageId = pageIdFromFrontmatter(page.frontmatter)
  if (!pageId) return
  const dir = `.wikindie/attachments/${pageId}`
  let entries: Dirent[]
  try {
    entries = await fs.readdir(safePath(dir), { withFileTypes: true })
  } catch {
    return
  }

  const text = [page.content, ...page.sections.map((section) => section.content)].join('\n')
  const referenced = new Set(text.match(ATTACHMENT_ID_REF) ?? [])
  for (const entry of entries) {
    if (!entry.isDirectory() || referenced.has(entry.name)) continue
    await fs.rm(safePath(`${dir}/${entry.name}`), { recursive: true, force: true }).catch(() => {})
  }
}

export async function writePage(pagePath: string, content: string, frontmatter: Record<string, unknown> = {}) {
  return withPageLock(pagePath, async () => {
    const resolved = await resolvePageStoragePath(pagePath, true)
    let currentFrontmatter: Record<string, unknown> | undefined
    try {
      currentFrontmatter = (await readMarkdownByPath(resolved.relativePath)).frontmatter
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await writeMarkdownByPath(resolved.relativePath, content, withStablePageId(frontmatter, currentFrontmatter))
    const page = await readPage(pagePath)
    await reconcilePageAttachments(page)
    return page
  })
}

export async function writePageContent(pagePath: string, content: string) {
  return withPageLock(pagePath, async () => {
    const resolved = await resolvePageStoragePath(pagePath, true)
    let currentFrontmatter: Record<string, unknown> = {}
    try {
      currentFrontmatter = (await readMarkdownByPath(resolved.relativePath)).frontmatter
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    await writeMarkdownByPath(resolved.relativePath, content, withStablePageId(currentFrontmatter, currentFrontmatter))
    const page = await readPage(pagePath)
    await reconcilePageAttachments(page)
    return page
  })
}

// Builds the next body from the latest one, with no other page write in between.
export async function editPageContent(pagePath: string, next: (page: PageBundle) => string) {
  return withPageLock(pagePath, async () => writePageContent(pagePath, next(await readPage(pagePath))))
}

export async function createPage(pagePath: string, kanban = false, meta: CreatePageMeta = {}) {
  const normalized = normalizePagePath(pagePath)
  const board = defaultKanbanBoard()
  const icon = normalizeIcon(meta.icon)
  const frontmatter = withStablePageId({ ...(kanban ? defaultKanbanFrontmatter() : {}), ...(icon ? { icon } : {}) })
  const content = kanban ? serializeKanban(board) : (meta.content || `# ${pageTitleFromPath(normalized)}\n`)
  await writeMarkdownByPath(pageToLeafPath(normalized), content, frontmatter)
  return normalized
}

export async function createChildPage(parentPath: string, pageName: string, kanban = false, meta: CreatePageMeta = {}) {
  const parent = normalizePagePath(parentPath)
  const childName = normalizePagePath(pageName).split('/').filter(Boolean).pop()
  if (!childName) throw new AppError(400, 'Invalid child name')
  await ensurePageContainer(parent)
  const childPath = `${parent}/${childName}`
  await createPage(childPath, kanban, meta)
  return childPath
}

export async function updatePageMeta(pagePath: string, patch: Record<string, unknown>) {
  return withPageLock(pagePath, () => updatePageMetaLocked(pagePath, patch))
}

async function updatePageMetaLocked(pagePath: string, patch: Record<string, unknown>) {
  const page = await readPage(pagePath)
  const nextFrontmatter: Record<string, unknown> = { ...page.frontmatter }
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete nextFrontmatter[key]
    else if (key === 'icon') nextFrontmatter[key] = normalizeIcon(value) ?? value
    else nextFrontmatter[key] = value
  }
  const currentTaskIds = parseTaskIdSettings(page.frontmatter)
  const nextTaskIds = parseTaskIdSettings(nextFrontmatter)
  const taskIdsChanged = Object.hasOwn(patch, 'taskIds') && nextTaskIds.enabled && (currentTaskIds.enabled !== nextTaskIds.enabled || currentTaskIds.prefix !== nextTaskIds.prefix)
  const shouldRewriteBoard =
    nextFrontmatter.kanban === true &&
    (Object.hasOwn(patch, 'kanbanColumns') || taskIdsChanged || page.frontmatter.kanban !== true)

  if (shouldRewriteBoard) {
    const board = normalizeKanbanBoard(parseKanban(page.content), parseTaskIdSettings(nextFrontmatter), parseKanbanColumnMetadata(nextFrontmatter), true, parseTaskComments(nextFrontmatter))
    return writePage(page.path, serializeKanban(board), withKanbanColumnMetadata(nextFrontmatter, board))
  }
  return writePage(page.path, page.content, nextFrontmatter)
}

export async function upsertSection(pagePath: string, sectionPath: string, sectionTitle: string, content: string) {
  return withPageLock(pagePath, async () => {
    const page = await readPage(pagePath)
    const normalizedSectionPath = sectionPath.replaceAll('\\', '/').replace(/^\/+/, '')
    const sections = parseSections(page.frontmatter)
    const existingIndex = sections.findIndex((section) => section.path === normalizedSectionPath)
    if (existingIndex >= 0) sections[existingIndex].title = sectionTitle
    else sections.push({ title: sectionTitle, path: normalizedSectionPath })

    await writeMarkdown(`${page.path}/${normalizedSectionPath}`, content, {})
    return writePage(page.path, page.content, { ...page.frontmatter, sections })
  })
}

export async function deleteSection(pagePath: string, sectionPath: string) {
  return withPageLock(pagePath, async () => {
    const page = await readPage(pagePath)
    const normalizedSectionPath = sectionPath.replaceAll('\\', '/').replace(/^\/+/, '')
    const sections = parseSections(page.frontmatter).filter((section) => section.path !== normalizedSectionPath)
    await deleteItem(`${page.path}/${normalizedSectionPath}`)
    return writePage(page.path, page.content, { ...page.frontmatter, sections })
  })
}

export async function createFolder(relativePath: string) {
  await fs.mkdir(safePath(relativePath), { recursive: true })
}

export async function createFile(relativePath: string, kanban = false) {
  const board = defaultKanbanBoard()
  const content = kanban ? serializeKanban(board) : '# Untitled\n'
  await writeMarkdown(relativePath, content, withStablePageId(kanban ? defaultKanbanFrontmatter() : {}))
}

export async function deleteItem(relativePath: string) {
  await fs.rm(safePath(relativePath), { recursive: true, force: true })
}

export async function moveItem(from: string, to: string) {
  const fromPath = safePath(from)
  const toPath = safePath(to)
  await fs.mkdir(path.dirname(toPath), { recursive: true })
  await fs.rename(fromPath, toPath)
}

export async function movePage(fromPagePath: string, toPagePath: string) {
  const from = normalizePagePath(fromPagePath)
  const to = normalizePagePath(toPagePath)
  if (to.startsWith(`${from}/`)) throw new AppError(400, 'Cannot move page into its own child')

  await ensureMoveTargetParent(pageParent(to))

  const fromIndex = pageToIndexPath(from)
  const fromLeaf = pageToLeafPath(from)
  if (await exists(fromIndex)) {
    await moveItem(from, to)
    return
  }
  if (await exists(fromLeaf)) {
    await moveItem(fromLeaf, pageToLeafPath(to))
    return
  }
  throw notFound('Page not found')
}

async function collectPageIdsUnder(relativeDir: string, out: Set<string>) {
  let entries: Dirent[]
  try {
    entries = await fs.readdir(safePath(relativeDir), { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === '_sections') continue
    const rel = joinStoragePath(relativeDir, entry.name)
    if (entry.isDirectory()) {
      await collectPageIdsUnder(rel, out)
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const file = await readMarkdownByPath(rel).catch(() => null)
    const id = file && pageIdFromFrontmatter(file.frontmatter)
    if (id) out.add(id)
  }
}

async function deleteAttachmentsForPageIds(pageIds: Iterable<string>) {
  for (const id of pageIds) {
    await fs.rm(safePath(`.wikindie/attachments/${id}`), { recursive: true, force: true }).catch(() => {})
    await fs.rm(safePath(`.wikindie/memory/${id}.jsonl`), { force: true }).catch(() => {})
  }
}

export async function deletePage(pagePath: string) {
  const normalized = normalizePagePath(pagePath)
  const indexPath = pageToIndexPath(normalized)
  const leafPath = pageToLeafPath(normalized)

  // Gather owning page ids (including descendants of an index page) before
  // deleting, so their attachments don't linger on disk as orphans.
  const pageIds = new Set<string>()
  if (await exists(indexPath)) {
    await collectPageIdsUnder(normalized, pageIds)
    await deleteItem(normalized)
    await deleteAttachmentsForPageIds(pageIds)
    return
  }
  if (await exists(leafPath)) {
    const file = await readMarkdownByPath(leafPath).catch(() => null)
    const id = file && pageIdFromFrontmatter(file.frontmatter)
    if (id) pageIds.add(id)
    await deleteItem(leafPath)
    await deleteAttachmentsForPageIds(pageIds)
    return
  }
  throw notFound('Page not found')
}
