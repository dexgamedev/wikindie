import { Mic, MicOff, Pin, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { breadcrumbsFromPath, countDescendants, findTreeNode, flattenTree, pageUrl } from '../../lib/paths'
import { useFilesStore, usePinnedPagesStore } from '../../lib/store'
import { compileSearchRegex } from '../../lib/taskFilters'
import { ctaButton } from '../ui/Button'
import { PageIcon } from '../ui/PageIcon'

const iconButton = 'grid size-9 shrink-0 place-items-center rounded-full text-text-muted transition hover:bg-accent/10 hover:text-text'

/* ---------- search ---------- */

/** Regex search with a safe fallback: an invalid pattern becomes a literal, case-insensitive match. */
export function compilePageQuery(query: string) {
  const { regex, error } = compileSearchRegex(query)
  if (regex) return { regex, error: '' }
  return { regex: new RegExp(query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), error }
}

function Highlight({ text, regex }: { text: string; regex: RegExp }) {
  const match = regex.exec(text)
  if (!match || !match[0]) return <>{text}</>
  return (
    <>
      {text.slice(0, match.index)}
      <mark className="rounded bg-note-amber px-0.5 text-text-heading ring-1 ring-note-amber-edge">{match[0]}</mark>
      {text.slice(match.index + match[0].length)}
    </>
  )
}

export function SearchResultsGrid({ query, onClear }: { query: string; onClear: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const pinnedPaths = usePinnedPagesStore((state) => state.pinnedPaths)
  const togglePin = usePinnedPagesStore((state) => state.togglePin)
  const { regex, error } = useMemo(() => compilePageQuery(query), [query])
  const all = useMemo(() => flattenTree(tree), [tree])
  const titles = useMemo(() => new Map(all.map((node) => [node.path, node.title])), [all])
  const matches = useMemo(() => all.filter((node) => regex.test(node.title) || regex.test(node.path)), [all, regex])

  return (
    <div className="board-grid-bg workspace-scroll @container h-full overflow-y-auto px-3 pb-8 pt-20 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-display text-lg font-bold text-text-heading">
            {matches.length} {matches.length === 1 ? 'match' : 'matches'}
          </span>
          <code className="rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 font-mono text-xs text-text-code">/{query.trim()}/i</code>
          {error && <span className="rounded-full bg-note-amber px-2.5 py-0.5 text-xs font-semibold text-on-amber" title={error}>Invalid regex. Literal text search is used.</span>}
          <span className="ml-auto hidden text-xs text-text-muted sm:inline">Press Esc to close</span>
        </div>

        {matches.length === 0 ? (
          <div className="rounded-3xl border-[1.5px] border-dashed border-edge bg-card/70 px-6 py-12 text-center text-sm text-text-muted">No page or board matches this search.</div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-4">
            {matches.slice(0, 200).map((node) => {
              const crumbs = breadcrumbsFromPath(node.path).slice(0, -1).map((crumb) => titles.get(crumb.path) ?? crumb.label)
              const childCount = countDescendants(node)
              const isBoard = node.type === 'board'
              const isPinned = pinnedPaths.includes(node.path)
              return (
                <li key={node.path} className="group relative">
                  <Link
                    className={`flex h-full flex-col gap-2 rounded-3xl border-2 p-4 shadow-hard-sm transition hover:-translate-y-0.5 hover:shadow-hard ${isBoard ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-card'}`}
                    onClick={onClear}
                    to={pageUrl(node.path)}
                  >
                    <div className="flex items-center gap-2 pr-8">
                      <PageIcon icon={node.icon} fallback={isBoard ? 'board' : 'page'} className="text-xl" />
                      <span className="rounded-full border border-edge bg-card/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">{isBoard ? 'Board' : 'Page'}</span>
                      {childCount > 0 && <span className="ml-auto rounded-full bg-card/70 px-2 py-0.5 text-[11px] font-medium text-text-muted">{childCount} inside</span>}
                    </div>
                    <span className="font-display text-base font-bold leading-snug text-text-heading">
                      <Highlight text={node.title} regex={regex} />
                    </span>
                    <span className="truncate text-xs text-text-muted">{crumbs.length ? crumbs.join(' / ') : 'Root'}</span>
                  </Link>
                  <button
                    aria-label={isPinned ? `Unpin ${node.title}` : `Pin ${node.title} to quick access`}
                    aria-pressed={isPinned}
                    className={`absolute right-3 top-3 grid size-7 place-items-center rounded-full border-[1.5px] transition ${
                      isPinned
                        ? 'border-cta-edge bg-accent-warm text-accent-foreground shadow-hard-sm'
                        : 'border-edge bg-card text-text-muted opacity-0 hover:border-accent hover:text-accent focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
                    }`}
                    onClick={(event) => {
                      event.stopPropagation()
                      togglePin(node.path)
                    }}
                    title={isPinned ? 'Unpin from quick access' : 'Pin to quick access'}
                    type="button"
                  >
                    <Pin size={13} className={isPinned ? 'fill-current' : ''} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

/* ---------- voice dictation (Web Speech API) ---------- */

type SpeechResultList = ArrayLike<ArrayLike<{ transcript: string }>>
interface SpeechRecognitionLike {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { results: SpeechResultList }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}
type SpeechCtor = new () => SpeechRecognitionLike

function speechCtor(): SpeechCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition
}

function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const supported = useMemo(() => Boolean(speechCtor()), [])

  const stop = useCallback(() => recognitionRef.current?.stop(), [])

  const start = useCallback(() => {
    const Ctor = speechCtor()
    if (!Ctor) return
    const recognition = new Ctor()
    recognition.lang = navigator.language || 'en-US'
    recognition.interimResults = true
    recognition.continuous = false
    recognition.onresult = (event) => {
      const text = Array.from(event.results, (result) => result[0]?.transcript ?? '').join('').trim().replace(/[.!?]$/, '')
      onText(text)
    }
    recognition.onend = () => {
      recognitionRef.current = null
      setListening(false)
    }
    recognition.onerror = recognition.onend
    recognitionRef.current = recognition
    setListening(true)
    recognition.start()
  }, [onText])

  useEffect(() => () => recognitionRef.current?.stop(), [])

  return { supported, listening, start, stop }
}

/* ---------- search overlay ---------- */

/** Floating regex search, opened from the rail or Ctrl/Cmd+K. Results render over <main> while the page stays mounted. */
export function SearchOverlay({ query, setQuery, onClose }: { query: string; setQuery: (value: string) => void; onClose: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const dictationBase = useRef('')
  const onDictation = useCallback((text: string) => {
    const base = dictationBase.current
    setQuery(base && text ? `${base} ${text}` : base || text)
  }, [setQuery])
  const dictation = useDictation(onDictation)
  const { stop } = dictation

  const close = useCallback(() => {
    stop()
    onClose()
  }, [onClose, stop])

  useEffect(() => {
    inputRef.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[role="listbox"]')) return
      event.preventDefault()
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  const toggleMic = () => {
    if (dictation.listening) return dictation.stop()
    dictationBase.current = query.trim()
    dictation.start()
    inputRef.current?.focus()
  }

  return (
    <>
      {!query && <button aria-label="Close search" className="absolute inset-0 z-30 bg-overlay/60 backdrop-blur-[1px]" onClick={close} type="button" />}
      <div aria-label="Search pages" className="absolute inset-x-0 top-3 z-40 mx-auto w-[min(640px,calc(100%-1.5rem))]" role="dialog">
        <div className={`flex h-12 items-center gap-1 rounded-full border-2 bg-card pl-4 pr-1.5 shadow-hard-lg ${dictation.listening ? 'border-danger' : 'border-edge focus-within:border-accent'}`}>
          <Search size={17} className="shrink-0 text-text-muted" />
          <input
            aria-label="Search pages"
            className="min-w-0 flex-1 bg-transparent py-2 text-[15px] text-text outline-none placeholder:text-text-muted"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={dictation.listening ? 'Listening...' : 'Search pages (regex)...'}
            ref={inputRef}
            spellCheck={false}
            value={query}
          />
          {query && (
            <button className={iconButton} onClick={() => { setQuery(''); inputRef.current?.focus() }} title="Clear" aria-label="Clear search" type="button">
              <X size={15} />
            </button>
          )}
          <button
            aria-label={dictation.listening ? 'Stop voice input' : 'Start voice input'}
            aria-pressed={dictation.listening}
            className={`relative grid size-9 shrink-0 place-items-center rounded-full transition ${
              !dictation.supported
                ? 'cursor-not-allowed text-text-muted/40'
                : dictation.listening
                  ? 'bg-danger text-content'
                  : 'text-text-muted hover:bg-accent/10 hover:text-text'
            }`}
            disabled={!dictation.supported}
            onClick={toggleMic}
            title={dictation.supported ? (dictation.listening ? 'Stop voice input' : 'Voice input') : 'Voice input is not supported in this browser'}
            type="button"
          >
            {dictation.listening && <span className="absolute inset-0 animate-ping rounded-full bg-danger/40" />}
            {dictation.supported ? <Mic size={16} className="relative" /> : <MicOff size={16} />}
          </button>
          <kbd className="hidden shrink-0 rounded-full border border-edge px-2 py-0.5 font-mono text-[10px] text-text-muted sm:inline">Esc</kbd>
        </div>
      </div>
      <span className="sr-only" aria-live="polite">{query ? 'Showing search results' : ''}</span>
    </>
  )
}

/* ---------- new page / board ---------- */

export function NewPageForm({ parentPath, onDone }: { parentPath?: string; onDone: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const setTree = useFilesStore((state) => state.setTree)
  const navigate = useNavigate()
  const [type, setType] = useState<'page' | 'board'>('page')
  const [name, setName] = useState('')
  const [atRoot, setAtRoot] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const parent = parentPath ? findTreeNode(tree, parentPath) : undefined

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const clean = name.trim()
    if (!clean || busy) return
    setBusy(true)
    setError('')
    try {
      const created = await api.createPage(clean, atRoot || !parent ? undefined : parent.path, type)
      setTree((await api.tree()).tree)
      onDone()
      navigate(pageUrl(created.path))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="mb-2 grid grid-cols-2 gap-1 rounded-full border-[1.5px] border-edge bg-surface p-0.5 text-xs" role="group" aria-label="Type">
        {(['page', 'board'] as const).map((option) => (
          <button
            key={option}
            aria-pressed={type === option}
            className={`flex items-center justify-center gap-1.5 rounded-full py-1 font-semibold transition ${type === option ? 'bg-text text-content' : 'text-text-muted hover:text-text'}`}
            onClick={() => setType(option)}
            type="button"
          >
            <PageIcon icon={option} /> {option === 'page' ? 'Page' : 'Board'}
          </button>
        ))}
      </div>
      <input
        autoFocus
        className="w-full rounded-xl border-[1.5px] border-edge bg-input px-3 py-2 text-sm text-text outline-none focus:border-accent"
        onChange={(event) => setName(event.target.value)}
        placeholder={type === 'board' ? 'Board name' : 'Page name'}
        value={name}
      />
      <div className="mt-2 flex items-center gap-2 text-xs text-text-muted">
        <span className="min-w-0 flex-1 truncate">In: {atRoot || !parent ? 'Root' : parent.title}</span>
        {parent && (
          <button className="shrink-0 rounded-full border border-edge px-2 py-0.5 hover:bg-surface-hover hover:text-text" onClick={() => setAtRoot((value) => !value)} type="button">
            {atRoot ? `Use ${parent.title}` : 'Use root'}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <button className={`mt-3 w-full rounded-full py-1.5 text-sm ${ctaButton}`} disabled={!name.trim() || busy} type="submit">
        {busy ? 'Creating...' : `Create ${type}`}
      </button>
    </form>
  )
}
