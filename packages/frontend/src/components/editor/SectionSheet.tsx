import { Eye, FileText, Pencil, Plus, Save, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PageBundle } from '../../lib/api'
import { addSection, previewMarkdown, saveSection, sectionWriteEvents, type PageSectionItem } from '../../lib/pageSections'
import { ctaButton } from '../ui/Button'
import { zoneBand, ZoneRule, zoneTitle } from '../ui/ZoneHeader'
import { MarkdownPreview } from './MarkdownPreview'

const BlockEditor = lazy(() => import('./BlockEditor').then((module) => ({ default: module.BlockEditor })))

const pill = 'flex items-center gap-1 rounded-full border-[1.5px] px-3 py-1 text-xs font-semibold transition'

/**
 * Read or edit one page section in a sticky-card modal. Rendered in a portal on
 * document.body; mount it outside any pan/zoom canvas so its events stay its own.
 */
export function SectionSheet({
  page,
  section,
  mayWrite,
  startEditing = false,
  onClose,
  onSaved,
  onWrite,
}: {
  page: PageBundle
  section: PageSectionItem
  mayWrite: boolean
  startEditing?: boolean
  onClose: () => void
  onSaved: (page: PageBundle) => void
  /** Called with the file events a save fires (negative to undo after a failed save). */
  onWrite?: (events: number) => void
}) {
  const [editing, setEditing] = useState(mayWrite && startEditing)
  const [title, setTitle] = useState(section.title)
  const [draft, setDraft] = useState(section.content)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [closing, setClosing] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const wheelAccumRef = useRef(0)
  const wheelDecayRef = useRef<number | null>(null)
  const dirty = draft !== section.content || title !== section.title
  const titleEditable = section.kind === 'file' || section.kind === 'heading'

  const closeSmoothly = () => {
    if (closing) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      onClose()
      return
    }
    setClosing(true)
    window.setTimeout(onClose, 130)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !dirty) closeSmoothly()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => () => {
    if (wheelDecayRef.current !== null) window.clearTimeout(wheelDecayRef.current)
  }, [])

  const save = async () => {
    if (!mayWrite || busy) return
    setBusy(true)
    setError('')
    const events = sectionWriteEvents(section.kind)
    onWrite?.(events)
    try {
      const updated = await saveSection(page, section, title, draft)
      onSaved(updated)
      setEditing(false)
    } catch (err) {
      onWrite?.(-events)
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <div
      className={`fixed inset-0 z-50 grid place-items-center bg-overlay p-2 backdrop-blur-[2px] transition-opacity duration-150 sm:p-6 ${closing ? 'opacity-0' : 'opacity-100'}`}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !dirty) closeSmoothly()
      }}
      onWheel={(event) => {
        if (editing || dirty || closing) return
        if (event.deltaY <= 0) {
          wheelAccumRef.current = 0
          return
        }
        const scroller = bodyRef.current
        const canScroll = Boolean(scroller && scroller.scrollHeight > scroller.clientHeight + 4)
        const atBottom = !scroller || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4
        if (canScroll && !atBottom && !event.ctrlKey && !event.metaKey) return
        wheelAccumRef.current += Math.min(120, event.deltaY)
        if (wheelAccumRef.current >= 160) {
          wheelAccumRef.current = 0
          closeSmoothly()
          return
        }
        if (wheelDecayRef.current !== null) window.clearTimeout(wheelDecayRef.current)
        wheelDecayRef.current = window.setTimeout(() => {
          wheelAccumRef.current = 0
        }, 320)
      }}
      role="presentation"
    >
      <section
        aria-label={section.title}
        aria-modal="true"
        className={`mm-page-enter flex max-h-[calc(100dvh-1rem)] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border-[3px] border-hero-edge bg-card shadow-hard-lg transition-transform duration-150 sm:max-h-[calc(100dvh-3rem)] ${closing ? 'scale-95' : ''}`}
        role="dialog"
      >
        <header className={`${zoneBand} flex-wrap gap-y-2 px-4 py-2.5 sm:px-5`}>
          <FileText size={15} className="shrink-0 text-accent" />
          {editing && titleEditable ? (
            <input
              aria-label="Section title"
              className="min-w-0 flex-1 rounded-full border-[1.5px] border-edge bg-input px-3 py-1 font-display text-base font-bold text-text-heading outline-none focus:border-accent"
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
          ) : (
            <h2 className={zoneTitle}>{title}</h2>
          )}
          <ZoneRule />
          {mayWrite && (
            <div className="flex items-center gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5 text-xs" role="group" aria-label="Section mode">
              {([
                [false, 'Read', Eye],
                [true, 'Edit', Pencil],
              ] as const).map(([value, label, Icon]) => (
                <button
                  key={label}
                  aria-pressed={editing === value}
                  className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${editing === value ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`}
                  onClick={() => setEditing(value)}
                  type="button"
                >
                  <Icon size={12} /> {label}
                </button>
              ))}
            </div>
          )}
          {mayWrite && (
            <button
              className={`${pill} ${ctaButton}`}
              disabled={!dirty || busy}
              onClick={() => void save()}
              type="button"
            >
              <Save size={12} /> {busy ? 'Saving...' : 'Save'}
            </button>
          )}
          <button aria-label="Close" className="grid size-8 place-items-center rounded-full border-[1.5px] border-edge bg-card text-text-muted hover:text-text" onClick={onClose} title={dirty ? 'Close and drop changes' : 'Close'} type="button">
            <X size={15} />
          </button>
        </header>
        {error && <p className="shrink-0 border-b border-danger/30 bg-danger/10 px-5 py-2 text-sm text-danger">{error}</p>}
        <div ref={bodyRef} className="workspace-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
          {editing ? (
            <Suspense fallback={<div className="grid min-h-[40vh] place-items-center text-sm text-text-muted">Loading editor...</div>}>
              <BlockEditor pageId={page.id} className="min-h-[40vh] w-full" value={draft} onChange={setDraft} />
            </Suspense>
          ) : draft.trim() ? (
            <MarkdownPreview content={section.kind === 'file' ? previewMarkdown(draft) : draft} frameless />
          ) : (
            <p className="text-sm text-text-muted">This section is empty.{mayWrite ? ' Select Edit to write.' : ''}</p>
          )}
        </div>
      </section>
    </div>,
    document.body,
  )
}

/** `+ Section` pill that opens into a title field. */
export function NewSectionButton({
  page,
  onCreated,
  onWrite,
  className = '',
}: {
  page: PageBundle
  onCreated: (page: PageBundle) => void
  onWrite?: (events: number) => void
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)

  if (!open) {
    return (
      <button className={`${pill} border-dashed border-edge bg-card text-text-muted hover:border-accent hover:text-text ${className}`} onClick={() => setOpen(true)} type="button">
        <Plus size={12} /> Section
      </button>
    )
  }
  return (
    <form
      className={`flex items-center gap-1 rounded-full border-[1.5px] border-accent bg-card p-0.5 ${className}`}
      onSubmit={async (event) => {
        event.preventDefault()
        if (!title.trim() || busy) return
        setBusy(true)
        const events = sectionWriteEvents(page.sections.length ? 'new-file' : 'heading')
        onWrite?.(events)
        try {
          onCreated(await addSection(page, title))
          setOpen(false)
          setTitle('')
        } catch {
          onWrite?.(-events)
        } finally {
          setBusy(false)
        }
      }}
    >
      <input
        aria-label="Section title"
        autoFocus
        className="w-32 min-w-0 bg-transparent px-2 text-xs text-text outline-none"
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
        placeholder="Section title"
        value={title}
      />
      <button className={`rounded-full px-2.5 py-0.5 text-xs ${ctaButton}`} disabled={busy || !title.trim()} type="submit">
        Add
      </button>
      <button aria-label="Cancel" className="grid size-5 place-items-center rounded-full text-text-muted hover:text-text" onClick={() => setOpen(false)} type="button">
        <X size={12} />
      </button>
    </form>
  )
}
