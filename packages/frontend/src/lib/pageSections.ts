import { api, type PageBundle } from './api'

/**
 * One readable part of a page. `file` sections are `_sections/*.md` files;
 * `heading` sections are `## ` blocks of the page body; `intro` is the text
 * before the first `## ` (shown as Overview); `body` is a page with no headings.
 */
export type PageSectionItem = {
  key: string
  kind: 'file' | 'heading' | 'intro' | 'body'
  title: string
  /** Editable Markdown: no `## ` line for headings, no lead `# Title` for intro/body. */
  content: string
  /** `_sections/*.md` path for file sections. */
  path?: string
  /** Chunk index in `splitChunks(page.content)` for body-backed sections. */
  chunk?: number
}

type Chunk = { raw: string; heading?: string }

const fenceRe = /^\s{0,3}(```|~~~)/
const h2Re = /^## +(.*?)\s*#*\s*$/

/** Split Markdown at line-start `## ` outside code fences. Joining every `raw` gives the input back byte for byte. */
export function splitChunks(content: string): Chunk[] {
  const chunks: Chunk[] = []
  let start = 0
  let pos = 0
  let fence = ''
  let heading: string | undefined
  while (pos <= content.length) {
    const end = content.indexOf('\n', pos)
    const lineEnd = end === -1 ? content.length : end
    const line = content.slice(pos, lineEnd).replace(/\r$/, '')
    const fenceMatch = line.match(fenceRe)
    if (fenceMatch) fence = fence ? (fence === fenceMatch[1] ? '' : fence) : fenceMatch[1]
    else if (!fence) {
      const match = line.match(h2Re)
      if (match) {
        if (pos > start || heading !== undefined) chunks.push({ raw: content.slice(start, pos), heading })
        start = pos
        heading = match[1] || 'Untitled'
      }
    }
    if (end === -1) break
    pos = end + 1
  }
  chunks.push({ raw: content.slice(start), heading })
  return chunks
}

/** Split a lead `# Title` line (and the blank lines after it) from the rest. */
function splitLead(text: string) {
  const match = text.match(/^\s*# [^\n]*\r?\n(\s*\r?\n)*/)
  return match ? { lead: match[0], rest: text.slice(match[0].length) } : { lead: '', rest: text }
}

/** Drop a lead `# Title` line for card previews (section files usually repeat their title). */
export function previewMarkdown(content: string) {
  return splitLead(content).rest
}

/** Every section of a page: `_sections` files plus `## ` heading blocks, in page order. */
export function pageSections(page: Pick<PageBundle, 'content' | 'sections'>): PageSectionItem[] {
  const chunks = splitChunks(page.content)
  const items: PageSectionItem[] = []
  chunks.forEach((chunk, index) => {
    if (chunk.heading === undefined) {
      const { rest } = splitLead(chunk.raw)
      const hasHeadings = chunks.length > 1
      // An Overview with only a `# Title` line says nothing: skip it when other sections exist.
      if (!rest.trim() && (hasHeadings || page.sections.length)) return
      items.push({ key: `chunk:${index}`, kind: hasHeadings ? 'intro' : 'body', title: hasHeadings ? 'Overview' : 'Content', content: rest.trim(), chunk: index })
      return
    }
    const body = chunk.raw.slice(chunk.raw.indexOf('\n') + 1 || chunk.raw.length)
    items.push({ key: `chunk:${index}`, kind: 'heading', title: chunk.heading, content: body.trim(), chunk: index })
  })
  for (const section of page.sections) {
    items.push({ key: `file:${section.path}`, kind: 'file', title: section.title, content: section.content, path: section.path })
  }
  if (!items.length) items.push({ key: 'chunk:0', kind: 'body', title: 'Content', content: '', chunk: 0 })
  return items
}

/** Rebuild page content with one body-backed section replaced. Other chunks stay byte for byte. */
export function replaceSectionInContent(content: string, section: PageSectionItem, title: string, body: string) {
  const chunks = splitChunks(content)
  const index = section.chunk ?? 0
  const chunk = chunks[index]
  if (!chunk) throw new Error('Section not found. Reload the page.')
  const nl = content.includes('\r\n') ? '\r\n' : '\n'
  const text = body.trim()
  const tail = index < chunks.length - 1 ? nl + nl : nl
  if (chunk.heading === undefined) {
    chunks[index] = { raw: splitLead(chunk.raw).lead + (text ? text + tail : ''), heading: undefined }
  } else {
    chunks[index] = { raw: `## ${title.trim() || chunk.heading}${nl}${nl}${text ? text + tail : ''}`, heading: title }
  }
  return chunks.map((item) => item.raw).join('')
}

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-') || 'section'
}

/** Save one section. Body sections refetch the page first so a stale copy never overwrites newer edits. */
export async function saveSection(page: PageBundle, section: PageSectionItem, title: string, body: string): Promise<PageBundle> {
  if (section.kind === 'file' && section.path) return api.upsertSection(page.path, section.path, title.trim() || section.title, body)
  const fresh = await api.page(page.path)
  const freshItem = pageSections(fresh).find((item) => item.key === section.key)
  if (!freshItem || freshItem.title !== section.title) throw new Error('This page changed. Reload and try again.')
  return api.writePage(fresh.path, replaceSectionInContent(fresh.content, section, title, body), fresh.frontmatter)
}

/** Add a section: a `_sections` file when the page already uses them, else a `## ` heading at the end. */
export async function addSection(page: PageBundle, title: string): Promise<PageBundle> {
  const clean = title.trim()
  if (page.sections.length) {
    const taken = new Set(page.sections.map((section) => section.path))
    const base = slugify(clean)
    let path = `_sections/${base}.md`
    for (let n = 2; taken.has(path); n++) path = `_sections/${base}-${n}.md`
    return api.upsertSection(page.path, path, clean, `# ${clean}\n`)
  }
  const fresh = await api.page(page.path)
  const content = fresh.content.replace(/\s*$/, '')
  return api.writePage(fresh.path, `${content}${content ? '\n\n' : ''}## ${clean}\n\n`, fresh.frontmatter)
}

/** How many local file events a save of this section kind fires (see Editor's localWriteEventsToIgnore). */
export const sectionWriteEvents = (kind: PageSectionItem['kind'] | 'new-file') => (kind === 'file' || kind === 'new-file' ? 2 : 1)
