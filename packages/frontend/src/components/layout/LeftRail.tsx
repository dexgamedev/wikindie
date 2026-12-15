import { Activity, ChevronDown, FilePlus2, FolderTree, Moon, Network, Pin, Search, Sun, X } from 'lucide-react'
import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useDismiss } from '../../hooks/useDismiss'
import { useTheme } from '../../hooks/useTheme'
import type { TaskInfo, TreeNode } from '../../lib/api'
import { atlasUrl, breadcrumbsFromPath, findTreeNode, flattenTree, isAtlasPath, pageUrl } from '../../lib/paths'
import { canWrite, useAuthStore, useFilesStore, usePinnedPagesStore, useRuntimeConfigStore } from '../../lib/store'
import { PageIcon } from '../ui/PageIcon'
import { WikindieLogo } from '../ui/WikindieLogo'
import { AccountMenu } from './AccountMenu'
import { NewPageForm } from './SearchOverlay'

/* The rail is a 56px column at 900px and up; below that it floats as a bottom bar. */
export const deskQuery = '(min-width: 900px)'

/* ---------- context slot: pages put their own tools into the rail ---------- */

export const RailSlotContext = createContext<HTMLElement | null>(null)

export function RailSlot({ children }: { children: ReactNode }) {
  const host = useContext(RailSlotContext)
  return host ? createPortal(children, host) : null
}

/* ---------- buttons ---------- */

type Only = 'desktop' | 'mobile'
const onlyClass = (only?: Only) => (only === 'desktop' ? 'max-[899px]:hidden' : only === 'mobile' ? 'min-[900px]:hidden' : '')

export function RailButton({
  label,
  short,
  icon,
  active = false,
  tone = 'default',
  badge,
  only,
  expanded,
  shortcut,
  onClick,
  buttonRef,
}: {
  label: string
  /** Mobile caption under the icon; defaults to the label. */
  short?: string
  icon: ReactNode
  active?: boolean
  tone?: 'default' | 'cta'
  badge?: ReactNode
  only?: Only
  expanded?: boolean
  shortcut?: string
  onClick?: () => void
  buttonRef?: React.Ref<HTMLButtonElement>
}) {
  const toneClass =
    tone === 'cta'
      ? 'border-[1.5px] border-cta-edge bg-accent-warm text-accent-foreground shadow-hard-sm hover:brightness-105'
      : active
        ? 'bg-surface-hover text-text-heading'
        : 'text-text-muted hover:bg-surface-hover hover:text-text'
  return (
    <button
      ref={buttonRef}
      aria-expanded={expanded}
      aria-label={label}
      aria-pressed={tone === 'default' && expanded === undefined ? active : undefined}
      className={`group relative grid size-[38px] shrink-0 place-items-center rounded-[10px] transition ${toneClass} ${
        active && tone === 'default' ? 'before:absolute before:-left-[9px] before:top-2 before:bottom-2 before:w-[3.5px] before:rounded-r before:bg-accent max-[899px]:before:hidden' : ''
      } max-[899px]:h-auto max-[899px]:w-auto max-[899px]:min-w-[46px] max-[899px]:gap-1 max-[899px]:px-1.5 max-[899px]:py-1.5 ${onlyClass(only)}`}
      onClick={onClick}
      type="button"
    >
      {icon}
      <span className="text-[10px] font-semibold leading-none min-[900px]:hidden">{short ?? label}</span>
      {badge !== undefined && badge !== 0 && (
        <span className="absolute -right-1.5 -top-1.5 grid max-[899px]:right-0 max-[899px]:top-0 h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-panel bg-accent-warm px-1 font-mono text-[10px] font-bold leading-none text-accent-foreground">
          {badge}
        </span>
      )}
      <span className={`pointer-events-none absolute left-[calc(100%+12px)] top-1/2 z-50 -translate-y-1/2 whitespace-nowrap rounded-md bg-text px-2 py-1 text-[11.5px] font-semibold leading-none text-content opacity-0 shadow-hard-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 max-[899px]:hidden ${expanded ? 'hidden' : ''}`}>
        {label}
        {shortcut && <kbd className="ml-1.5 font-mono text-[10px] opacity-70">{shortcut}</kbd>}
      </span>
    </button>
  )
}

/**
 * Popover beside the rail (desktop) or above the bottom bar (mobile), portaled to body so no
 * transform or overflow clips it. role="dialog" keeps the wheel zoom-out from firing inside it.
 */
