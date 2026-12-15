import { BookOpen, CheckCircle2, ChevronDown, ChevronRight, FileText, LayoutGrid, ListChecks, MoreHorizontal, Pencil, Plus, Save, Settings, Trash2 } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type PageBundle, type PageSection } from '../../lib/api'
import { useZoomOutToMap } from '../../hooks/useZoomOutToMap'
import { useMobileTaskPanel } from '../layout/AppLayout'
import { deskQuery, RailButton, RailMenu, RailMenuItem, railMenuDivider, RailSlot } from '../layout/LeftRail'
import { useMediaQuery } from '../kanban/roundtable/Roundtable'
import { findTreeNode, pageNameFromPath, pageUrl } from '../../lib/paths'
import { canDelete, canWrite, useAuthStore, useFilesStore } from '../../lib/store'
import { Button } from '../ui/Button'
import { IconPicker } from '../ui/IconPicker'
import { PageIcon } from '../ui/PageIcon'
import { ZoneHeader } from '../ui/ZoneHeader'
import { MarkdownPreview } from './MarkdownPreview'
import { NewSectionButton, SectionSheet } from './SectionSheet'
import { pageSections, previewMarkdown, type PageSectionItem } from '../../lib/pageSections'

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
}

function textStats(value: string) {
  const trimmed = value.trim()
  return {
    words: trimmed ? trimmed.split(/\s+/).length : 0,
    characters: value.length,
  }
}

function formatDiskSize(bytes: number) {
  if (bytes < 1024) return `${bytes.toLocaleString()} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex++
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`
}

function isCurrentPageEvent(currentPath: string, changedFilePath?: string) {
  if (!changedFilePath) return false
  if (changedFilePath === `${currentPath}.md`) return true
  if (changedFilePath === `${currentPath}/_Index.md`) return true
  if (changedFilePath.startsWith(`${currentPath}/_sections/`)) return true
  return false
}

const BlockEditor = lazy(() => import('./BlockEditor').then((module) => ({ default: module.BlockEditor })))

function BlockEditorFallback({ className }: { className: string }) {
  return <div className={`${className} grid place-items-center text-sm text-text-muted`}>Loading editor...</div>
}

