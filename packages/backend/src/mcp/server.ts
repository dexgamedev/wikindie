import fs from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult, GetPromptResult, ReadResourceResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { defaultAgentInstructions } from '../lib/defaultSpace.js'
import { AppError, notFound } from '../lib/errors.js'
import { MAX_BODY, MAX_TITLE, memoryKinds, recallEntries, recallIndex, remember } from '../lib/memory.js'
import {
  createChildPage,
  createPage,
  deletePage,
  isHiddenPageDirectory,
  isHiddenPage,
  movePage,
  normalizePagePath,
  pageIdFromFrontmatter,
  pageTitleFromPath,
  readPage,
  readMarkdown,
  readPageById,
  readPageMarkdownByPath,
  readTaskOverview,
  resolvePageId,
  safePath,
  updatePageMeta,
  writePage,
  editPageContent,
  joinStoragePath,
  type PageBundle,
  type TaskInfo,
} from '../lib/files.js'
import {
  applyKanbanLifecycle,
  createTaskComment,
  findKanbanCard,
  findKanbanComment,
  generateCardUid,
  isDoneColumn,
  isReservedLabelName,
  normalizeKanbanBoard,
  parseKanban,
  parseKanbanColumnMetadata,
  parseTaskComments,
  parseTaskIdSettings,
  parseTaskMeta,
  serializeKanban,
  withKanbanColumnMetadata,
  type CardPriority,
  type CardType,
  type KanbanBoard,
  type KanbanCard,
} from '../lib/kanban.js'
import type { SessionUser } from '../lib/jwt.js'
import { assertPermission } from '../middleware/permissions.js'
import { buildTree, type TreeNode } from '../lib/tree.js'
import { readRecentPages } from '../routes/recents.js'
import { readWorkspaceStats } from '../routes/stats.js'

const PKG_VERSION: string = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version

type PageIdentifier = { path?: string; id?: string }
type BoardLocation = { boardPath?: string; boardId?: string }
type TaskCommentLocator = BoardLocation & { taskId?: string; cardUid?: string; columnId?: string; index?: number }

const prioritySchema = z.enum(['high', 'medium', 'low'])
const cardTypeSchema = z.enum(['task', 'bug']).describe('Card type: bug or task (default task)')
const pageIdentifierSchema = {
  path: z.string().optional().describe('Human page path, such as Projects/Wikindie/Roadmap'),
  id: z.string().optional().describe('Stable page id from frontmatter, such as pg_...'),
}
const boardLocationSchema = {
  boardPath: z.string().optional().describe('Human board path'),
  boardId: z.string().optional().describe('Stable board page id'),
}

function toolResult(data: unknown): CallToolResult {
  const structuredContent = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : { result: data }
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    structuredContent,
  }
}

function textToolResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

async function pagePathFromIdentifier(input: PageIdentifier) {
  if (input.id) return (await resolvePageId(input.id)).path
  const cleanPath = normalizePagePath(input.path ?? '')
  if (!cleanPath) throw new AppError(400, 'Missing page path or id')
  return cleanPath
}

async function readPageFromIdentifier(input: PageIdentifier) {
  if (input.id) return readPageById(input.id)
  return readPage(await pagePathFromIdentifier(input))
}

async function boardPathFromLocation(input: BoardLocation) {
  if (input.boardId) return (await resolvePageId(input.boardId)).path
  const cleanPath = normalizePagePath(input.boardPath ?? '')
  if (!cleanPath) throw new AppError(400, 'Missing boardPath or boardId')
  return cleanPath
}

function boardForPage(page: PageBundle) {
  if (page.type !== 'board') throw new AppError(400, 'Page is not a kanban board')
  return normalizeKanbanBoard(
    parseKanban(page.content),
    parseTaskIdSettings(page.frontmatter),
    parseKanbanColumnMetadata(page.frontmatter),
    true,
    parseTaskComments(page.frontmatter),
    parseTaskMeta(page.frontmatter),
  )
}

function assertNoReservedLabels(labels: string[]) {
  const reserved = labels.find((label) => isReservedLabelName(label))
  if (reserved) throw new AppError(400, `Label "${reserved}" is reserved for priority. Use the priority field instead.`)
}

async function writeBoard(page: PageBundle, board: KanbanBoard, actor?: string) {
  for (const column of board.columns) {
    for (const card of column.cards) assertNoReservedLabels(card.labels ?? [])
  }

  const previous = page.type === 'board' ? boardForPage(page) : undefined
  const frontmatter = { ...page.frontmatter, kanban: true }
  const withLifecycle = applyKanbanLifecycle(previous, board, actor)
  const normalized = normalizeKanbanBoard(
    withLifecycle,
    parseTaskIdSettings(frontmatter),
    parseKanbanColumnMetadata(frontmatter),
    false,
    parseTaskComments(frontmatter),
    parseTaskMeta(frontmatter),
  )
  const updated = await writePage(page.path, serializeKanban(normalized), withKanbanColumnMetadata(frontmatter, normalized))
  return { ...updated, board: normalized }
}

function trimBoardDone(board: KanbanBoard, doneLimit: number) {
  let total = 0
  let shown = 0
  let archived = 0
  const columns = board.columns.map((column) => {
    if (!isDoneColumn(column)) return column
    const activeDone = column.cards.filter((card) => !card.archived)
    archived += column.cards.length - activeDone.length
    total += activeDone.length
    const sliced = activeDone.slice(0, doneLimit)
    shown += sliced.length
    return { ...column, cards: sliced }
  })
  return {
    board: { columns },
    doneSummary: { total, shown, omitted: Math.max(0, total - shown), archived },
  }
}

function flattenTree(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((node) => [node, ...(node.children ? flattenTree(node.children) : [])])
}

