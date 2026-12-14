import { ChevronRight, FolderTree, Map as MapIcon, Mic, MicOff, Plus, Search, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import logoUrl from '../../assets/wikindie_logo.png'
import { useDismiss } from '../../hooks/useDismiss'
import { api, type TaskInfo } from '../../lib/api'
import { breadcrumbsFromPath, countDescendants, findTreeNode, flattenTree, pageUrl } from '../../lib/paths'
import { canWrite, useAuthStore, useFilesStore } from '../../lib/store'
import { compileSearchRegex } from '../../lib/taskFilters'
import { PageIcon } from '../ui/PageIcon'
import { ThemeToggle } from '../ui/ThemeToggle'
import { AccountMenu } from './AccountMenu'
import { TopBarNeedsYou } from './NeedsYouBanner'

const pill = 'rounded-full border-[1.5px] border-edge bg-card/95 shadow-hard backdrop-blur-md'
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
  const { regex, error } = useMemo(() => compilePageQuery(query), [query])
  const all = useMemo(() => flattenTree(tree), [tree])
  const titles = useMemo(() => new Map(all.map((node) => [node.path, node.title])), [all])
  const matches = useMemo(() => all.filter((node) => regex.test(node.title) || regex.test(node.path)), [all, regex])

  return (
    <div className="board-grid-bg workspace-scroll @container h-full overflow-y-auto px-3 pb-8 pt-3 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-display text-lg font-bold text-text-heading">
            {matches.length} {matches.length === 1 ? 'match' : 'matches'}
          </span>
          <code className="rounded-full border-[1.5px] border-edge bg-card px-2.5 py-0.5 font-mono text-xs text-text-code">/{query.trim()}/i</code>
          {error && <span className="rounded-full bg-note-amber px-2.5 py-0.5 text-xs text-accent" title={error}>Invalid regex. Literal text search is used.</span>}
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
              return (
                <li key={node.path}>
                  <Link
                    className={`group flex h-full flex-col gap-2 rounded-3xl border-[1.5px] p-4 shadow-hard-sm transition hover:-translate-y-0.5 hover:shadow-hard ${isBoard ? 'border-note-sage-edge bg-note-sage' : 'border-edge bg-note-cream'}`}
                    onClick={onClear}
                    to={pageUrl(node.path)}
                  >
                    <div className="flex items-center gap-2">
                      <PageIcon icon={node.icon} fallback={isBoard ? 'board' : 'page'} className="text-xl" />
                      <span className="rounded-full border border-edge bg-card/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">{isBoard ? 'Board' : 'Page'}</span>
                      {childCount > 0 && <span className="ml-auto rounded-full bg-card/70 px-2 py-0.5 text-[11px] font-medium text-text-muted">{childCount} inside</span>}
                    </div>
                    <span className="font-display text-base font-bold leading-snug text-text-heading">
                      <Highlight text={node.title} regex={regex} />
                    </span>
                    <span className="truncate text-xs text-text-muted">{crumbs.length ? crumbs.join(' / ') : 'Root'}</span>
                  </Link>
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

/* ---------- new page / board ---------- */

export function NewMenu({ parentPath, className = '' }: { parentPath?: string; className?: string }) {
  const tree = useFilesStore((state) => state.tree)
  const setTree = useFilesStore((state) => state.setTree)
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [type, setType] = useState<'page' | 'board'>('page')
  const [name, setName] = useState('')
  const [atRoot, setAtRoot] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = useCallback(() => setOpen(false), [])
  const rootRef = useDismiss<HTMLDivElement>(open, close)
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
      setOpen(false)
      setName('')
      navigate(pageUrl(created.path))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative" ref={rootRef}>
      <button
        aria-expanded={open}
        className={`flex h-9 items-center gap-1 rounded-full bg-text px-3 text-xs font-semibold text-content transition hover:brightness-110 ${className}`}
        onClick={() => {
          setOpen((value) => !value)
          setAtRoot(false)
          setError('')
        }}
        title="New page or board"
        type="button"
      >
        <Plus size={15} /> <span className="hidden sm:inline">New</span>
      </button>
      {open && (
        <form className="absolute right-0 top-full z-50 mt-2 w-[min(300px,calc(100vw-1.5rem))] rounded-2xl border-[1.5px] border-edge bg-card p-3 shadow-hard-lg" onSubmit={submit}>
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
          <button className="mt-3 w-full rounded-full bg-accent py-1.5 text-sm font-semibold text-accent-foreground transition hover:brightness-110 disabled:opacity-50" disabled={!name.trim() || busy} type="submit">
            {busy ? 'Creating...' : `Create ${type}`}
          </button>
        </form>
      )}
    </div>
  )
}

/* ---------- dock ---------- */

export function FloatingDock({
  attentionItems,
  onToggleTree,
  pagePath,
  query,
  setQuery,
  treeOpen,
}: {
  attentionItems: TaskInfo[]
  onToggleTree: () => void
  pagePath: string
  query: string
  setQuery: (value: string) => void
  treeOpen: boolean
}) {
  const tree = useFilesStore((state) => state.tree)
  const mayWrite = canWrite(useAuthStore((state) => state.role))
  const inputRef = useRef<HTMLInputElement>(null)
  const dictationBase = useRef('')
  const onDictation = useCallback((text: string) => {
    const base = dictationBase.current
    setQuery(base && text ? `${base} ${text}` : base || text)
  }, [setQuery])
  const dictation = useDictation(onDictation)

  const crumbs = useMemo(
    () => breadcrumbsFromPath(pagePath).map((crumb) => ({ ...crumb, node: findTreeNode(tree, crumb.path) })),
    [pagePath, tree],
  )

  const clear = useCallback(() => {
    dictation.stop()
    setQuery('')
  }, [dictation, setQuery])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      } else if (event.key === 'Escape' && query) {
        clear()
        inputRef.current?.blur()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [clear, query])

  const toggleMic = () => {
    if (dictation.listening) return dictation.stop()
    dictationBase.current = query.trim()
    dictation.start()
    inputRef.current?.focus()
  }

  return (
    <header className="relative z-30 shrink-0 px-2 pt-2 sm:px-3 sm:pt-3">
      <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
        {/* Left: Atlas, tree, crumbs */}
        <div className={`flex min-w-0 items-center gap-0.5 p-1 ${pill}`}>
          <Link
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-full pl-1 pr-2.5 transition hover:bg-accent/10"
            onClick={() => setQuery('')}
            title="Atlas"
            to="/"
          >
            <img src={logoUrl} alt="Wikindie" className="block h-7 w-auto" />
            <span className="hidden items-center gap-1 text-sm font-semibold text-text-heading sm:flex">
              <MapIcon size={14} className="text-accent" /> Atlas
            </span>
          </Link>
          <button aria-pressed={treeOpen} className={iconButton} onClick={onToggleTree} title="Tree" aria-label="Open tree" type="button">
            <FolderTree size={16} />
          </button>
          {crumbs.length > 0 && (
            <nav aria-label="Breadcrumbs" className="hidden min-w-0 max-w-[32vw] items-center overflow-hidden pr-2 text-sm md:flex">
              {crumbs.map((crumb, index) => (
                <Fragment key={crumb.path}>
                  <ChevronRight size={14} className="shrink-0 text-text-muted/60" />
                  <Link
                    className={`flex min-w-0 items-center gap-1 rounded-full px-1.5 py-0.5 hover:bg-accent/10 ${index === crumbs.length - 1 ? 'shrink font-semibold text-text-heading' : 'shrink-[2] text-text-muted hover:text-text'}`}
                    title={crumb.node?.title ?? crumb.label}
                    to={pageUrl(crumb.path)}
                  >
                    {index === crumbs.length - 1 && <PageIcon icon={crumb.node?.icon} fallback={crumb.node?.type === 'board' ? 'board' : 'page'} className="shrink-0 text-sm" />}
                    <span className="truncate">{crumb.node?.title ?? crumb.label}</span>
                  </Link>
                </Fragment>
              ))}
            </nav>
          )}
        </div>

        {/* Center: regex search + voice */}
        <div className={`order-last flex h-11 w-full items-center gap-1 pl-3.5 pr-1 md:order-none md:mx-auto md:w-auto md:max-w-xl md:flex-1 ${pill} ${dictation.listening ? 'ring-2 ring-danger/60' : 'focus-within:border-accent'}`}>
          <Search size={16} className="shrink-0 text-text-muted" />
          <input
            aria-label="Search pages"
            className="min-w-0 flex-1 bg-transparent py-2 text-sm text-text outline-none placeholder:text-text-muted"
            onChange={(event) => setQuery(event.target.value)}
            placeholder={dictation.listening ? 'Listening...' : 'Search pages (regex)...'}
            ref={inputRef}
            spellCheck={false}
            value={query}
          />
          {query ? (
            <button className={iconButton} onClick={clear} title="Clear search" aria-label="Clear search" type="button">
              <X size={15} />
            </button>
          ) : (
            <kbd className="hidden shrink-0 rounded-full border border-edge px-2 py-0.5 font-mono text-[10px] text-text-muted lg:inline">Ctrl K</kbd>
          )}
          <button
            aria-label={dictation.listening ? 'Stop voice input' : 'Start voice input'}
            aria-pressed={dictation.listening}
            className={`relative grid size-9 shrink-0 place-items-center rounded-full transition ${
              !dictation.supported
                ? 'cursor-not-allowed text-text-muted/40'
                : dictation.listening
                  ? 'bg-danger text-white'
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
        </div>

        {/* Right: needs you, new, theme, account */}
        <div className={`relative z-10 ml-auto flex shrink-0 items-center gap-1 p-1 md:ml-0 ${pill}`}>
          <TopBarNeedsYou items={attentionItems} />
          {mayWrite && <NewMenu parentPath={pagePath || undefined} />}
          <ThemeToggle />
          <AccountMenu direction="down" />
        </div>
      </div>
      {/* Hidden helper so screen readers know the main view changed. */}
      <span className="sr-only" aria-live="polite">{query ? 'Showing search results' : ''}</span>
    </header>
  )
}
