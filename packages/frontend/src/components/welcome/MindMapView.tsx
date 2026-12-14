import { ChevronRight, LocateFixed, Maximize2, Minus, Plus } from 'lucide-react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { TaskInfo, TreeNode } from '../../lib/api'
import { breadcrumbsFromPath, countDescendants, findTreeNode, pageUrl } from '../../lib/paths'
import { PageIcon } from '../ui/PageIcon'

const NODE_W = 184
const NODE_H = 40
const ROOT_W = 208
const ROOT_H = 52
/** Minimum clear space between two node boxes. */
const GAP = 18
const NODE_DIAG = Math.hypot(NODE_W, NODE_H)
/** Ring spacing: node bounding circles on different rings can never touch. */
const RING = NODE_DIAG + GAP
/** Empty leaf slots between top-level branches, so groups read apart. */
const CLUSTER_GAP = 0.6
const PAD = 48
const HALO_COLORS = ['var(--color-accent)', 'var(--color-info)', 'var(--color-success)', 'var(--color-danger)']

type MapNode = {
  id: string
  parent?: string
  title: string
  icon?: string
  kind: 'root' | 'branch' | 'board' | 'page'
  childCount: number
  collapsed: boolean
  depth: number
  angle: number
  x: number
  y: number
}

type Halo = { id: string; a0: number; a1: number; r0: number; r1: number; color: string }

const polar = (r: number, a: number) => `${r * Math.cos(a)} ${r * Math.sin(a)}`

/**
 * Radial tree. The hub sits at (0, 0); each subtree owns an angular wedge
 * sized by its visible leaf count, and each depth is a ring. Ring radii grow
 * until every pair of boxes on a ring clears by GAP, and rings sit RING apart,
 * so nodes never overlap.
 */
export function layoutMindMap(roots: TreeNode[], hub: { id: string; title: string; icon?: string }, collapsed: Set<string>) {
  const kidsOf = (node: TreeNode) => (collapsed.has(node.path) ? [] : node.children ?? [])
  const weights = new Map<string, number>()
  const weight = (node: TreeNode): number => {
    const kids = kidsOf(node)
    const value = kids.length ? kids.reduce((sum, kid) => sum + weight(kid), 0) : 1
    weights.set(node.path, value)
    return value
  }
  const gapOf = (node: TreeNode) => (roots.length > 1 && kidsOf(node).length ? CLUSTER_GAP : 0)
  const total = roots.reduce((sum, node) => sum + weight(node) + gapOf(node), 0)
  const unit = (Math.PI * 2) / Math.max(total, 1)

  const nodes: MapNode[] = [{ id: hub.id, title: hub.title, icon: hub.icon, kind: 'root', childCount: 0, collapsed: false, depth: 0, angle: 0, x: 0, y: 0 }]
  const wedges: { id: string; a0: number; a1: number; depth: number }[] = []
  const place = (node: TreeNode, depth: number, parent: string, a0: number, a1: number) => {
    const kids = node.children ?? []
    nodes.push({
      id: node.path,
      parent,
      title: node.title,
      icon: node.icon,
      kind: node.type === 'board' ? 'board' : kids.length ? 'branch' : 'page',
      childCount: countDescendants(node),
      collapsed: collapsed.has(node.path) && kids.length > 0,
      depth,
      angle: (a0 + a1) / 2,
      x: 0,
      y: 0,
    })
    const visible = kidsOf(node)
    // A cluster is a branch whose open children are all leaves: it gets a halo.
    if (visible.length && visible.every((kid) => !kidsOf(kid).length)) wedges.push({ id: node.path, a0, a1, depth })
    let cursor = a0
    for (const kid of visible) {
      const span = (weights.get(kid.path) ?? 1) * unit
      place(kid, depth + 1, node.path, cursor, cursor + span)
      cursor += span
    }
  }
  // Start so the first cluster is centered at 12 o'clock.
  let cursor = -Math.PI / 2 - (roots[0] ? ((weights.get(roots[0].path) ?? 1) + gapOf(roots[0])) * unit : 0) / 2
  for (const node of roots) {
    const pad = (gapOf(node) * unit) / 2
    const span = (weights.get(node.path) ?? 1) * unit
    place(node, 1, hub.id, cursor + pad, cursor + pad + span)
    cursor += span + pad * 2
  }

  const maxDepth = Math.max(0, ...nodes.map((node) => node.depth))
  const radius = [0]
  for (let depth = 1; depth <= maxDepth; depth++) {
    const ring = nodes.filter((node) => node.depth === depth)
    let r = depth === 1 ? Math.hypot(ROOT_W, ROOT_H) / 2 + NODE_DIAG / 2 + GAP : radius[depth - 1] + RING
    // ponytail: O(n²) per ring, fine for a few hundred pages.
    for (let i = 0; i < ring.length; i++) {
      for (let j = i + 1; j < ring.length; j++) {
        const dc = Math.abs(Math.cos(ring[i].angle) - Math.cos(ring[j].angle))
        const ds = Math.abs(Math.sin(ring[i].angle) - Math.sin(ring[j].angle))
        // Boxes clear when |dx| >= W + GAP or |dy| >= H + GAP; dx and dy scale with r.
        r = Math.max(r, Math.min(dc > 1e-9 ? (NODE_W + GAP) / dc : Infinity, ds > 1e-9 ? (NODE_H + GAP) / ds : Infinity))
      }
    }
    radius[depth] = r
  }
  for (const node of nodes) {
    node.x = radius[node.depth] * Math.cos(node.angle)
    node.y = radius[node.depth] * Math.sin(node.angle)
  }

  const halos: Halo[] = wedges.map((wedge, index) => {
    const r0 = radius[wedge.depth] - NODE_H * 0.75
    // Inset the sides so neighbor halos keep a clear gap, even at the inner edge.
    const inset = Math.min(16 / r0, (wedge.a1 - wedge.a0) * 0.15)
    return {
      id: wedge.id,
      a0: wedge.a0 + inset,
      a1: Math.min(wedge.a1 - inset, wedge.a0 + Math.PI * 2 - 0.02),
      r0,
      r1: radius[wedge.depth + 1] + NODE_H * 0.75,
      color: HALO_COLORS[index % HALO_COLORS.length],
    }
  })

  const half = (node: MapNode) => (node.kind === 'root' ? [ROOT_W / 2, ROOT_H / 2] : [NODE_W / 2, NODE_H / 2])
  const bounds = {
    minX: Math.min(...nodes.map((node) => node.x - half(node)[0])),
    maxX: Math.max(...nodes.map((node) => node.x + half(node)[0])),
    minY: Math.min(...nodes.map((node) => node.y - half(node)[1])),
    maxY: Math.max(...nodes.map((node) => node.y + half(node)[1])),
  }
  return { nodes, halos, bounds }
}