export function RailPopover({ anchor, label, onClose, className = 'w-[300px]', children }: {
  anchor: HTMLElement | null
  label: string
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<React.CSSProperties>({ opacity: 0 }) // not visibility: hidden, which would block autoFocus inside

  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current
      if (!el || !anchor) return
      const rect = anchor.getBoundingClientRect()
      if (window.matchMedia(deskQuery).matches) {
        const top = Math.max(12, Math.min(rect.top - 6, window.innerHeight - el.offsetHeight - 12))
        setStyle({ left: 66, top, maxHeight: window.innerHeight - 24 })
      } else {
        // A desktop-only anchor (opened from More) has no box on mobile: sit above the bottom bar instead.
        const barTop = rect.height ? rect.top : (anchor.closest('nav')?.getBoundingClientRect().top ?? window.innerHeight - 80)
        setStyle({ left: 12, right: 12, bottom: window.innerHeight - barTop + 18, maxHeight: barTop - 30 })
      }
    }
    place()
    const observer = new ResizeObserver(place)
    if (ref.current) observer.observe(ref.current)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [anchor])

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (ref.current?.contains(target) || anchor?.contains(target) || target.closest('[role="listbox"]')) return
      onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('[role="listbox"]')) return
      onClose()
      anchor?.focus()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={ref}
      aria-label={label}
      className={`workspace-scroll fixed z-[60] overflow-y-auto rounded-2xl border-[2.5px] border-edge bg-card p-2 font-sans text-text shadow-hard-lg max-[899px]:w-auto ${className}`}
      role="dialog"
      style={style}
    >
      {children}
    </div>,
    document.body,
  )
}

/** A rail button that toggles its own popover. */
export function RailMenu({ children, popoverClassName, open: controlledOpen, onOpenChange, ...button }: Omit<Parameters<typeof RailButton>[0], 'onClick' | 'buttonRef' | 'expanded'> & {
  children: ReactNode | ((close: () => void) => ReactNode)
  popoverClassName?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [ownOpen, setOwnOpen] = useState(false)
  const open = controlledOpen ?? ownOpen
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setOwnOpen(next)
    onOpenChange?.(next)
  }
  const close = () => setOpen(false)
  return (
    <>
      <RailButton {...button} active={button.active || open} buttonRef={setAnchor} expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <RailPopover anchor={anchor} className={popoverClassName} label={button.label} onClose={close}>
          {typeof children === 'function' ? children(close) : children}
        </RailPopover>
      )}
    </>
  )
}