async function readAllBoardPages() {
  const nodes = flattenTree(await buildTree()).filter((node) => node.type === 'board')
  const pages = await Promise.all(nodes.map((node) => readPage(node.path).catch(() => null)))
  return pages.filter((page): page is PageBundle => Boolean(page && page.type === 'board'))
}

function taskMatchesFilters(
  task: TaskInfo,
  filters: { status?: string; priority?: CardPriority; type?: CardType; assignee?: string; label?: string; includeArchived?: boolean; includeDone?: boolean; waitingOnly?: boolean },
) {
  if (!filters.includeArchived && task.archived) return false
  if (filters.waitingOnly && !task.waiting) return false
  if (filters.status) {
    if (task.columnStatus !== filters.status && task.columnId !== filters.status) return false
  } else if (filters.includeDone === false && task.columnStatus === 'done') {
    return false
  }
  if (filters.priority && task.priority !== filters.priority) return false
  if (filters.type && (task.type ?? 'task') !== filters.type) return false
  if (filters.assignee && !task.assignees.some((assignee) => assignee.toLowerCase() === filters.assignee?.toLowerCase())) return false
  if (filters.label && !task.labels.some((label) => label.toLowerCase() === filters.label?.toLowerCase())) return false
  return true
}

async function listTasks(
  input: PageIdentifier & { status?: string; priority?: CardPriority; type?: CardType; assignee?: string; label?: string; includeArchived?: boolean; includeDone?: boolean; waitingOnly?: boolean; limit?: number },
) {
  if (input.id || input.path) {
    const pagePath = await pagePathFromIdentifier(input)
    const overview = await readTaskOverview(pagePath)
    const filtered = overview.tasks.filter((task) => taskMatchesFilters(task, input))
    return { ...overview, tasks: input.limit ? filtered.slice(0, input.limit) : filtered }
  }

  const boards = await readAllBoardPages()
  const summaries = []
  const tasks: TaskInfo[] = []
  for (const board of boards) {
    const overview = await readTaskOverview(board.path)
    summaries.push(...overview.boards)
    tasks.push(...overview.tasks)
  }
  const filtered = tasks.filter((task) => taskMatchesFilters(task, input))
  return { scope: 'page' as const, boards: summaries, tasks: input.limit ? filtered.slice(0, input.limit) : filtered }
}

function findCard(board: KanbanBoard, taskId: string) {
  for (const column of board.columns) {
    const cardIndex = column.cards.findIndex((card) => card.id === taskId)
    if (cardIndex >= 0) return { column, card: column.cards[cardIndex], cardIndex }
  }
  return null
}

function requireCommentBody(body: string) {
  const cleanBody = body.trim()
  if (!cleanBody) throw new AppError(400, 'Missing comment body')
  return cleanBody
}

async function resolveTaskBoard(taskId: string, location: BoardLocation = {}) {
  const pages = location.boardId || location.boardPath ? [await readPage(await boardPathFromLocation(location))] : await readAllBoardPages()
  const matches = []
  for (const page of pages) {
    if (page.type !== 'board') continue
    const board = boardForPage(page)
    const match = findCard(board, taskId)
    if (match) matches.push({ page, board, ...match })
  }
  if (matches.length === 0) throw notFound('Task not found')
  if (matches.length > 1) throw new AppError(409, `Duplicate task id: ${taskId}`)
  return matches[0]
}

async function resolveTaskCommentTarget(input: TaskCommentLocator) {
  if (input.taskId) return resolveTaskBoard(input.taskId, input)

  const page = await readPage(await boardPathFromLocation(input))
  const board = boardForPage(page)
  const match = findKanbanCard(board, input)
  if (!match) throw notFound('Task not found')
  return { page, board, ...match }
}

async function resolveTaskComment(commentId: string, location: BoardLocation = {}) {
  const pages = location.boardId || location.boardPath ? [await readPage(await boardPathFromLocation(location))] : await readAllBoardPages()
  const matches = []
  for (const page of pages) {
    if (page.type !== 'board') continue
    const board = boardForPage(page)
    const match = findKanbanComment(board, commentId)
    if (match) matches.push({ page, board, ...match })
  }
  if (matches.length === 0) throw notFound('Comment not found')
  if (matches.length > 1) throw new AppError(409, `Duplicate comment id: ${commentId}`)
  return matches[0]
}

function makeCard(input: { title: string; description?: string; priority?: CardPriority; type?: CardType; assignees?: string[]; labels?: string[] }): KanbanCard {
  const labels = input.labels ?? []
  assertNoReservedLabels(labels)
  return {
    title: input.title,
    description: input.description,
    priority: input.priority,
    type: input.type,
    assignees: input.assignees ?? [],
    labels,
  }
}

interface SearchHit {
  id?: string
  path: string
  title: string
  type: 'page' | 'board'
  matches: Array<{ line: number; snippet: string }>
}