function haloPath({ a0, a1, r0, r1 }: Halo) {
  const large = a1 - a0 > Math.PI ? 1 : 0
  return `M ${polar(r0, a0)} L ${polar(r1, a0)} A ${r1} ${r1} 0 ${large} 1 ${polar(r1, a1)} L ${polar(r0, a1)} A ${r0} ${r0} 0 ${large} 0 ${polar(r0, a0)} Z`
}

function related(hovered: string, id: string, hubId: string) {
  if (!hovered || id === hovered || id === hubId) return true
  return hovered.startsWith(`${id}/`) || id.startsWith(`${hovered}/`)
}

const kindClass: Record<MapNode['kind'], string> = {
  root: 'border-2 border-accent bg-text text-content font-display text-[15px] font-bold shadow-hard ring-4 ring-accent/35',
  branch: 'border-2 border-text-muted bg-note-cream text-text-heading font-display font-bold shadow-hard-sm',
  board: 'border-2 border-success/80 bg-note-sage text-text-heading font-semibold shadow-hard-sm',
  page: 'border-2 border-text-muted/45 bg-card text-text-heading font-medium shadow-hard-sm',
}

export function MindMapView({ tree, attention, focus, onFocus }: { tree: TreeNode[]; attention: TaskInfo[]; focus: string; onFocus: (path: string) => void }) {
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [hovered, setHovered] = useState('')
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const viewRef = useRef(view)
  viewRef.current = view
  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)

  const focusNode = focus ? findTreeNode(tree, focus) : undefined
  const hubId = focusNode?.path ?? ''
  const { nodes, halos, bounds } = useMemo(
    () => layoutMindMap(focusNode ? focusNode.children ?? [] : tree, focusNode ? { id: focusNode.path, title: focusNode.title, icon: focusNode.icon } : { id: '', title: 'Atlas' }, collapsed),
    [collapsed, focusNode, tree],
  )
  const byId = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])

  const fit = useCallback(() => {
    const box = containerRef.current?.getBoundingClientRect()
    if (!box) return
    const width = bounds.maxX - bounds.minX
    const height = bounds.maxY - bounds.minY
    const k = Math.min(1.1, Math.max(0.1, Math.min(box.width / (width + PAD * 2), box.height / (height + PAD * 2))))
    setView({ k, x: box.width / 2 - ((bounds.minX + bounds.maxX) / 2) * k, y: box.height / 2 - ((bounds.minY + bounds.maxY) / 2) * k })
  }, [bounds])

  // Keep the map fitted (tree loads async, layout changes, the header can resize us) until the user pans or zooms.
  const userMoved = useRef(false)
  const fitRef = useRef(fit)
  fitRef.current = fit
  useLayoutEffect(() => {
    userMoved.current = false
    setHovered('')
  }, [hubId])
  useLayoutEffect(() => {
    if (!userMoved.current) fit()
  }, [fit])
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (!userMoved.current) fitRef.current()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const zoomAt = useCallback((factor: number, px?: number, py?: number) => {
    const box = containerRef.current?.getBoundingClientRect()
    if (!box) return
    const cx = px ?? box.width / 2
    const cy = py ?? box.height / 2
    userMoved.current = true
    setView((current) => {
      const k = Math.min(2.5, Math.max(0.1, current.k * factor))
      const ratio = k / current.k
      return { k, x: cx - (cx - current.x) * ratio, y: cy - (cy - current.y) * ratio }
    })
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const box = el.getBoundingClientRect()
      zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - box.left, event.clientY - box.top)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return
    drag.current = { id: event.pointerId, sx: event.clientX, sy: event.clientY, vx: viewRef.current.x, vy: viewRef.current.y, moved: false }
  }
  const onPointerMove = (event: React.PointerEvent) => {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.sx
    const dy = event.clientY - state.sy
    if (!state.moved) {
      if (Math.hypot(dx, dy) < 5) return
      state.moved = true
      userMoved.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    setView((current) => ({ ...current, x: state.vx + dx, y: state.vy + dy }))
  }
  const onPointerUp = (event: React.PointerEvent) => {
    if (drag.current?.moved) suppressClick.current = true
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const waitingIn = (id: string, deep: boolean) => attention.filter((task) => task.boardPath === id || (deep && task.boardPath.startsWith(`${id}/`))).length

  return (
    <div
      className="board-grid-bg relative min-h-0 flex-1 cursor-grab touch-none select-none overflow-hidden active:cursor-grabbing"
      onClickCapture={(event) => {
        if (!suppressClick.current) return
        suppressClick.current = false
        event.stopPropagation()
        event.preventDefault()
      }}
      onPointerCancel={onPointerUp}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      ref={containerRef}
    >
      <div className="absolute left-0 top-0" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: '0 0' }}>
        <svg className="absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
          {halos.map((halo) => (
            <g key={halo.id} className={`transition-opacity ${related(hovered, halo.id, hubId) ? 'opacity-100' : 'opacity-40'}`}>
              <path d={haloPath(halo)} fill={halo.color} stroke={halo.color} strokeLinejoin="round" strokeWidth={12} opacity={0.1} />
              <path d={haloPath(halo)} fill="none" stroke={halo.color} strokeDasharray="2 7" strokeLinecap="round" strokeWidth={1.5} opacity={0.45} />
            </g>
          ))}
          {nodes.map((node) => {
            const parent = node.parent === undefined ? undefined : byId.get(node.parent)
            if (!parent) return null
            const r0 = Math.hypot(parent.x, parent.y)
            const r1 = Math.hypot(node.x, node.y)
            const mid = (r0 + r1) / 2
            // From the hub, go straight out; else bend along the parent's spoke, then the child's.
            const a0 = parent.kind === 'root' ? node.angle : parent.angle
            const lit = hovered !== '' && related(hovered, node.id, hubId) && related(hovered, parent.id, hubId)
            return (
              <path
                key={node.id}
                d={`M ${parent.x} ${parent.y} C ${polar(mid, a0)}, ${polar(mid, node.angle)}, ${node.x} ${node.y}`}
                fill="none"
                className={`transition-opacity ${related(hovered, node.id, hubId) ? 'opacity-100' : 'opacity-20'}`}
                style={{ stroke: lit ? 'var(--color-accent)' : 'var(--color-text-muted)' }}
                strokeLinecap="round"
                strokeOpacity={lit ? 1 : 0.7}
                strokeWidth={lit ? 3.5 : 2}
              />
            )
          })}
        </svg>

        {nodes.map((node) => {
          const isRoot = node.kind === 'root'
          const branchy = !isRoot && node.childCount > 0
          const needsYou = node.kind === 'board' ? waitingIn(node.id, false) : 0
          const hiddenNeedsYou = node.collapsed ? waitingIn(node.id, true) - needsYou : 0
          const [w, h] = isRoot ? [ROOT_W, ROOT_H] : [NODE_W, NODE_H]
          return (
            <div
              key={node.id || 'root'}
              className={`group absolute flex items-center rounded-full transition-opacity ${kindClass[node.kind]} ${related(hovered, node.id, hubId) ? 'opacity-100' : 'opacity-30'} ${hovered && hovered === node.id ? 'ring-[3px] ring-accent' : ''}`}
              data-mind-node={node.id || 'root'}
              onPointerEnter={() => setHovered(isRoot ? '' : node.id)}
              onPointerLeave={() => setHovered((current) => (current === node.id ? '' : current))}
              style={{ left: node.x - w / 2, top: node.y - h / 2, width: w, height: h }}
            >
              {needsYou > 0 && <span className="pointer-events-none absolute -inset-[5px] animate-pulse rounded-full border-[2.5px] border-accent" />}
              {(needsYou > 0 || hiddenNeedsYou > 0) && (
                <span
                  className="pointer-events-none absolute -left-2 -top-2.5 grid h-5 min-w-5 place-items-center rounded-full border-2 border-content bg-accent px-1 font-mono text-[10px] font-bold text-accent-foreground"
                  title="Needs you"
                >
                  {needsYou || hiddenNeedsYou}
                </span>
              )}
              <button
                className={`flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-full text-left ${isRoot ? 'justify-center px-4' : 'pl-3 pr-1 text-[13.5px]'}`}
                onClick={() => (isRoot && !focusNode ? fit() : navigate(pageUrl(node.id)))}
                title={isRoot && !focusNode ? 'Fit map' : `Open ${node.title}`}
                type="button"
              >
                {isRoot && !focusNode ? <span aria-hidden>🗺️</span> : <PageIcon icon={node.icon} fallback={node.kind === 'board' ? 'board' : 'page'} className="shrink-0" />}
                <span className="truncate">{node.title}</span>
              </button>
              {branchy && (
                <>
                  <button
                    aria-label={node.collapsed ? `Expand ${node.title}` : `Collapse ${node.title}`}
                    className={`mr-1.5 flex h-6 shrink-0 items-center gap-0.5 rounded-full border-[1.5px] px-1.5 font-mono text-[11px] font-bold tabular-nums transition ${node.collapsed ? 'border-accent bg-accent text-accent-foreground' : 'border-text-muted/50 bg-card text-text-heading hover:border-accent hover:text-accent'}`}
                    onClick={() => toggle(node.id)}
                    title={node.collapsed ? 'Expand' : 'Collapse'}
                    type="button"
                  >
                    {node.collapsed ? <Plus size={10} strokeWidth={3} /> : <Minus size={10} strokeWidth={3} />}
                    {node.childCount}
                  </button>
                  <button
                    aria-label={`Center ${node.title}`}
                    className="absolute -right-2 -top-2.5 grid size-6 place-items-center rounded-full border-2 border-text-muted bg-card text-text-heading opacity-0 shadow-hard-sm transition hover:border-accent hover:text-accent focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                    onClick={() => onFocus(node.id)}
                    title="Center here"
                    type="button"
                  >
                    <LocateFixed size={12} strokeWidth={2.5} />
                  </button>
                </>
              )}
            </div>
          )
        })}
      </div>

      {focusNode && (
        <nav
          aria-label="Map path"
          className="absolute left-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-0.5 rounded-full border-2 border-text-muted/60 bg-card/95 px-1.5 py-1 text-xs shadow-hard backdrop-blur-md"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button className="rounded-full px-2 py-0.5 font-semibold text-accent hover:bg-accent/10" onClick={() => onFocus('')} type="button">
            🗺️ Atlas
          </button>
          {breadcrumbsFromPath(focusNode.path).map((crumb) => (
            <Fragment key={crumb.path}>
              <ChevronRight size={12} className="text-text-muted" />
              <button
                className={`max-w-[140px] truncate rounded-full px-2 py-0.5 hover:bg-accent/10 ${crumb.path === focusNode.path ? 'font-bold text-text-heading' : 'text-text-muted'}`}
                onClick={() => onFocus(crumb.path)}
                type="button"
              >
                {findTreeNode(tree, crumb.path)?.title ?? crumb.label}
              </button>
            </Fragment>
          ))}
        </nav>
      )}

      <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-full border-2 border-text-muted/50 bg-card/95 p-1 shadow-hard backdrop-blur-md" onPointerDown={(event) => event.stopPropagation()}>
        <span className="hidden px-2 text-[11px] text-text-muted md:inline">Drag to move. Scroll to zoom.</span>
        <button className="grid size-8 place-items-center rounded-full text-text-muted hover:bg-accent/10 hover:text-text" onClick={() => zoomAt(1 / 1.2)} title="Zoom out" aria-label="Zoom out" type="button">
          <Minus size={15} />
        </button>
        <span className="w-10 text-center font-mono text-[11px] tabular-nums text-text-muted">{Math.round(view.k * 100)}%</span>
        <button className="grid size-8 place-items-center rounded-full text-text-muted hover:bg-accent/10 hover:text-text" onClick={() => zoomAt(1.2)} title="Zoom in" aria-label="Zoom in" type="button">
          <Plus size={15} />
        </button>
        <button className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-text hover:bg-accent/10" onClick={fit} title="Fit map" type="button">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
    </div>
  )
}