/** One row in a rail popover menu. */
export function RailMenuItem({ icon, children, onSelect, danger = false, disabled = false, active = false }: {
  icon?: ReactNode
  children: ReactNode
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  active?: boolean
}) {
  return (
    <button
      className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition disabled:opacity-50 ${
        danger ? 'text-danger hover:bg-danger/10' : active ? 'bg-accent-soft font-semibold text-text-heading' : 'text-text hover:bg-surface-hover'
      }`}
      disabled={disabled}
      onClick={onSelect}
      type="button"
    >
      {icon}
      {children}
    </button>
  )
}

export const railMenuDivider = <div className="my-1 border-t border-border" />

/* ---------- the rail ---------- */

function ThemeButton() {
  const { theme, toggle } = useTheme()
  return (
    <RailButton
      icon={theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      label={theme === 'dark' ? 'Warm Paper (light)' : 'Pitch Ink (dark)'}
      only="desktop"
      onClick={toggle}
    />
  )
}

const maxDirectPins = 5

function QuickAccessList({
  nodes,
  activePath,
  onPick,
  onUnpin,
}: {
  nodes: TreeNode[]
  activePath: string
  onPick: (path: string) => void
  onUnpin: (path: string) => void
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-1 font-display text-[11px] font-extrabold uppercase tracking-[0.08em] text-text-muted">
        <Pin size={12} className="text-accent" /> Quick access
      </div>
      {nodes.map((node) => {
        const active = activePath === node.path
        return (
          <div
            key={node.path}
            className={`group flex items-center gap-1 rounded-xl pr-1 transition ${active ? 'bg-accent-soft' : 'hover:bg-surface-hover'}`}
          >
            <button
              className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-xs font-medium text-text"
              onClick={() => onPick(node.path)}
              type="button"
            >
              <PageIcon icon={node.icon} fallback={node.type === 'board' ? 'board' : 'page'} className="shrink-0 text-sm" />
              <span className={`min-w-0 truncate ${active ? 'font-semibold text-text-heading' : ''}`}>{node.title}</span>
              {node.type === 'board' && (
                <span className="ml-auto shrink-0 rounded-full border border-success/40 bg-note-sage px-1.5 py-px font-mono text-[9px] font-bold uppercase text-on-sage">
                  Board
                </span>
              )}
            </button>
            <button
              aria-label={`Unpin ${node.title}`}
              className="grid size-6 shrink-0 place-items-center rounded-lg text-text-muted opacity-60 transition hover:bg-danger/15 hover:text-danger hover:opacity-100"
              onClick={() => onUnpin(node.path)}
              title={`Unpin ${node.title}`}
              type="button"
            >
              <X size={12} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

function PinnedRailButton({
  node,
  active,
  waiting,
  onOpen,
  onUnpin,
}: {
  node: TreeNode
  active: boolean
  waiting: number
  onOpen: () => void
  onUnpin: () => void
}) {
  return (
    <div className="group/pin relative max-[899px]:hidden">
      <button
        aria-current={active ? 'page' : undefined}
        aria-label={`Quick access: ${node.title}`}
        className={`relative grid size-[38px] shrink-0 place-items-center rounded-[10px] border-[1.5px] transition ${
          active
            ? 'border-edge bg-surface-hover text-text-heading before:absolute before:-left-[10px] before:top-2 before:bottom-2 before:w-[3.5px] before:rounded-r before:bg-accent'
            : node.type === 'board'
              ? 'border-note-sage-edge/60 bg-note-sage/60 text-text-heading hover:border-accent hover:bg-note-sage'
              : 'border-transparent bg-surface/70 text-text-heading hover:border-edge hover:bg-surface-hover'
        }`}
        onClick={onOpen}
        onContextMenu={(event) => {
          event.preventDefault()
          onUnpin()
        }}
        type="button"
      >
        <PageIcon icon={node.icon} fallback={node.type === 'board' ? 'board' : 'page'} className="text-[17px]" />
        {waiting > 0 && (
          <span className="pointer-events-none absolute -right-1.5 -top-1.5 grid h-[17px] min-w-[17px] place-items-center rounded-full border-2 border-panel bg-accent-warm px-1 font-mono text-[9.5px] font-bold leading-none text-accent-foreground group-hover/pin:opacity-0">
            {waiting}
          </span>
        )}
      </button>
      <button
        aria-label={`Unpin ${node.title}`}
        className="absolute -right-1.5 -top-1.5 z-10 grid size-[18px] place-items-center rounded-full border border-edge bg-card text-text-muted opacity-0 shadow-hard-sm transition hover:border-danger hover:bg-danger hover:text-destructive-foreground focus-visible:opacity-100 group-hover/pin:opacity-100"
        onClick={(event) => {
          event.stopPropagation()
          onUnpin()
        }}
        title={`Unpin ${node.title}`}
        type="button"
      >
        <X size={10} strokeWidth={3} />
      </button>
      <span className="pointer-events-none absolute left-[calc(100%+12px)] top-1/2 z-50 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-md bg-text px-2 py-1 text-[11.5px] font-semibold leading-none text-content opacity-0 shadow-hard-sm transition-opacity group-hover/pin:opacity-100">
        <Pin size={10} className="shrink-0 opacity-75" />
        {node.title}
      </span>
    </div>
  )
}

export function LeftRail({ attentionItems, briefingOpen, pagePath, treeOpen, searchOpen, onOpenBriefing, onToggleTree, onOpenSearch, slotRef }: {
  attentionItems: TaskInfo[]
  briefingOpen: boolean
  pagePath: string
  treeOpen: boolean
  searchOpen: boolean
  onOpenBriefing: () => void
  onToggleTree: () => void
  onOpenSearch: () => void
  slotRef: (el: HTMLElement | null) => void
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const tree = useFilesStore((state) => state.tree)
  const pinnedPaths = usePinnedPagesStore((state) => state.pinnedPaths)
  const unpin = usePinnedPagesStore((state) => state.unpin)
  const mayWrite = canWrite(useAuthStore((state) => state.role))
  const publicDefaultPage = useRuntimeConfigStore((state) => state.config?.publicDefaultPage)
  const atlasTarget = atlasUrl(publicDefaultPage)
  const onBoard = pagePath ? findTreeNode(tree, pagePath)?.type === 'board' : false
  const onAtlas = isAtlasPath(location.pathname)

  const pinnedNodes = useMemo(
    () => pinnedPaths.map((path) => findTreeNode(tree, path)).filter((node): node is TreeNode => Boolean(node)),
    [pinnedPaths, tree],
  )
  const directPins = pinnedNodes.slice(0, maxDirectPins)
  const overflowPins = pinnedNodes.slice(maxDirectPins)

  return (
    <nav
      aria-label="Main"
      className="relative z-30 flex flex-col items-center gap-1.5 border-r-[1.5px] border-border bg-panel py-3 max-[899px]:fixed max-[899px]:inset-x-3 max-[899px]:bottom-[max(10px,env(safe-area-inset-bottom))] max-[899px]:flex-row max-[899px]:justify-around max-[899px]:gap-0.5 max-[899px]:overflow-x-auto max-[899px]:rounded-2xl max-[899px]:border-[1.5px] max-[899px]:border-chrome-edge max-[899px]:bg-chrome max-[899px]:p-1.5 max-[899px]:backdrop-blur-md max-[899px]:[scrollbar-width:none]"
    >
      <Link aria-label="Atlas home" className="mb-1.5 grid size-9 shrink-0 place-items-center transition-transform duration-300 hover:-rotate-6 hover:scale-105 max-[899px]:hidden" title="Wikindie Atlas" to={atlasTarget}>
        <WikindieLogo className="size-9" />
      </Link>

      <RailButton active={onAtlas} icon={<Network size={18} />} label="Atlas" onClick={() => navigate(atlasTarget)} />
      <RailButton active={treeOpen} icon={<FolderTree size={18} />} label="Pages tree" short="Tree" onClick={onToggleTree} />
      <RailButton active={searchOpen} icon={<Search size={18} />} label="Search" onClick={onOpenSearch} shortcut="Ctrl K" />
      <RailButton active={briefingOpen} badge={attentionItems.length} icon={<Activity size={18} className={attentionItems.length > 0 ? 'text-accent' : undefined} />} label="Briefing" onClick={onOpenBriefing} />
      {mayWrite && !onBoard && (
        <RailMenu icon={<FilePlus2 size={18} />} label="New page or board" short="New" popoverClassName="w-[300px] p-3">
          {(close) => <NewPageForm parentPath={pagePath || undefined} onDone={close} />}
        </RailMenu>
      )}

      {pinnedNodes.length > 0 && (
        <>
          <span aria-hidden className="my-1 h-px w-6 shrink-0 bg-border max-[899px]:hidden" />
          <div aria-label="Quick access" className="flex flex-col items-center gap-1.5 max-[899px]:hidden" role="group">
            {directPins.map((node) => {
              const waiting = attentionItems.filter((task) => task.boardPath === node.path || task.boardPath.startsWith(`${node.path}/`)).length
              return (
                <PinnedRailButton
                  key={node.path}
                  active={pagePath === node.path}
                  node={node}
                  onOpen={() => navigate(pageUrl(node.path))}
                  onUnpin={() => unpin(node.path)}
                  waiting={waiting}
                />
              )
            })}
            {overflowPins.length > 0 && (
              <RailMenu
                badge={`+${overflowPins.length}`}
                icon={<Pin size={16} className="text-accent" />}
                label="All quick access"
                only="desktop"
                popoverClassName="w-[260px]"
              >
                {(close) => (
                  <QuickAccessList
                    activePath={pagePath}
                    nodes={pinnedNodes}
                    onPick={(path) => {
                      close()
                      navigate(pageUrl(path))
                    }}
                    onUnpin={unpin}
                  />
                )}
              </RailMenu>
            )}
          </div>
          <RailMenu
            badge={pinnedNodes.length}
            icon={<Pin size={17} className="text-accent" />}
            label="Quick access"
            only="mobile"
            popoverClassName="w-[280px]"
            short="Pins"
          >
            {(close) => (
              <QuickAccessList
                activePath={pagePath}
                nodes={pinnedNodes}
                onPick={(path) => {
                  close()
                  navigate(pageUrl(path))
                }}
                onUnpin={unpin}
              />
            )}
          </RailMenu>
        </>
      )}

      {pagePath && <span aria-hidden className="my-1 h-px w-6 shrink-0 bg-border max-[899px]:hidden" />}
      <div ref={slotRef} className="contents" />

      <span aria-hidden className="min-h-2 flex-1 max-[899px]:hidden" />
      <ThemeButton />
      <AccountMenu />
    </nav>
  )
}

/* ---------- the floating title pill, top-left of <main> ---------- */

export function ContextPill({ pagePath, onOpenTree }: { pagePath: string; onOpenTree: () => void }) {
  const tree = useFilesStore((state) => state.tree)
  const pinnedPaths = usePinnedPagesStore((state) => state.pinnedPaths)
  const togglePin = usePinnedPagesStore((state) => state.togglePin)
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false))
  const pageCount = useMemo(() => flattenTree(tree).length, [tree])
  const crumbs = useMemo(() => breadcrumbsFromPath(pagePath).map((crumb) => ({ ...crumb, node: findTreeNode(tree, crumb.path) })), [pagePath, tree])
  useEffect(() => setOpen(false), [location.pathname])

  const publicDefaultPage = useRuntimeConfigStore((state) => state.config?.publicDefaultPage)
  const atlasTarget = atlasUrl(publicDefaultPage)
  const pill = 'flex h-9 max-w-[min(420px,calc(100vw-2rem))] items-center gap-2 rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3.5 text-sm backdrop-blur-md'

  if (isAtlasPath(location.pathname)) {
    return (
      <div className={`absolute left-4 top-3.5 z-20 ${pill}`}>
        <Network size={14} className="shrink-0 text-accent" />
        <span className="font-display font-bold text-text-heading">Atlas</span>
        <span className="font-mono text-xs tabular-nums text-text-muted">· {pageCount} pages</span>
      </div>
    )
  }
  if (!pagePath) return null

  const current = crumbs[crumbs.length - 1]
  const ancestors = crumbs.slice(0, -1)
  const isPinned = pinnedPaths.includes(pagePath)
  return (
    <div ref={ref} className="group/crumb absolute left-4 top-3.5 z-20 flex items-center gap-1.5">
      <button aria-expanded={open} className={`${pill} transition hover:border-accent`} onClick={() => setOpen((value) => !value)} type="button">
        <PageIcon icon={current?.node?.icon} fallback={current?.node?.type === 'board' ? 'board' : 'page'} className="shrink-0" />
        <span className="min-w-0 truncate font-display font-bold text-text-heading">{current?.node?.title ?? current?.label}</span>
        <ChevronDown size={14} className={`shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      <button
        aria-label={isPinned ? 'Unpin from quick access' : 'Pin to quick access'}
        aria-pressed={isPinned}
        className={`grid size-9 shrink-0 place-items-center rounded-full border-[1.5px] backdrop-blur-md transition ${
          isPinned
            ? 'border-cta-edge bg-accent-warm text-accent-foreground shadow-hard-sm'
            : 'border-chrome-edge bg-chrome text-text-muted opacity-0 hover:border-accent hover:text-accent focus-visible:opacity-100 group-hover/crumb:opacity-100 [@media(hover:none)]:opacity-100'
        }`}
        onClick={() => togglePin(pagePath)}
        title={isPinned ? 'Unpin from quick access' : 'Pin to quick access'}
        type="button"
      >
        <Pin size={14} className={isPinned ? 'fill-current' : ''} />
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-2 w-64 rounded-2xl border-[2.5px] border-edge bg-card p-1.5 shadow-hard-lg" role="dialog" aria-label="Location">
          <Link className="flex items-center gap-2 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-accent hover:bg-surface-hover" state={{ returnFromPath: pagePath }} to={atlasTarget}>
            <Network size={14} /> Atlas
          </Link>
          {ancestors.map((crumb, index) => (
            <Fragment key={crumb.path}>
              <Link className="flex min-w-0 items-center gap-2 rounded-xl py-1.5 pr-2.5 text-xs text-text hover:bg-surface-hover" style={{ paddingLeft: 10 + (index + 1) * 12 }} to={pageUrl(crumb.path)}>
                <PageIcon icon={crumb.node?.icon} fallback={crumb.node?.type === 'board' ? 'board' : 'page'} className="shrink-0" />
                <span className="truncate">{crumb.node?.title ?? crumb.label}</span>
              </Link>
            </Fragment>
          ))}
          <div className="my-1 border-t border-border" />
          <button className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs text-text-muted hover:bg-surface-hover hover:text-text" onClick={() => { setOpen(false); onOpenTree() }} type="button">
            <FolderTree size={14} /> Open pages tree
          </button>
        </div>
      )}
    </div>
  )
}