async function collectSearchResults(dirPath: string, query: string, results: SearchHit[], limit: number) {
  if (results.length >= limit) return
  let entries: Dirent[]
  try {
    entries = await fs.readdir(safePath(dirPath), { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (results.length >= limit) return
    if (entry.name.startsWith('.') || entry.name === '_sections') continue

    const rel = joinStoragePath(dirPath, entry.name)
    if (entry.isDirectory()) {
      if (await isHiddenPageDirectory(rel)) continue
      await collectSearchResults(rel, query, results, limit)
      continue
    }

    if (!entry.isFile() || !entry.name.endsWith('.md')) continue
    const pagePath = normalizePagePath(rel)
    if (!pagePath) continue

    try {
      const file = await readPageMarkdownByPath(rel)
      if (isHiddenPage(rel, file.frontmatter)) continue
      const haystack = `${String(file.frontmatter.title ?? '')}\n${file.content}`.toLowerCase()
      if (!haystack.includes(query)) continue

      const lines = file.content.split(/\r?\n/)
      const matches = lines
        .map((line, index) => ({ line: index + 1, snippet: line.trim() }))
        .filter((line) => line.snippet.toLowerCase().includes(query))
        .slice(0, 3)
      results.push({
        id: pageIdFromFrontmatter(file.frontmatter),
        path: pagePath,
        title: String(file.frontmatter.title ?? pageTitleFromPath(pagePath)),
        type: file.frontmatter.kanban === true ? 'board' : 'page',
        matches: matches.length ? matches : [{ line: 1, snippet: String(file.frontmatter.title ?? pageTitleFromPath(pagePath)) }],
      })
    } catch {
      // Skip unreadable files.
    }
  }
}

async function searchPages(query: string, limit: number) {
  const cleanQuery = query.trim().toLowerCase()
  if (!cleanQuery) throw new AppError(400, 'Missing query')
  const results: SearchHit[] = []
  await collectSearchResults('', cleanQuery, results, Math.min(Math.max(limit, 1), 50))
  return results
}

async function readAgentInstructions() {
  try {
    return await fs.readFile(safePath('_AGENT.md'), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'No workspace _AGENT.md instructions have been created yet.'
    throw error
  }
}

function resourceText(uri: string, text: string, mimeType = 'text/plain'): ReadResourceResult {
  return { contents: [{ uri, mimeType, text }] }
}

function pagePathFromResourceUri(uri: URL) {
  return decodeURIComponent(uri.pathname.replace(/^\/+/, ''))
}

// A dated entry counts anywhere. A bare "Decision:" counts only as a log line, so prose and code examples pass.
const DECISION_ENTRIES = [/\b(?:decision|status)\s*\(?\d{4}-\d{2}-\d{2}/gi, /^[ \t]*(?:[-*][ \t]+|#{1,6}[ \t]+)?\**Decision\**:/gm]

// Compares counts so a page that already holds old entries can still be edited.
function assertNoNewDecisions(before: string, after: string) {
  const count = (text: string) => DECISION_ENTRIES.reduce((total, pattern) => total + (text.match(pattern)?.length ?? 0), 0)
  if (count(after) > count(before)) throw new AppError(400, 'Pages do not hold decision or status entries. Save the note with remember and state only the current behavior here.')
}

function requirePageId(page: PageBundle) {
  if (!page.id) throw new AppError(400, 'Page has no stable id')
  return page.id
}

export async function readConnectInstructions() {
  const body = await readMarkdown(defaultAgentInstructions.relativePath).then((file) => file.content.trim(), () => '')
  return body || undefined
}

export function createWikindieMcpServer(user: SessionUser, instructions?: string, defaultAgent?: string) {
  const server = new McpServer({ name: 'wikindie', version: PKG_VERSION }, { instructions })
  const resolveActor = (agent?: string) => agent?.trim() || defaultAgent || user.username

  server.registerTool('get_tree', { title: 'Get Tree', description: 'List the Wikindie page tree.', inputSchema: {} }, async () => {
    assertPermission(user, 'read')
    return toolResult({ tree: await buildTree() })
  })

  server.registerTool(
    'search_pages',
    {
      title: 'Search Pages',
      description: 'Search Markdown page titles and content using a simple case-insensitive substring search.',
      inputSchema: {
        query: z.string().describe('Text to search for'),
        limit: z.number().int().min(1).max(50).default(10).optional(),
      },
    },
    async ({ query, limit = 10 }) => {
      assertPermission(user, 'read')
      return toolResult({ pages: await searchPages(query, limit) })
    },
  )

  server.registerTool(
    'get_page',
    { title: 'Get Page', description: 'Read a page by path or stable id.', inputSchema: pageIdentifierSchema },
    async (input) => {
      assertPermission(user, 'read')
      return toolResult(await readPageFromIdentifier(input))
    },
  )

  server.registerTool(
    'create_page',
    {
      title: 'Create Page',
      description: 'Create a page or kanban board, optionally below a parent page. Pass content to set initial Markdown body (ignored for boards).',
      inputSchema: {
        parentPath: z.string().optional(),
        parentId: z.string().optional(),
        name: z.string().min(1),
        icon: z.string().trim().min(1).optional().describe('Page icon. Any emoji (e.g. "🚀") or a standard emoji shortcode like ":rocket:" or ":bulb:". Legacy ids (project, idea, devlog) still work. Stored as the resolved emoji glyph.'),
        content: z.string().optional().describe('Initial Markdown body. Ignored when type is board.'),
        type: z.enum(['page', 'board']).default('page').optional(),
      },
    },
    async ({ parentPath, parentId, name, icon, content, type = 'page' }) => {
      assertPermission(user, 'write')
      if (type !== 'board') assertNoNewDecisions('', content ?? '')
      const meta = { icon, content }
      const path = parentId || parentPath ? await createChildPage(await pagePathFromIdentifier({ id: parentId, path: parentPath }), name, type === 'board', meta) : await createPage(name, type === 'board', meta)
      return toolResult({ page: await readPage(path) })
    },
  )

  server.registerTool(
    'update_page',
    {
      title: 'Update Page',
      description: 'Replace the Markdown body of a page. Frontmatter metadata (title, icon, sections, hidden, kanban config, etc.) is preserved untouched. Use patch_page_meta to change metadata.',
      inputSchema: {
        ...pageIdentifierSchema,
        content: z.string(),
      },
    },
    async ({ content, ...input }) => {
      assertPermission(user, 'write')
      const pagePath = await pagePathFromIdentifier(input)
      return toolResult(
        await editPageContent(pagePath, (page) => {
          assertNoNewDecisions(page.content, content)
          return content
        }),
      )
    },
  )

  server.registerTool(
    'patch_page_meta',
    {
      title: 'Patch Page Metadata',
      description: 'Merge frontmatter metadata into a page. Pass a key with a null value to remove it. The stable page id is preserved and cannot be removed. The "icon" key accepts any emoji or a standard emoji shortcode like ":rocket:" (legacy ids like project/idea still work) and is stored as the resolved glyph.',
      inputSchema: { ...pageIdentifierSchema, patch: z.record(z.string(), z.unknown()) },
    },
    async ({ patch, ...input }) => {
      assertPermission(user, 'write')
      return toolResult(await updatePageMeta(await pagePathFromIdentifier(input), patch))
    },
  )

  server.registerTool(
    'move_page',
    { title: 'Move Page', description: 'Move or rename a page. The stable page id stays with the page.', inputSchema: { ...pageIdentifierSchema, newPath: z.string().min(1) } },
    async ({ newPath, ...input }) => {
      assertPermission(user, 'write')
      const fromPath = await pagePathFromIdentifier(input)
      await movePage(fromPath, newPath)
      return toolResult({ page: await readPage(newPath) })
    },
  )

  server.registerTool(
    'delete_page',
    { title: 'Delete Page', description: 'Delete a page. Requires admin role.', inputSchema: pageIdentifierSchema },
    async (input) => {
      assertPermission(user, 'delete')
      const pagePath = await pagePathFromIdentifier(input)
      await deletePage(pagePath)
      return toolResult({ ok: true, path: pagePath })
    },
  )

  server.registerTool(
    'edit_page',
    {
      title: 'Edit Page',
      description: 'Replace one exact piece of text in a page body. Prefer this over update_page for small changes. oldText must match exactly once. Not for boards.',
      inputSchema: { ...pageIdentifierSchema, oldText: z.string().min(1), newText: z.string() },
    },
    async ({ oldText, newText, ...input }) => {
      assertPermission(user, 'write')
      const updated = await editPageContent(await pagePathFromIdentifier(input), (page) => {
        if (page.type === 'board') throw new AppError(400, 'Use the task tools to change a board')
        const count = page.content.split(oldText).length - 1
        if (count !== 1) throw new AppError(400, `oldText must match exactly once, found ${count}`)
        const next = page.content.replace(oldText, () => newText)
        assertNoNewDecisions(page.content, next)
        return next
      })
      return toolResult({ ok: true, id: updated.id, path: updated.path })
    },
  )

  server.registerTool(
    'remember',
    {
      title: 'Remember',
      description: 'Save a decision or an agent log to the hidden project memory. Readers of the wiki never see it. Use the top page of the project. Keep the title to one line: it is what recall lists.',
      inputSchema: {
        ...pageIdentifierSchema,
        kind: z.enum(memoryKinds).default('decision').optional().describe('decision: a choice and its reason. log: what an agent did or found.'),
        title: z.string().trim().min(1).max(MAX_TITLE).regex(/^[^\r\n]+$/, 'Title must be one line').describe('One-line summary'),
        body: z.string().trim().max(MAX_BODY).optional().describe('Reason, limits and details. Read only on request.'),
        task: z.string().trim().min(1).max(40).optional().describe('Task id, such as WK-12'),
        tags: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
        replaces: z.string().optional().describe('Id of a note this one replaces. The old note leaves the index.'),
      },
    },
    async ({ kind = 'decision', title, body, task, tags, replaces, ...input }) => {
      assertPermission(user, 'write')
      const page = await readPageFromIdentifier(input)
      const entry = await remember(requirePageId(page), { kind, title, body, task, tags, replaces, author: user.username })
      return textToolResult(`Saved ${entry.id}`)
    },
  )

  server.registerTool(
    'recall',
    {
      title: 'Recall',
      description: 'Read the hidden project memory. Without ids, returns a short index: one line per note, newest first, with no bodies and without replaced notes. Pass ids to read full notes. Filter first to keep the result small.',
      inputSchema: {
        ...pageIdentifierSchema,
        ids: z.array(z.string()).min(1).max(20).optional().describe('Note ids to read in full'),
        kind: z.enum(memoryKinds).optional(),
        task: z.string().optional().describe('Task id, such as WK-12'),
        tag: z.string().optional(),
        query: z.string().trim().min(1).optional().describe('Case-insensitive text in the title, body or tags'),
        limit: z.number().int().min(1).max(100).default(30).optional(),
      },
    },
    async ({ ids, kind, task, tag, query, limit, ...input }) => {
      // Write, not read: read-only users and guests are wiki readers, and readers never see notes.
      assertPermission(user, 'write')
      const pageId = requirePageId(await readPageFromIdentifier(input))
      return textToolResult(ids ? await recallEntries(pageId, ids) : await recallIndex(pageId, { kind, task, tag, query, limit }))
    },
  )

  server.registerTool(
    'get_board',
    {
      title: 'Get Board',
      description: 'Read a kanban board by path or id. By default, done columns return only the latest 5 unarchived tasks to keep responses lean; pass includeDone: true or doneLimit to see more.',
      inputSchema: {
        ...pageIdentifierSchema,
        includeDone: z.boolean().default(false).optional().describe('Include all done and archived cards instead of trimming done columns'),
        doneLimit: z.number().int().min(0).max(200).default(5).optional().describe('Max recent done cards to include when includeDone is false'),
      },
    },
    async ({ includeDone = false, doneLimit = 5, ...input }) => {
      assertPermission(user, 'read')
      const page = await readPageFromIdentifier(input)
      const fullBoard = boardForPage(page)
      if (includeDone) return toolResult({ ...page, board: fullBoard })
      const trimmed = trimBoardDone(fullBoard, doneLimit)
      const { taskComments: _tc, taskMeta: _tm, ...leanFrontmatter } = page.frontmatter
      return toolResult({
        ...page,
        frontmatter: leanFrontmatter,
        content: serializeKanban(trimmed.board),
        board: trimmed.board,
        doneSummary: trimmed.doneSummary,
      })
    },
  )

  const taskCommentSchema = z.object({
    id: z.string().optional(),
    author: z.string().optional(),
    body: z.string(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
    editedBy: z.string().optional(),
  })

  const kanbanCardSchema = z.object({
    uid: z.string().optional(),
    id: z.string().optional(),
    title: z.string(),
    description: z.string().optional(),
    comments: z.array(taskCommentSchema).optional(),
    priority: prioritySchema.optional(),
    type: cardTypeSchema.optional(),
    assignees: z.array(z.string()).default([]),
    labels: z.array(z.string()).default([]),
    archived: z.boolean().optional(),
    agent: z.string().optional(),
    startedAt: z.string().optional(),
    startedBy: z.string().optional(),
    completedAt: z.string().optional(),
    completedBy: z.string().optional(),
    summary: z.string().optional(),
    waiting: z.object({ question: z.string(), by: z.string().optional(), at: z.string() }).optional(),
  })

  const kanbanColumnSchema = z.object({
    id: z.string(),
    title: z.string(),
    status: z.enum(['backlog', 'next', 'in_progress', 'done', 'custom']).default('custom'),
    icon: z.string().optional(),
    cards: z.array(kanbanCardSchema).default([]),
  })

  const kanbanBoardSchema = z.object({
    columns: z.array(kanbanColumnSchema),
  })

  server.registerTool(
    'save_board',
    { title: 'Save Board', description: 'Replace a complete kanban board structure.', inputSchema: { ...pageIdentifierSchema, board: kanbanBoardSchema } },
    async ({ board, ...input }) => {
      assertPermission(user, 'write')
      const page = await readPageFromIdentifier(input)
      boardForPage(page)
      return toolResult(await writeBoard(page, board as KanbanBoard, user.username))
    },
  )

  server.registerTool(
    'list_tasks',
    {
      title: 'List Tasks',
      description: 'List tasks from one board/page scope or all boards when no path/id is provided.',
      inputSchema: {
        ...pageIdentifierSchema,
        status: z.string().optional().describe('Column status or column id'),
        priority: prioritySchema.optional(),
        type: cardTypeSchema.optional(),
        assignee: z.string().optional(),
        label: z.string().optional(),
        includeArchived: z.boolean().default(false).optional(),
        includeDone: z.boolean().default(true).optional().describe('Set false to omit done tasks when status is not specified'),
        waitingOnly: z.boolean().default(false).optional().describe('Only return tasks currently waiting on a human answer'),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async (input) => {
      assertPermission(user, 'read')
      return toolResult(await listTasks(input))
    },
  )

  server.registerTool(
    'get_task',
    { title: 'Get Task', description: 'Find a task by task id, optionally constrained to one board.', inputSchema: { ...boardLocationSchema, taskId: z.string().min(1) } },
    async ({ taskId, ...location }) => {
      assertPermission(user, 'read')
      const result = await resolveTaskBoard(taskId, location)
      return toolResult({ task: result.card, boardPath: result.page.path, boardId: result.page.id, columnId: result.column.id })
    },
  )

  server.registerTool(
    'create_task',
    {
      title: 'Create Task',
      description: 'Create a kanban card in a board column. If task IDs are enabled, an id is assigned on save.',
      inputSchema: {
        ...boardLocationSchema,
        columnId: z.string().optional(),
        title: z.string().min(1),
        description: z.string().optional(),
        priority: prioritySchema.optional(),
        type: cardTypeSchema.optional(),
        assignees: z.array(z.string()).default([]).optional(),
        labels: z.array(z.string()).default([]).optional(),
        agent: z.string().optional().describe('Agent identifier claiming or creating this task (e.g. claude, codex, gemini)'),
      },
    },
    async ({ columnId, ...input }) => {
      assertPermission(user, 'write')
      const page = await readPage(await boardPathFromLocation(input))
      const board = boardForPage(page)
      const column = (columnId ? board.columns.find((item) => item.id === columnId) : board.columns[0]) ?? board.columns[0]
      if (!column) throw new AppError(400, 'Board has no columns')
      const card = makeCard(input)
      card.uid = generateCardUid()
      if (input.agent?.trim()) card.agent = input.agent.trim()
      column.cards.push(card)
      const updated = await writeBoard(page, board, resolveActor(input.agent))
      const savedCard = updated.board.columns.flatMap((c) => c.cards).find((c) => c.uid === card.uid)
      return toolResult({ ...updated, createdTask: savedCard ? { ...savedCard, columnId: column.id } : undefined })
    },
  )

  server.registerTool(
    'update_task',
    {
      title: 'Update Task',
      description: 'Update task fields by task id. Optionally move to a different column in the same call by passing columnId, and pass summary/agent when starting or shipping work.',
      inputSchema: {
        ...boardLocationSchema,
        taskId: z.string().min(1),
        title: z.string().optional(),
        description: z.string().optional(),
        priority: prioritySchema.optional().nullable(),
        type: cardTypeSchema.optional().nullable(),
        assignees: z.array(z.string()).optional(),
        labels: z.array(z.string()).optional(),
        archived: z.boolean().optional(),
        summary: z.string().optional().nullable().describe('Short plain-language summary of what shipped'),
        agent: z.string().optional().nullable().describe('Agent identifier working on this task (e.g. claude, codex, gemini). Pass null to clear.'),
        columnId: z.string().optional().describe('Move task to this column'),
        index: z.number().int().min(0).optional().describe('Position within target column after move'),
      },
    },
    async ({ taskId, title, description, priority, type, assignees, labels, archived, summary, agent, columnId, index, ...location }) => {
      assertPermission(user, 'write')
      if (labels) assertNoReservedLabels(labels)
      const result = await resolveTaskBoard(taskId, location)
      if (title !== undefined) result.card.title = title
      if (description !== undefined) result.card.description = description || undefined
      if (priority !== undefined) result.card.priority = priority ?? undefined
      if (type !== undefined) result.card.type = type ?? undefined
      if (assignees !== undefined) result.card.assignees = assignees
      if (labels !== undefined) result.card.labels = labels
      if (archived !== undefined) result.card.archived = archived || undefined
      if (summary !== undefined) result.card.summary = summary?.trim() || undefined
      if (agent !== undefined) result.card.agent = agent?.trim() || undefined
      if (columnId !== undefined) {
        const targetColumn = result.board.columns.find((column) => column.id === columnId)
        if (!targetColumn) throw notFound('Column not found')
        result.column.cards.splice(result.cardIndex, 1)
        targetColumn.cards.splice(index ?? targetColumn.cards.length, 0, result.card)
      }
      return toolResult(await writeBoard(result.page, result.board, resolveActor(agent ?? undefined)))
    },
  )

  server.registerTool(
    'claim_task',
    {
      title: 'Claim Task',
      description: 'Claim a task for an agent and move it to In Progress. Fails with 409 if another agent already claimed it unless force is true.',
      inputSchema: {
        ...boardLocationSchema,
        taskId: z.string().min(1),
        agent: z.string().optional().describe('Agent identifier (e.g. claude, codex, gemini). Defaults to X-Wikindie-Agent header or API key label.'),
        force: z.boolean().default(false).optional().describe('Take over even if another agent is already working on the task'),
      },
    },
    async ({ taskId, agent, force = false, ...location }) => {
      assertPermission(user, 'write')
      const actor = resolveActor(agent)
      const result = await resolveTaskBoard(taskId, location)
      const currentOwner = result.card.agent || result.card.startedBy
      if (!force && result.column.status === 'in_progress' && currentOwner && currentOwner.toLowerCase() !== actor.toLowerCase()) {
        throw new AppError(409, `Task ${taskId} is already being worked on by ${currentOwner}. Pass force: true to take over.`)
      }
      const inProgressColumn = result.board.columns.find((column) => column.status === 'in_progress')
      result.card.agent = actor
      result.card.startedBy = actor
      result.card.startedAt = result.card.startedAt ?? new Date().toISOString()
      if (inProgressColumn && result.column.id !== inProgressColumn.id) {
        result.column.cards.splice(result.cardIndex, 1)
        inProgressColumn.cards.push(result.card)
      }
      const updated = await writeBoard(result.page, result.board, actor)
      return toolResult({ task: result.card, boardPath: result.page.path, boardId: result.page.id, columnId: inProgressColumn?.id ?? result.column.id, page: updated })
    },
  )

  const taskCommentLocatorSchema = {
    ...boardLocationSchema,
    taskId: z.string().optional(),
    cardUid: z.string().optional(),
    columnId: z.string().optional(),
    index: z.number().int().min(0).optional(),
  }

  server.registerTool(
    'add_task_comment',
    {
      title: 'Add Task Comment',
      description: 'Add a comment to a kanban task. Clears an active waiting question by default unless keepWaiting is true. Requires editor role.',
      inputSchema: { ...taskCommentLocatorSchema, body: z.string().min(1), agent: z.string().optional(), keepWaiting: z.boolean().default(false).optional() },
    },
    async ({ body, agent, keepWaiting = false, ...input }) => {
      assertPermission(user, 'write')
      const actor = resolveActor(agent)
      const { page, board, ...match } = await resolveTaskCommentTarget(input)
      if (!match.card.uid) match.card.uid = generateCardUid()
      const comment = createTaskComment(requireCommentBody(body), actor)
      match.card.comments = [...(match.card.comments ?? []), comment]
      if (!keepWaiting && match.card.waiting) match.card.waiting = undefined
      const updated = await writeBoard(page, board, actor)
      return toolResult({ comment, task: match.card, boardPath: page.path, boardId: page.id, columnId: match.column.id, page: updated })
    },
  )

  server.registerTool(
    'ask_task',
    {
      title: 'Ask Human On Task',
      description: 'Flag a task as waiting on the human with a short, plain question. Surfaces in Needs you and the global indicator until answered or cleared.',
      inputSchema: {
        ...boardLocationSchema,
        taskId: z.string().min(1),
        question: z.string().min(1).describe('Short plain question for the human'),
        agent: z.string().optional().describe('Agent name asking the question'),
      },
    },
    async ({ taskId, question, agent, ...location }) => {
      assertPermission(user, 'write')
      const actor = resolveActor(agent)
      const cleanQuestion = question.trim()
      if (!cleanQuestion) throw new AppError(400, 'Question is required')
      const result = await resolveTaskBoard(taskId, location)
      if (!result.card.uid) result.card.uid = generateCardUid()
      result.card.agent = result.card.agent || actor
      result.card.waiting = {
        question: cleanQuestion,
        by: actor,
        at: new Date().toISOString(),
      }
      const updated = await writeBoard(result.page, result.board, actor)
      return toolResult({ task: result.card, boardPath: result.page.path, boardId: result.page.id, columnId: result.column.id, page: updated })
    },
  )

  server.registerTool(
    'clear_task_question',
    {
      title: 'Clear Task Question',
      description: 'Clear an active waiting-for-human question on a task.',
      inputSchema: { ...boardLocationSchema, taskId: z.string().min(1) },
    },
    async ({ taskId, ...location }) => {
      assertPermission(user, 'write')
      const result = await resolveTaskBoard(taskId, location)
      result.card.waiting = undefined
      const updated = await writeBoard(result.page, result.board, user.username)
      return toolResult({ task: result.card, boardPath: result.page.path, boardId: result.page.id, columnId: result.column.id, page: updated })
    },
  )

  server.registerTool(
    'update_task_comment',
    {
      title: 'Update Task Comment',
      description: 'Edit a task comment by comment id, optionally constrained to one board. Requires editor role.',
      inputSchema: { ...boardLocationSchema, commentId: z.string().min(1), body: z.string().min(1) },
    },
    async ({ commentId, body, ...location }) => {
      assertPermission(user, 'write')
      const { page, board, ...match } = await resolveTaskComment(commentId, location)
      match.comment.body = requireCommentBody(body)
      match.comment.updatedAt = new Date().toISOString()
      match.comment.editedBy = user.username
      const updated = await writeBoard(page, board)
      return toolResult({ comment: match.comment, task: match.card, boardPath: page.path, boardId: page.id, columnId: match.column.id, page: updated })
    },
  )

  server.registerTool(
    'delete_task_comment',
    {
      title: 'Delete Task Comment',
      description: 'Remove a task comment by comment id, optionally constrained to one board. Requires editor role.',
      inputSchema: { ...boardLocationSchema, commentId: z.string().min(1) },
    },
    async ({ commentId, ...location }) => {
      assertPermission(user, 'write')
      const { page, board, ...match } = await resolveTaskComment(commentId, location)
      const comments = match.card.comments!
      const [comment] = comments.splice(match.commentIndex, 1)
      if (!comments.length) match.card.comments = undefined
      const updated = await writeBoard(page, board)
      return toolResult({ comment, task: match.card, boardPath: page.path, boardId: page.id, columnId: match.column.id, page: updated })
    },
  )

  const moveTaskInputSchema = {
    ...boardLocationSchema,
    taskId: z.string().min(1),
    columnId: z.string().min(1),
    index: z.number().int().min(0).optional(),
    summary: z.string().optional().describe('Short plain-language summary when moving to done'),
    agent: z.string().optional().describe('Agent name for startedBy/completedBy attribution'),
  }
  const moveTaskHandler = async ({
    taskId,
    columnId,
    index,
    summary,
    agent,
    ...location
  }: {
    taskId: string
    columnId: string
    index?: number
    summary?: string
    agent?: string
    boardPath?: string
    boardId?: string
  }) => {
    assertPermission(user, 'write')
    const actor = resolveActor(agent)
    const result = await resolveTaskBoard(taskId, location)
    const targetColumn = result.board.columns.find((column) => column.id === columnId)
    if (!targetColumn) throw notFound('Column not found')
    if (summary !== undefined) result.card.summary = summary.trim() || undefined
    if (agent?.trim()) result.card.agent = agent.trim()
    result.column.cards.splice(result.cardIndex, 1)
    targetColumn.cards.splice(index ?? targetColumn.cards.length, 0, result.card)
    return toolResult(await writeBoard(result.page, result.board, actor))
  }

  server.registerTool('move_task', { title: 'Move Task', description: 'Move a task to another column on the same board.', inputSchema: moveTaskInputSchema }, moveTaskHandler)
  server.registerTool('move_card', { title: 'Move Card', description: 'Alias for move_task.', inputSchema: moveTaskInputSchema }, moveTaskHandler)

  server.registerTool(
    'archive_task',
    { title: 'Archive Task', description: 'Set or clear a task archived flag.', inputSchema: { ...boardLocationSchema, taskId: z.string().min(1), archived: z.boolean().default(true).optional() } },
    async ({ taskId, archived = true, ...location }) => {
      assertPermission(user, 'write')
      const result = await resolveTaskBoard(taskId, location)
      result.card.archived = archived || undefined
      return toolResult(await writeBoard(result.page, result.board))
    },
  )

  server.registerTool('get_stats', { title: 'Get Stats', description: 'Read workspace statistics.', inputSchema: {} }, async () => {
    assertPermission(user, 'read')
    return toolResult({ stats: await readWorkspaceStats() })
  })

  const recentsInputSchema = { limit: z.number().int().min(1).max(50).default(10).optional() }
  const recentsHandler = async ({ limit = 10 }: { limit?: number }) => {
    assertPermission(user, 'read')
    return toolResult({ pages: await readRecentPages(limit) })
  }

  server.registerTool('get_recents', { title: 'Get Recent Pages', description: 'List recently modified pages.', inputSchema: recentsInputSchema }, recentsHandler)
  server.registerTool('get_activity', { title: 'Get Activity', description: 'Alias for get_recents.', inputSchema: recentsInputSchema }, recentsHandler)

  server.registerResource('workspace-tree', 'wikindie://workspace/tree', { title: 'Workspace Tree', mimeType: 'application/json' }, async (uri) => {
    assertPermission(user, 'read')
    return resourceText(uri.href, JSON.stringify({ tree: await buildTree() }, null, 2), 'application/json')
  })

  server.registerResource('workspace-stats', 'wikindie://workspace/stats', { title: 'Workspace Stats', mimeType: 'application/json' }, async (uri) => {
    assertPermission(user, 'read')
    return resourceText(uri.href, JSON.stringify({ stats: await readWorkspaceStats() }, null, 2), 'application/json')
  })

  server.registerResource('agent-instructions', 'wikindie://workspace/agent-instructions', { title: 'Workspace Agent Instructions', mimeType: 'text/markdown' }, async (uri) => {
    assertPermission(user, 'read')
    return resourceText(uri.href, await readAgentInstructions(), 'text/markdown')
  })

  server.registerResource(
    'page',
    new ResourceTemplate('wikindie://page/{path}', { list: undefined }),
    { title: 'Page', mimeType: 'application/json' },
    async (uri) => {
      assertPermission(user, 'read')
      return resourceText(uri.href, JSON.stringify(await readPage(pagePathFromResourceUri(uri)), null, 2), 'application/json')
    },
  )

  server.registerResource(
    'board-tasks',
    new ResourceTemplate('wikindie://board/{path}/tasks', { list: undefined }),
    { title: 'Board Tasks', mimeType: 'application/json' },
    async (uri) => {
      assertPermission(user, 'read')
      const path = decodeURIComponent(uri.pathname.replace(/^\/+/, '').replace(/\/tasks$/, ''))
      return resourceText(uri.href, JSON.stringify(await readTaskOverview(path), null, 2), 'application/json')
    },
  )

  server.registerPrompt(
    'wikindie_workspace_brief',
    { title: 'Workspace Brief', description: 'Gather workspace context and produce a concise project brief.' },
    async (): Promise<GetPromptResult> => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Produce a concise workspace brief for my Wikindie workspace. Follow these steps:

1. Call get_agent_instructions to check for workspace-level instructions. Follow any directives found there.
2. Call get_tree to get the full page hierarchy.
3. Call get_recents (limit 15) to see what has been actively worked on.
4. Call get_stats for workspace-level metrics.
5. Call list_tasks to get open tasks across all boards.

Then synthesize a brief with these sections:
- **Workspace overview**: page count, board count, structure highlights.
- **Active work**: the 3-5 most recently touched pages and what they contain.
- **Open tasks**: group by board, note any high-priority or stale items.
- **Suggestions**: 2-3 actionable next steps based on what you found.

Keep the total output under 500 words. Use Markdown formatting.`,
        },
      }],
    }),
  )

  server.registerPrompt(
    'wikindie_plan_project',
    {
      title: 'Plan Project',
      description: 'Create a project page with goals, scope, and a kanban task board.',
      argsSchema: {
        name: z.string().describe('Project name. Will be used as the page title.'),
        parentPath: z.string().optional().describe('Parent page path to nest the project under (e.g. "Projects"). Omit to create at the workspace root.'),
        goals: z.string().optional().describe('Comma-separated project goals or a short description of what the project should achieve.'),
      },
    },
    async ({ name, parentPath, goals }): Promise<GetPromptResult> => ({
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Plan and create a project called "${name}" in my Wikindie workspace. Follow these steps:

1. Call get_agent_instructions to check for workspace-level instructions. Follow any directives found there.
2. Call get_tree to understand the current page structure and avoid name collisions.
${goals ? `3. The stated goals are: ${goals}\n` : '3. Ask me to clarify the project goals before proceeding.\n'}
Once goals are clear:

4. Call create_page to create the project page:
   - name: "${name}"${parentPath ? `\n   - parentPath: "${parentPath}"` : ''}
   - icon: any emoji or standard shortcode (e.g. "🚀", ":rocket:", ":bulb:") that fits the context
   - content: Markdown body with these sections:
     ## Goals
     (bulleted list of goals)
     ## Scope
     (what is in/out of scope)
     ## Risks
     (potential blockers or unknowns)

5. Call create_page to create a kanban task board as a child of the project page:
   - name: "Tasks"
   - parentPath: the project path from step 4
   - type: "board"

6. Call create_task multiple times to populate the board with an initial set of tasks derived from the goals and scope. For each task:
   - Set a clear, actionable title
   - Add a short description with acceptance criteria
   - Set priority (high/medium/low) based on importance
   - Set type to "bug" for defects or "task" for everything else
   - Place in the appropriate column (use columnId from the board)

7. Summarize what you created: the project page path, the board path, and the list of tasks with their IDs and priorities.`,
        },
      }],
    }),
  )

  server.registerPrompt(
    'wikindie_triage_tasks',
    {
      title: 'Triage Tasks',
      description: 'Review and prioritize kanban tasks, recommending concrete actions.',
      argsSchema: {
        boardPath: z.string().optional().describe('Board page path to triage. Omit to triage all boards.'),
        boardId: z.string().optional().describe('Board page id to triage. Omit to triage all boards.'),
      },
    },
    async ({ boardPath, boardId }): Promise<GetPromptResult> => {
      const scope = boardId ? `boardId "${boardId}"` : boardPath ? `board at "${boardPath}"` : 'all boards'
      return {
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: `Triage kanban tasks on ${scope} in my Wikindie workspace. Follow these steps:

1. Call get_agent_instructions to check for workspace-level instructions. Follow any directives found there.
2. Call list_tasks${boardPath ? ` with path "${boardPath}"` : boardId ? ` with id "${boardId}"` : ''} (includeArchived: false) to get all active tasks.
3. If triaging all boards, also call get_tree to understand project context.

Analyze every task and categorize into:
- **Blocked / stale**: tasks in "in_progress" with no recent activity, or tasks that depend on something unresolved.
- **High priority unstarted**: high-priority tasks still in backlog/next columns.
- **Open bugs**: tasks with type "bug" that are not done yet — call these out first.
- **Ready to start**: tasks whose dependencies appear met and should move to in_progress.
- **Should reprioritize**: tasks whose priority seems mismatched (e.g. low-priority but blocking other work).
- **Candidates for archiving**: tasks that look obsolete or completed but not archived.

For each category, list the specific tasks (by id and title) and recommend a concrete action. Use exact tool calls the user can approve:
- update_task with columnId to move tasks between columns
- update_task with priority to reprioritize
- update_task with type "bug" or "task" to correct mislabeled cards
- archive_task to archive stale/completed tasks
- add_task_comment to leave triage notes

End with a prioritized punch list: the top 3-5 tasks to focus on next, ordered by impact.`,
          },
        }],
      }
    },
  )

  server.registerTool('get_agent_instructions', { title: 'Get Agent Instructions', description: 'Read workspace _AGENT.md instructions if present.', inputSchema: {} }, async () => {
    assertPermission(user, 'read')
    return textToolResult(await readAgentInstructions())
  })

  return server
}