export function Editor({
  page,
  onEditingChange,
  onPageChange,
}: {
  page: PageBundle
  onEditingChange?: (active: boolean) => void
  onPageChange: (page: PageBundle) => void
}) {
  const tree = useFilesStore((state) => state.tree)
  const role = useAuthStore((state) => state.role)
  const mayWrite = canWrite(role)
  const mayDelete = canDelete(role)
  const { openTasks } = useMobileTaskPanel()
  const navigate = useNavigate()
  const desk = useMediaQuery(deskQuery)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [content, setContent] = useState(page.content)
  const [savedContent, setSavedContent] = useState(page.content)
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState<'saved' | 'saving' | 'dirty'>('saved')
  const [externalChange, setExternalChange] = useState(false)
  const [childPagesOpen, setChildPagesOpen] = useState(false)

  const [title, setTitle] = useState(String(page.frontmatter.title ?? pageNameFromPath(page.path)))
  const [icon, setIcon] = useState(typeof page.frontmatter.icon === 'string' ? page.frontmatter.icon : '')
  const [metaEditing, setMetaEditing] = useState(false)
  const localWriteEventsToIgnore = useRef(0)

  const [sectionDrafts, setSectionDrafts] = useState<Record<string, { title: string; content: string }>>({})
  const [editingSection, setEditingSection] = useState<string | null>(null)
  const [addingSection, setAddingSection] = useState(false)
  const [newSectionTitle, setNewSectionTitle] = useState('')
  const [view, setView] = useState<'grid' | 'document'>('grid')
  const [openSection, setOpenSection] = useState<PageSectionItem | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  // Autosave does not call onPageChange, so build the grid from what was last saved.
  const gridPage = useMemo(() => ({ ...page, content: savedContent }), [page, savedContent])
  const gridSections = useMemo(() => pageSections(gridPage), [gridPage])
  const countWrite = (events: number) => {
    localWriteEventsToIgnore.current += events
  }

  const frontmatter = useMemo(
    () => ({
      ...page.frontmatter,
      title,
      icon: icon || undefined,
    }),
    [icon, page.frontmatter, title],
  )

  const childPages = useMemo(() => findTreeNode(tree, page.path)?.children ?? [], [page.path, tree])
  const stats = useMemo(() => {
    const sectionContent = Object.values(sectionDrafts).map((section) => section.content)
    return textStats([editing ? content : savedContent, ...sectionContent].join('\n\n'))
  }, [content, editing, savedContent, sectionDrafts])
  const statusLabel = mayWrite ? (status === 'dirty' ? 'Unsaved changes' : status === 'saving' ? 'Saving...' : 'Saved') : 'Read only'

  useEffect(() => {
    setContent(page.content)
    setSavedContent(page.content)
    setEditing(false)
    setStatus('saved')
    setExternalChange(false)
    setTitle(String(page.frontmatter.title ?? pageNameFromPath(page.path)))
    setIcon(typeof page.frontmatter.icon === 'string' ? page.frontmatter.icon : '')

    const nextDrafts: Record<string, { title: string; content: string }> = {}
    for (const section of page.sections) nextDrafts[section.path] = { title: section.title, content: section.content }
    setSectionDrafts(nextDrafts)
  }, [page])

  // A sheet belongs to one page: close it when a link moves us to another.
  useEffect(() => setOpenSection(null), [page.path])

  useEffect(() => {
    onEditingChange?.(editing || Boolean(editingSection) || Boolean(openSection) || status === 'dirty' || status === 'saving')
    return () => onEditingChange?.(false)
  }, [editing, editingSection, onEditingChange, openSection, status])

  useEffect(() => {
    if (status !== 'dirty' || !mayWrite) return
    const timer = window.setTimeout(async () => {
      setStatus('saving')
      localWriteEventsToIgnore.current += 1
      try {
        const updated = await api.writePage(page.path, content, frontmatter)
        setSavedContent(updated.content)
        setStatus('saved')
        setExternalChange(false)
      } catch {
        localWriteEventsToIgnore.current -= 1
        setStatus('dirty')
      }
    }, 500)
    return () => window.clearTimeout(timer)
  }, [content, frontmatter, mayWrite, page.path, status])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { type: string; path?: string }
      if (detail.type !== 'file:changed' || !isCurrentPageEvent(page.path, detail.path)) return
      if (localWriteEventsToIgnore.current > 0) {
        localWriteEventsToIgnore.current -= 1
        return
      }
      if (editing || editingSection || openSection || status === 'dirty' || status === 'saving') setExternalChange(true)
      else void api.page(page.path).then(onPageChange)
    }
    window.addEventListener('wikindie:event', handler)
    return () => window.removeEventListener('wikindie:event', handler)
  }, [editing, editingSection, onPageChange, openSection, page.path, status])

  const saveNow = async () => {
    if (!mayWrite) return
    setStatus('saving')
    localWriteEventsToIgnore.current += 1
    try {
      const updated = await api.writePage(page.path, content, frontmatter)
      setSavedContent(updated.content)
      setStatus('saved')
      setExternalChange(false)
    } catch {
      localWriteEventsToIgnore.current -= 1
      setStatus('dirty')
    }
  }

  const showPreview = async () => {
    if (status === 'dirty') await saveNow()
    setEditing(false)
  }

  const showGrid = async () => {
    if (status === 'dirty') await saveNow()
    setEditing(false)
    setView('grid')
  }

  const saveMeta = async () => {
    if (!mayWrite) return
    if (status === 'dirty') await saveNow()
    localWriteEventsToIgnore.current += 1
    try {
      const updated = await api.patchPageMeta(page.path, { title, icon: icon || undefined })
      onPageChange(updated)
      setMetaEditing(false)
    } catch {
      localWriteEventsToIgnore.current -= 1
    }
  }

  const saveSection = async (section: PageSection) => {
    if (!mayWrite) return
    const draft = sectionDrafts[section.path] ?? { title: section.title, content: section.content }
    localWriteEventsToIgnore.current += 2
    try {
      const updated = await api.upsertSection(page.path, section.path, draft.title.trim() || section.title, draft.content)
      onPageChange(updated)
      setEditingSection(null)
    } catch {
      localWriteEventsToIgnore.current -= 2
    }
  }

  const removeSection = async (sectionPath: string) => {
    if (!mayDelete) return
    localWriteEventsToIgnore.current += 2
    try {
      const updated = await api.deleteSection(page.path, sectionPath)
      onPageChange(updated)
    } catch {
      localWriteEventsToIgnore.current -= 2
    }
  }

  const addSection = async () => {
    if (!mayWrite) return
    const titleValue = newSectionTitle.trim()
    if (!titleValue) return
    const slug = slugify(titleValue) || 'section'
    const sectionPath = `_sections/${slug}.md`
    localWriteEventsToIgnore.current += 2
    try {
      const updated = await api.upsertSection(page.path, sectionPath, titleValue, `# ${titleValue}\n`)
      onPageChange(updated)
      setAddingSection(false)
      setNewSectionTitle('')
    } catch {
      localWriteEventsToIgnore.current -= 2
    }
  }

  const deletePage = async () => {
    if (!mayDelete) return
    await api.removePage(page.path)
    const parent = page.path.slice(0, Math.max(0, page.path.lastIndexOf('/')))
    navigate(parent ? pageUrl(parent) : '/')
  }

  const zoomOutProgress = useZoomOutToMap({
    containerRef: sectionRef,
    // Grid mode only scrolls when it stacks on mobile.
    scrollContainerRef: view === 'document' || !desk ? gridRef : undefined,
    pagePath: page.path,
    disabled: editing || Boolean(openSection) || metaEditing || addingSection,
  })

  const gridColsClass =
    gridSections.length <= 1
      ? 'grid-cols-1'
      : gridSections.length === 2
        ? 'grid-cols-1 @2xl:grid-cols-2'
        : gridSections.length === 4
          ? 'grid-cols-1 @2xl:grid-cols-2'
          : gridSections.length <= 6
            ? 'grid-cols-1 @2xl:grid-cols-2 @5xl:grid-cols-3'
            : 'grid-cols-1 @2xl:grid-cols-2 @5xl:grid-cols-3 @7xl:grid-cols-4'

  return (
    <>
    {status !== 'saved' && (
      <span className="absolute right-4 top-5 z-10 rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 font-mono text-[11px] text-text-muted shadow-hard-sm">{statusLabel}</span>
    )}
    <section
      ref={sectionRef}
      className="relative mx-2 mt-[60px] flex h-[calc(100%-60px)] min-h-0 flex-col overflow-hidden rounded-t-3xl border-[1.5px] border-b-0 border-edge bg-content shadow-hard transition-transform duration-150 sm:mx-3"
      style={zoomOutProgress > 0 ? { transform: `scale(${1 - zoomOutProgress * 0.05})` } : undefined}
    >
      <h1 className="sr-only">{title}</h1>
      <RailSlot>
        <RailButton active={view === 'grid'} icon={<LayoutGrid size={18} />} label="Grid view" only="desktop" onClick={() => void showGrid()} short="Grid" />
        <RailButton active={view === 'document'} icon={<FileText size={18} />} label="Document view" only="desktop" onClick={() => setView('document')} short="Doc" />
        {mayWrite && (
          <RailMenu icon={<Plus size={18} />} label="Add section" onOpenChange={setAddingSection} only="desktop" open={addingSection} popoverClassName="w-[280px]" short="Section">
            <form
              className="flex flex-col gap-2 p-1"
              onSubmit={(event) => {
                event.preventDefault()
                void addSection()
              }}
            >
              <input
                autoFocus
                aria-label="Section title"
                className="min-w-0 rounded-xl border-[1.5px] border-edge bg-input px-3 py-2 text-sm text-text outline-none focus:border-accent"
                onChange={(event) => setNewSectionTitle(event.target.value)}
                placeholder="Section title"
                value={newSectionTitle}
              />
              <Button disabled={!newSectionTitle.trim()} type="submit" variant="primary">Create section</Button>
            </form>
          </RailMenu>
        )}
        {mayWrite && view === 'document' && (
          <RailButton
            active={editing}
            icon={editing ? <BookOpen size={18} /> : <Pencil size={18} />}
            label={editing ? 'Read' : 'Edit'}
            only="desktop"
            onClick={() => (editing ? void showPreview() : setEditing(true))}
          />
        )}
        <RailMenu icon={<MoreHorizontal size={18} />} label="More page actions" onOpenChange={(open) => { if (!open) setConfirmDelete(false) }} popoverClassName="w-[220px]" short="More">
          {(close) => (
            <>
              <div className="min-[900px]:hidden">
                <RailMenuItem active={view === 'grid'} icon={<LayoutGrid size={15} />} onSelect={() => { void showGrid(); close() }}>Grid view</RailMenuItem>
                <RailMenuItem active={view === 'document'} icon={<FileText size={15} />} onSelect={() => { setView('document'); close() }}>Document view</RailMenuItem>
                {mayWrite && view === 'document' && (
                  <RailMenuItem icon={editing ? <BookOpen size={15} /> : <Pencil size={15} />} onSelect={() => { if (editing) void showPreview(); else setEditing(true); close() }}>
                    {editing ? 'Read' : 'Edit'}
                  </RailMenuItem>
                )}
                {mayWrite && (
                  <RailMenuItem icon={<Plus size={15} />} onSelect={() => { close(); setAddingSection(true) }}>Add section</RailMenuItem>
                )}
                {railMenuDivider}
              </div>
              <RailMenuItem icon={<ListChecks size={15} />} onSelect={() => { openTasks(); close() }}>Task overview</RailMenuItem>
              {mayWrite && (
                <RailMenuItem icon={<Settings size={15} />} onSelect={() => { setMetaEditing((open) => !open); close() }}>
                  {metaEditing ? 'Close page meta' : 'Page meta'}
                </RailMenuItem>
              )}
              {mayWrite && (
                <RailMenuItem disabled={status === 'saving'} icon={<Save size={15} />} onSelect={() => { void saveNow(); close() }}>Save now</RailMenuItem>
              )}
              {mayDelete && railMenuDivider}
              {mayDelete && (
                <RailMenuItem danger icon={<Trash2 size={15} />} onSelect={() => (confirmDelete ? void deletePage() : setConfirmDelete(true))}>
                  {confirmDelete ? 'Click again to delete' : 'Delete page'}
                </RailMenuItem>
              )}
            </>
          )}
        </RailMenu>
      </RailSlot>

      <div
        className={
          view === 'grid' && !metaEditing
            ? 'board-grid-bg @container workspace-scroll flex min-h-0 flex-1 flex-col overflow-hidden max-[899px]:overflow-y-auto'
            : 'workspace-scroll min-h-0 flex-1 overflow-y-auto bg-content'
        }
        ref={gridRef}
      >
        <div
          className={
            view === 'grid' && !metaEditing
              ? 'flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3 sm:p-5 max-[899px]:flex-none max-[899px]:overflow-visible'
              : 'mx-auto w-full max-w-5xl p-5 md:p-10'
          }
        >
          {externalChange && <div className="mb-6 rounded-md border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">This page changed on disk while you had local edits.</div>}

          {mayWrite && metaEditing && (
            <article className="mb-6 rounded-md border border-border bg-card p-5 shadow-sm shadow-shadow">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-text">Page meta</h3>
                  <p className="text-xs text-text-muted">Update the title and icon shown in navigation.</p>
                </div>
                <Button onClick={() => setMetaEditing(false)}>Close</Button>
              </div>

              <div className="space-y-5">
                <div className="space-y-1.5">
                  <label htmlFor="page-meta-title" className="block text-xs font-semibold uppercase tracking-wide text-text-muted">Title</label>
                  <input
                    id="page-meta-title"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Page title"
                    className="w-full rounded border border-border bg-input px-3 py-2 text-lg font-semibold text-text outline-none transition focus:border-accent"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <label className="block text-xs font-semibold uppercase tracking-wide text-text-muted">Icon</label>
                    <span className="flex items-center gap-2 text-xs text-text-muted">
                      Selected
                      <span className="grid size-9 place-items-center rounded-md border border-border bg-input text-xl">
                        <PageIcon icon={icon} />
                      </span>
                    </span>
                  </div>
                  <p className="text-xs text-text-muted">Pick an emoji below, or type ":" in the page body to insert one inline.</p>
                  <div className="rounded-md border border-border bg-input p-2">
                    <IconPicker onSelect={setIcon} />
                  </div>
                </div>
              </div>

              <div className="mt-5 flex gap-2 border-t border-border pt-4">
                <Button variant="primary" onClick={saveMeta}>Save changes</Button>
                <Button onClick={() => setMetaEditing(false)}>Cancel</Button>
              </div>
            </article>
          )}

          {childPages.length > 0 && view === 'document' && (
            <div className="mb-6 rounded-md border border-border bg-card shadow-sm shadow-shadow">
              <button
                aria-expanded={childPagesOpen}
                className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition hover:bg-accent/8"
                onClick={() => setChildPagesOpen((open) => !open)}
                type="button"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {childPagesOpen ? <ChevronDown size={16} className="shrink-0 text-text-muted" /> : <ChevronRight size={16} className="shrink-0 text-text-muted" />}
                  <span className="text-sm font-semibold uppercase tracking-wide text-text-muted">Pages</span>
                </span>
                <span className="shrink-0 text-xs text-text-muted">{childPages.length} linked automatically</span>
              </button>
              {childPagesOpen && (
                <div className="grid grid-cols-1 gap-4 border-t border-border p-5 sm:grid-cols-2 xl:grid-cols-3">
                  {childPages.map((child) => (
                    <Link
                      key={child.path}
                      to={pageUrl(child.path)}
                      className="group rounded-md border border-border bg-card p-4 transition hover:border-accent hover:bg-accent/10"
                    >
                      <div className="mb-1 flex min-w-0 items-center gap-2">
                        <PageIcon icon={child.icon} fallback={child.type === 'board' ? 'board' : 'page'} />
                        <span className="min-w-0 truncate font-medium text-text group-hover:text-text">{child.title}</span>
                      </div>
                      <p className="truncate text-xs text-text-muted">{child.path}</p>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          {view === 'grid' ? (
            <>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
                <nav aria-label="Sections" className="flex flex-wrap items-center gap-1.5">
                  {gridSections.map((section) => (
                    <button
                      key={section.key}
                      className="max-w-[180px] truncate rounded-full border-[1.5px] border-edge bg-card px-3 py-1 text-xs font-semibold text-text shadow-hard-sm transition hover:border-accent"
                      onClick={() => setOpenSection(section)}
                      type="button"
                    >
                      {section.title}
                    </button>
                  ))}
                  {mayWrite && <NewSectionButton page={gridPage} onCreated={onPageChange} onWrite={countWrite} className="shadow-hard-sm" />}
                </nav>
                {childPages.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
                    <span className="mr-0.5 font-mono text-[10px] uppercase tracking-wider">Inside</span>
                    {childPages.map((child) => (
                      <Link
                        key={child.path}
                        to={pageUrl(child.path)}
                        className="inline-flex items-center gap-1 rounded-full border border-edge bg-card px-2.5 py-0.5 font-medium text-text transition hover:border-accent"
                      >
                        <PageIcon icon={child.icon} fallback={child.type === 'board' ? 'board' : 'page'} className="size-3.5" />
                        <span className="max-w-[120px] truncate">{child.title}</span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <div className={`grid min-h-0 flex-1 auto-rows-fr gap-3 overflow-hidden pb-1.5 max-[899px]:flex-none max-[899px]:auto-rows-auto max-[899px]:overflow-visible ${gridColsClass}`}>
                {gridSections.map((section) => {
                  const preview = section.kind === 'file' ? previewMarkdown(section.content) : section.content
                  return (
                    <div
                      key={section.key}
                      aria-label={`Open ${section.title}`}
                      className="group relative flex min-h-0 cursor-pointer flex-col overflow-hidden rounded-3xl border-[2.5px] border-edge bg-card text-left shadow-hard transition hover:border-accent"
                      data-section-key={section.key}
                      onClick={(event) => {
                        if ((event.target as HTMLElement).closest('a')) return
                        setOpenSection(section)
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          setOpenSection(section)
                        }
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <ZoneHeader className="px-4 py-2.5 sm:px-5" dot="bg-accent" title={section.title}>
                        {mayWrite && <Pencil size={13} className="shrink-0 text-text-muted transition group-hover:text-accent" />}
                      </ZoneHeader>
                      <div className="relative min-h-0 flex-1 overflow-hidden px-4 pt-3 [mask-image:linear-gradient(to_bottom,black_75%,transparent)] sm:px-5">
                        {preview.trim() ? <MarkdownPreview content={preview} compact frameless /> : <p className="text-sm text-text-muted">Empty section.</p>}
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          ) : mayWrite && editing ? (
            <div className="mb-10 overflow-hidden rounded-md border border-border/70 bg-card p-2 md:p-4">
              <Suspense fallback={<BlockEditorFallback className="min-h-[52vh] w-full" />}>
                <BlockEditor
                  pageId={page.id}
                  className="min-h-[52vh] w-full"
                  value={content}
                  onChange={(md) => {
                    setContent(md)
                    setStatus('dirty')
                  }}
                />
              </Suspense>
            </div>
          ) : (
            <div className="mb-10">
              <MarkdownPreview content={savedContent} frameless />
            </div>
          )}

          {view === 'document' && <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">Sections</h3>
        </div>


        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {page.sections.map((section) => {
            const draft = sectionDrafts[section.path] ?? { title: section.title, content: section.content }
            const sectionEditing = editingSection === section.path

            return (
              <article key={section.path} className="rounded-md border border-border bg-card p-5 shadow-sm shadow-shadow">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  {mayWrite && sectionEditing ? (
                    <input
                      value={draft.title}
                      onChange={(event) => setSectionDrafts((prev) => ({ ...prev, [section.path]: { ...draft, title: event.target.value } }))}
                      className="min-w-0 flex-1 rounded border border-accent bg-input px-2 py-1.5 text-sm text-text outline-none"
                    />
                  ) : (
                    <h4 className="font-semibold">{draft.title}</h4>
                  )}
                  <div className="flex gap-2">
                    {mayWrite && sectionEditing ? (
                      <>
                        <Button onClick={() => void saveSection(section)}>Save</Button>
                        <Button onClick={() => setEditingSection(null)}>Preview</Button>
                      </>
                    ) : (
                      mayWrite && <Button onClick={() => setEditingSection(section.path)}>Edit</Button>
                    )}
                    {mayDelete && <Button onClick={() => void removeSection(section.path)}>Remove</Button>}
                  </div>
                </div>
                {mayWrite && sectionEditing ? (
                  <div className="overflow-hidden rounded-md border border-border bg-input p-2">
                    <Suspense fallback={<BlockEditorFallback className="min-h-[180px] w-full" />}>
                      <BlockEditor
                        pageId={page.id}
                        className="min-h-[180px] w-full"
                        value={draft.content}
                        onChange={(md) => setSectionDrafts((prev) => ({ ...prev, [section.path]: { ...draft, content: md } }))}
                      />
                    </Suspense>
                  </div>
                ) : (
                  <MarkdownPreview content={draft.content} frameless />
                )}
              </article>
            )
          })}
          {!page.sections.length && (
            <div className="rounded-md border border-dashed border-border px-3 py-4 text-sm text-text-muted xl:col-span-2">
              No sections yet. Add one to split this page into modular sub-files.
            </div>
          )}
        </div>
          </div>}
      </div>
      </div>

      <footer className="flex min-h-10 shrink-0 items-center justify-between gap-3 border-t border-border bg-panel px-3 text-xs text-text-muted md:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span>{stats.words.toLocaleString()} words</span>
          <span>{stats.characters.toLocaleString()} characters</span>
          <span>{formatDiskSize(page.diskSizeBytes)} disk</span>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="hidden items-center gap-1.5 sm:flex">
            <CheckCircle2 size={13} className={status === 'saved' ? 'text-success' : 'text-text-muted'} /> Markdown
          </span>
          <span>{view === 'grid' ? 'Grid' : editing ? 'Editing' : 'Live Preview'}</span>
        </div>
      </footer>
      {zoomOutProgress > 0 && (
        <div className="pointer-events-none absolute bottom-12 left-1/2 z-40 w-56 -translate-x-1/2 overflow-hidden rounded-full border-[1.5px] border-accent bg-card/95 px-3.5 py-2 text-center shadow-hard">
          <span className="block text-xs font-semibold text-text-heading">Zooming out to Mind Map...</span>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface">
            <div className="h-full w-full origin-left rounded-full bg-accent" style={{ transform: `scaleX(${zoomOutProgress})` }} />
          </div>
        </div>
      )}
      {openSection && (
        <SectionSheet
          key={openSection.key}
          page={gridPage}
          section={openSection}
          mayWrite={mayWrite}
          onClose={() => setOpenSection(null)}
          onSaved={(updated) => {
            onPageChange(updated)
            setOpenSection(null)
          }}
          onWrite={countWrite}
        />
      )}
    </section>
    </>
  )
}
