import { ChevronRight, Maximize2, Minus, Pin, Plus } from 'lucide-react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { TaskInfo, TreeNode } from '../../lib/api'
import { breadcrumbsFromPath, countDescendants, findTreeNode, pageUrl } from '../../lib/paths'
import { usePinnedPagesStore } from '../../lib/store'
import { PageIcon } from '../ui/PageIcon'

/** Base node box (CSS px at scale 1). Big, bold brain-dump pills for instant zero-squint navigation. */
const NODE_W = 248
const NODE_H = 58
const HUB_SCALE = 1.24
const CHILD_SCALE = 1.0
const GAP = 34
const PAD = 72

/** Zoom bounds around the current level's fit scale. */
const K_MIN = 0.25
const K_MAX = 4.0

/**
 * Relative zoom thresholds (multiples of the current level's fitK):
 * - Zooming IN on a child branch dives straight into it (centering it & blooming its children).
 * - Zooming IN on a leaf/board or the centered hub opens its full Page / Board.
 * - Zooming OUT past DRILL_OUT pops smoothly back up to the parent constellation.
 */
const HINT_IN_RATIO = 1.16
const DRILL_IN_RATIO = 1.44
const HUB_OPEN_RATIO = 1.56
const HINT_OUT_RATIO = 0.86
const DRILL_OUT_RATIO = 0.68

/** Brief guard after diving/popping a level so one hard wheel flick steps cleanly one level at a time. */
const LEVEL_COOLDOWN_MS = 320

/** Camera damping time constant (ms): snappy yet silky. */
const TAU = 66

type ConstellationNode = {
  id: string
  title: string
  icon?: string
  kind: 'root' | 'branch' | 'board' | 'page'
  childCount: number
  directChildren: number
  scale: number
  angle: number
  x: number
  y: number
}

type View = { x: number; y: number; k: number }
type TransitionIntent =
  | { kind: 'dive'; fromX: number; fromY: number }
  | { kind: 'pop'; childId: string }
  | null

const diag = (scale: number) => Math.hypot(NODE_W, NODE_H) * scale
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

function parentPathOf(path: string) {
  const idx = path.lastIndexOf('/')
  return idx > 0 ? path.slice(0, idx) : ''
}

function ringRadius(angles: number[], w: number, h: number, gap: number, r0: number) {
  let r = r0
  for (let i = 0; i < angles.length; i++) {
    for (let j = i + 1; j < angles.length; j++) {
      const dc = Math.abs(Math.cos(angles[i]) - Math.cos(angles[j]))
      const ds = Math.abs(Math.sin(angles[i]) - Math.sin(angles[j]))
      r = Math.max(r, Math.min(dc > 1e-9 ? (w + gap) / dc : Infinity, ds > 1e-9 ? (h + gap) / ds : Infinity))
    }
  }
  return r
}

/**
 * Build a balanced 1-level radial constellation: the focused hub dead-center at (0, 0),
 * with all direct children evenly spaced around it so everything fits 100% in view with zero dragging.
 */
function layoutConstellation(children: TreeNode[], hub: { id: string; title: string; icon?: string }) {
  const count = children.length
  // Start angles aesthetically: 2 nodes sit left/right; 3+ start at top (-90 deg) and fan evenly 360 deg.
  const startAngle = count === 2 ? Math.PI : -Math.PI / 2
  const angles = children.map((_, index) => startAngle + (index * Math.PI * 2) / Math.max(count, 1))

  const r0 = diag(HUB_SCALE) / 2 + diag(CHILD_SCALE) / 2 + GAP
  const r = count > 0 ? ringRadius(angles, NODE_W * CHILD_SCALE, NODE_H * CHILD_SCALE, GAP, r0) : 0

  const nodes: ConstellationNode[] = [
    {
      id: hub.id,
      title: hub.title,
      icon: hub.icon,
      kind: 'root',
      childCount: children.reduce((sum, kid) => sum + 1 + countDescendants(kid), 0),
      directChildren: count,
      scale: HUB_SCALE,
      angle: 0,
      x: 0,
      y: 0,
    },
  ]

  children.forEach((child, index) => {
    const kids = child.children ?? []
    const angle = angles[index]
    nodes.push({
      id: child.path,
      title: child.title,
      icon: child.icon,
      kind: child.type === 'board' ? 'board' : kids.length > 0 ? 'branch' : 'page',
      childCount: countDescendants(child),
      directChildren: kids.length,
      scale: CHILD_SCALE,
      angle,
      x: r * Math.cos(angle),
      y: r * Math.sin(angle),
    })
  })

  const bounds = {
    minX: Math.min(...nodes.map((n) => n.x - (NODE_W * n.scale) / 2)),
    maxX: Math.max(...nodes.map((n) => n.x + (NODE_W * n.scale) / 2)),
    minY: Math.min(...nodes.map((n) => n.y - (NODE_H * n.scale) / 2)),
    maxY: Math.max(...nodes.map((n) => n.y + (NODE_H * n.scale) / 2)),
  }

  return { nodes, bounds, radius: r }
}

// High-contrast die-cut brain-dump node silhouettes (opaque fills so SVG edges never show through).
const kindBase: Record<ConstellationNode['kind'], string> = {
  root: 'border-[3px] bg-accent-warm text-accent-foreground font-display text-[21px] font-extrabold tracking-tight',
  branch: 'border-[2.5px] bg-card text-text-heading font-display text-[17px] font-bold tracking-tight',
  board: 'border-[2.5px] bg-note-sage text-text-heading font-display text-[16px] font-bold',
  page: 'border-2 bg-pane-next text-text-heading font-display text-[16px] font-semibold',
}

const kindIdleChrome: Record<ConstellationNode['kind'], string> = {
  root: 'border-hero-edge shadow-hard-lg',
  branch: 'border-hero-edge/85 shadow-hard',
  board: 'border-note-sage-edge shadow-hard-sm',
  page: 'border-edge shadow-hard-sm',
}

const kindShadow: Record<ConstellationNode['kind'], string> = {
  root: 'shadow-hard-lg',
  branch: 'shadow-hard',
  board: 'shadow-hard-sm',
  page: 'shadow-hard-sm',
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function MindMapView({
  tree,
  attention,
  focus,
  onFocus,
  returnFromPath,
  returnKey,
  onReturnHandled,
}: {
  tree: TreeNode[]
  attention: TaskInfo[]
  focus: string
  onFocus: (path: string) => void
  returnFromPath?: string
  returnKey?: string
  onReturnHandled?: () => void
}) {
  const navigate = useNavigate()
  const pinnedPaths = usePinnedPagesStore((state) => state.pinnedPaths)
  const togglePin = usePinnedPagesStore((state) => state.togglePin)
  const containerRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const childrenLayerRef = useRef<HTMLDivElement>(null)
  const zoomLabelRef = useRef<HTMLSpanElement>(null)
  const hudBarRef = useRef<HTMLDivElement>(null)
  const hudTitleRef = useRef<HTMLSpanElement>(null)
  const hudFillRef = useRef<HTMLDivElement>(null)

  const [hovered, setHovered] = useState('')
  const hoveredRef = useRef('')
  hoveredRef.current = hovered

  const drag = useRef<{ id: number; sx: number; sy: number; vx: number; vy: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const enteringRef = useRef(false)
  const transitionRef = useRef<TransitionIntent>(null)
  const levelLockUntilRef = useRef(0)

  const focusNode = focus ? findTreeNode(tree, focus) : undefined
  // If unfocused and the space has a single root container (e.g. Workspace), promote it straight to the hub.
  const implicitRoot = !focusNode && tree.length === 1 && (tree[0].children?.length ?? 0) > 0 ? tree[0] : undefined
  const hubNode = focusNode ?? implicitRoot
  const canPopUp = Boolean(focusNode)
  const parentTitle = useMemo(() => {
    if (!focusNode) return ''
    const parentPath = parentPathOf(focusNode.path)
    if (!parentPath) return 'Atlas'
    return findTreeNode(tree, parentPath)?.title ?? parentPath
  }, [focusNode, tree])

  const { nodes, bounds } = useMemo(
    () =>
      layoutConstellation(
        hubNode ? hubNode.children ?? [] : tree,
        hubNode ? { id: hubNode.path, title: hubNode.title, icon: hubNode.icon } : { id: '', title: 'Atlas' },
      ),
    [hubNode, tree],
  )

  // Camera state lives in refs so pan/zoom runs at 120fps with zero React re-renders.
  const cam = useRef<View>({ x: 0, y: 0, k: 1 })
  const target = useRef<View>({ x: 0, y: 0, k: 1 })
  const fitKRef = useRef(1)
  const raf = useRef(0)
  const size = useRef({ w: 0, h: 0, left: 0, top: 0 })
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const canPopUpRef = useRef(canPopUp)
  canPopUpRef.current = canPopUp
  const parentTitleRef = useRef(parentTitle)
  parentTitleRef.current = parentTitle
  const hubNodeRef = useRef(hubNode)
  hubNodeRef.current = hubNode
  const focusNodeRef = useRef(focusNode)
  focusNodeRef.current = focusNode

  const cursorRef = useRef<{ x: number; y: number } | null>(null)
  const wheelDirRef = useRef<'in' | 'out' | null>(null)
  const flyTargetRef = useRef<{ id: string; mode: 'open' | 'dive' } | null>(null)
  const userMoved = useRef(false)
  const consumedReturnRef = useRef<string | null>(null)

  const measure = useCallback(() => {
    const box = containerRef.current?.getBoundingClientRect()
    if (box) {
      size.current = { w: box.width, h: box.height, left: box.left, top: box.top }
    }
    return size.current
  }, [])

  const computeFit = useCallback(() => {
    const { w, h } = size.current.w ? size.current : measure()
    if (!w || !h) return { x: 0, y: 0, k: 1 }
    const spanW = bounds.maxX - bounds.minX + PAD * 2
    const spanH = bounds.maxY - bounds.minY + PAD * 2
    const k = Math.min(1.12, Math.max(K_MIN, Math.min(w / spanW, h / spanH)))
    const cx = (bounds.minX + bounds.maxX) / 2
    const cy = (bounds.minY + bounds.maxY) / 2
    fitKRef.current = k
    return { k, x: w / 2 - cx * k, y: h / 2 - cy * k }
  }, [bounds, measure])

  const openFullNode = useCallback(
    (nodeId: string) => {
      if (enteringRef.current || !nodeId) return
      enteringRef.current = true
      cancelAnimationFrame(raf.current)
      raf.current = 0
      const returnFocus = nodeId === focusNodeRef.current?.path ? nodeId : focus
      if (prefersReducedMotion()) {
        navigate(pageUrl(nodeId), { state: { fromMap: true, mapFocus: returnFocus } })
        return
      }
      if (containerRef.current) {
        containerRef.current.style.transition = 'opacity 160ms ease-out'
        containerRef.current.style.opacity = '0'
      }
      window.setTimeout(() => {
        navigate(pageUrl(nodeId), { state: { fromMap: true, mapFocus: returnFocus } })
      }, 150)
    },
    [focus, navigate],
  )

  const diveIntoBranch = useCallback(
    (node: ConstellationNode) => {
      const now = performance.now()
      if (now < levelLockUntilRef.current) return
      levelLockUntilRef.current = now + LEVEL_COOLDOWN_MS
      cancelAnimationFrame(raf.current)
      raf.current = 0
      flyTargetRef.current = null
      wheelDirRef.current = null
      const { x, y, k } = cam.current
      transitionRef.current = { kind: 'dive', fromX: x + node.x * k, fromY: y + node.y * k }
      onFocus(node.id)
    },
    [onFocus],
  )

  const popUpLevel = useCallback(() => {
    const current = focusNodeRef.current
    if (!current) return
    const now = performance.now()
    if (now < levelLockUntilRef.current) return
    levelLockUntilRef.current = now + LEVEL_COOLDOWN_MS
    cancelAnimationFrame(raf.current)
    raf.current = 0
    flyTargetRef.current = null
    wheelDirRef.current = null
    transitionRef.current = { kind: 'pop', childId: current.path }
    onFocus(parentPathOf(current.path))
  }, [onFocus])

  /**
   * Pick which node the user is zooming toward:
   * 1. Explicit fly target (from clicking a node).
   * 2. Directly hovered node (child OR center hub).
   * 3. Closest node to the cursor within a generous magnetic radius (so you don't have to pixel-hunt!).
   */
  const findZoomInTarget = useCallback((): ConstellationNode | null => {
    const list = nodesRef.current
    if (flyTargetRef.current) {
      return list.find((n) => n.id === flyTargetRef.current?.id) ?? null
    }
    if (wheelDirRef.current !== 'in') return null

    if (hoveredRef.current) {
      const hoveredNode = list.find((n) => n.id === hoveredRef.current)
      if (hoveredNode) return hoveredNode
    }

    const { x, y, k } = cam.current
    const { w, h } = size.current
    const ax = cursorRef.current?.x ?? w / 2
    const ay = cursorRef.current?.y ?? h / 2

    let best: ConstellationNode | null = null
    let bestDist = Infinity
    for (const node of list) {
      // Virtual "Atlas" hub has no id and cannot be opened.
      if (node.kind === 'root' && !node.id) continue
      const sx = x + node.x * k
      const sy = y + node.y * k
      const d = Math.hypot(sx - ax, sy - ay)
      const reach = (NODE_W * node.scale * k) / 2 + 120
      if (d <= reach && d < bestDist) {
        bestDist = d
        best = node
      }
    }
    return best
  }, [])

  const updateHudAndTriggers = useCallback(() => {
    const bar = hudBarRef.current
    const titleEl = hudTitleRef.current
    const fillEl = hudFillRef.current
    const hideBar = () => {
      if (!bar) return
      bar.style.opacity = '0'
      bar.style.transform = 'translate(-50%, 8px)'
    }

    if (enteringRef.current) return
    const now = performance.now()
    const inCooldown = now < levelLockUntilRef.current
    const k = cam.current.k
    const baseK = Math.max(K_MIN, fitKRef.current)
    const ratio = k / baseK

    // 1. Check ZOOM OUT -> pop smoothly back up to parent level!
    if (wheelDirRef.current === 'out' && canPopUpRef.current && !inCooldown) {
      if (ratio <= HINT_OUT_RATIO) {
        const progress = clamp01((HINT_OUT_RATIO - ratio) / (HINT_OUT_RATIO - DRILL_OUT_RATIO))
        if (bar && titleEl && fillEl) {
          bar.style.opacity = '1'
          bar.style.transform = 'translate(-50%, 0)'
          titleEl.textContent = progress >= 0.95 ? `Back to ${parentTitleRef.current}...` : `Keep zooming out to ${parentTitleRef.current}`
          fillEl.style.transform = `scaleX(${progress})`
        }
        if (ratio <= DRILL_OUT_RATIO) {
          hideBar()
          popUpLevel()
        }
        return
      }
      hideBar()
      return
    }

    // 2. Check ZOOM IN -> dive into branch OR open leaf/board/center hub!
    const targetNode = findZoomInTarget()
    if (!targetNode || inCooldown) {
      hideBar()
      return
    }

    const isCenterHub = targetNode.kind === 'root'
    const isBranch = targetNode.kind === 'branch' && targetNode.directChildren > 0
    const openThreshold = isCenterHub ? HUB_OPEN_RATIO : DRILL_IN_RATIO

    if (ratio < HINT_IN_RATIO) {
      hideBar()
      return
    }

    const progress = clamp01((ratio - HINT_IN_RATIO) / (openThreshold - HINT_IN_RATIO))
    if (bar && titleEl && fillEl) {
      bar.style.opacity = '1'
      bar.style.transform = 'translate(-50%, 0)'
      titleEl.textContent = isBranch
        ? progress >= 0.95
          ? `Centering ${targetNode.title}...`
          : `Zoom in to explore ${targetNode.title}`
        : progress >= 0.95
          ? `Opening ${targetNode.title}...`
          : `Keep zooming to open ${targetNode.title}`
      fillEl.style.transform = `scaleX(${progress})`
    }

    if (ratio >= openThreshold) {
      hideBar()
      if (isBranch) diveIntoBranch(targetNode)
      else if (targetNode.id) openFullNode(targetNode.id)
    }
  }, [diveIntoBranch, findZoomInTarget, openFullNode, popUpLevel])

  const syncDom = useCallback(() => {
    const { x, y, k } = cam.current
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`
    }
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round((k / Math.max(0.01, fitKRef.current)) * 100)}%`
    }
    updateHudAndTriggers()
  }, [updateHudAndTriggers])

  const tick = useCallback(
    (now: number, last: number) => {
      const c = cam.current
      const t = target.current
      const dt = Math.min(64, Math.max(1, now - last))
      const a = 1 - Math.exp(-dt / TAU)
      c.x += (t.x - c.x) * a
      c.y += (t.y - c.y) * a
      c.k += (t.k - c.k) * a
      const done = Math.abs(t.x - c.x) < 0.25 && Math.abs(t.y - c.y) < 0.25 && Math.abs(t.k - c.k) < t.k * 0.0008
      if (done) cam.current = { ...t }
      syncDom()
      if (enteringRef.current) return
      if (done) {
        if (flyTargetRef.current) {
          const { id, mode } = flyTargetRef.current
          flyTargetRef.current = null
          const node = nodesRef.current.find((n) => n.id === id)
          if (node) {
            if (mode === 'dive') diveIntoBranch(node)
            else openFullNode(node.id)
            return
          }
        }
        raf.current = 0
        return
      }
      raf.current = requestAnimationFrame((time) => tick(time, now))
    },
    [diveIntoBranch, openFullNode, syncDom],
  )

  const moveTo = useCallback(
    (next: View, snap = false) => {
      const minK = Math.min(K_MIN, fitKRef.current * 0.5)
      target.current = { ...next, k: Math.min(K_MAX, Math.max(minK, next.k)) }
      if (snap || prefersReducedMotion()) {
        cancelAnimationFrame(raf.current)
        raf.current = 0
        cam.current = { ...target.current }
        syncDom()
        if (flyTargetRef.current) {
          const { id, mode } = flyTargetRef.current
          flyTargetRef.current = null
          const node = nodesRef.current.find((n) => n.id === id)
          if (node) {
            if (mode === 'dive') diveIntoBranch(node)
            else openFullNode(node.id)
          }
        }
      } else if (!raf.current) {
        raf.current = requestAnimationFrame((time) => tick(time, time - 16))
      }
    },
    [diveIntoBranch, openFullNode, syncDom, tick],
  )
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  const fit = useCallback(
    (snap = false) => {
      flyTargetRef.current = null
      wheelDirRef.current = null
      moveTo(computeFit(), snap)
    },
    [computeFit, moveTo],
  )

  // Reset hover/flags on level change, then animate smoothly with crossfade + camera glide!
  useLayoutEffect(() => {
    const { w, h } = measure()
    if (!w || !h) return
    enteringRef.current = false
    setHovered('')
    hoveredRef.current = ''

    const reduced = prefersReducedMotion()
    const container = containerRef.current
    const childrenLayer = childrenLayerRef.current

    const fadeElementIn = (el: HTMLElement | null, durationMs: number, fromScale?: number) => {
      if (!el) return
      if (reduced) {
        el.style.transition = ''
        el.style.opacity = '1'
        if (fromScale !== undefined) el.style.transform = ''
        return
      }
      el.style.transition = 'none'
      el.style.opacity = '0'
      if (fromScale !== undefined) el.style.transform = `scale(${fromScale})`
      void el.offsetWidth
      el.style.transition =
        fromScale !== undefined
          ? `opacity ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1)`
          : `opacity ${durationMs}ms ease-out`
      el.style.opacity = '1'
      if (fromScale !== undefined) el.style.transform = 'scale(1)'
    }

    const resetElement = (el: HTMLElement | null) => {
      if (!el) return
      el.style.transition = ''
      el.style.opacity = '1'
      el.style.transform = ''
    }

    const fitView = computeFit()

    // 1. Returning from an open Page or Board -> smooth fade-in + zoom-out!
    const token = returnFromPath ? `${returnKey ?? ''}:${returnFromPath}` : null
    if (token && consumedReturnRef.current !== token) {
      const returning = nodes.find((item) => item.id === returnFromPath)
      if (returning) {
        consumedReturnRef.current = token
        userMoved.current = false
        wheelDirRef.current = null
        flyTargetRef.current = null
        levelLockUntilRef.current = performance.now() + LEVEL_COOLDOWN_MS
        const startK = Math.min(K_MAX, fitView.k * 1.85)
        cam.current = { k: startK, x: w / 2 - returning.x * startK, y: h / 2 - returning.y * startK }
        syncDom()
        resetElement(childrenLayer)
        fadeElementIn(container, 240)
        moveTo(fitView, false)
        window.setTimeout(() => onReturnHandled?.(), 0)
        return
      }
      if (nodes.length > 0) {
        consumedReturnRef.current = token
        window.setTimeout(() => onReturnHandled?.(), 0)
      }
    }

    // 2. Smooth level transition (dive IN or pop OUT)!
    const intent = transitionRef.current
    if (intent) {
      transitionRef.current = null
      userMoved.current = false
      if (intent.kind === 'dive') {
        // Hub glides smoothly from old pill position to center while children fade + bloom radially around it!
        const startK = fitView.k * 0.72
        cam.current = { k: startK, x: intent.fromX, y: intent.fromY }
        syncDom()
        resetElement(container)
        fadeElementIn(childrenLayer, 260, 0.9)
        moveTo(fitView, false)
        return
      }
      if (intent.kind === 'pop') {
        // Start zoomed in on the child we just backed out of, fading the parent constellation smoothly in!
        const child = nodes.find((item) => item.id === intent.childId)
        if (child) {
          const startK = Math.min(K_MAX, fitView.k * 1.65)
          cam.current = { k: startK, x: w / 2 - child.x * startK, y: h / 2 - child.y * startK }
          syncDom()
          resetElement(childrenLayer)
          fadeElementIn(container, 230)
          moveTo(fitView, false)
          return
        }
      }
    }

    // 3. Initial load or breadcrumb jump -> gentle fade-in centered.
    userMoved.current = false
    resetElement(childrenLayer)
    fadeElementIn(container, 180)
    moveTo(fitView, true)
  }, [computeFit, measure, moveTo, nodes, onReturnHandled, returnFromPath, returnKey, syncDom])

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      measure()
      if (!userMoved.current) fit(true)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [fit, measure])

  const zoomAt = useCallback(
    (factor: number, px?: number, py?: number) => {
      if (performance.now() < levelLockUntilRef.current) return
      const { w, h } = size.current
      if (!w || !h) return
      const cx = px ?? w / 2
      const cy = py ?? h / 2
      userMoved.current = true
      flyTargetRef.current = null
      wheelDirRef.current = factor > 1 ? 'in' : 'out'
      const t = target.current
      const minK = Math.min(K_MIN, fitKRef.current * 0.5)
      const k = Math.min(K_MAX, Math.max(minK, t.k * factor))
      const ratio = k / t.k
      moveTo({ k, x: cx - (cx - t.x) * ratio, y: cy - (cy - t.y) * ratio })
    },
    [moveTo],
  )

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const { left, top, h } = size.current
      const px = event.clientX - left
      const py = event.clientY - top
      cursorRef.current = { x: px, y: py }
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1)
      zoomAt(Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.002), px, py)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return
    flyTargetRef.current = null
    wheelDirRef.current = null
    cancelAnimationFrame(raf.current)
    raf.current = 0
    target.current = { ...cam.current }
    drag.current = { id: event.pointerId, sx: event.clientX, sy: event.clientY, vx: cam.current.x, vy: cam.current.y, moved: false }
  }

  const onPointerMove = (event: React.PointerEvent) => {
    const { left, top } = size.current
    cursorRef.current = { x: event.clientX - left, y: event.clientY - top }
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.sx
    const dy = event.clientY - state.sy
    if (!state.moved) {
      if (Math.hypot(dx, dy) < 4) return
      state.moved = true
      userMoved.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    cam.current.x = state.vx + dx
    cam.current.y = state.vy + dy
    target.current = { ...cam.current }
    syncDom()
  }

  const onPointerUp = (event: React.PointerEvent) => {
    if (drag.current?.moved) suppressClick.current = true
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const flyToNode = (node: ConstellationNode, mode: 'open' | 'dive') => {
    const { w, h } = size.current
    if (!w || !h) {
      if (mode === 'dive') diveIntoBranch(node)
      else openFullNode(node.id)
      return
    }
    userMoved.current = true
    wheelDirRef.current = 'in'
    flyTargetRef.current = { id: node.id, mode }
    const k = Math.min(K_MAX, fitKRef.current * (mode === 'dive' ? DRILL_IN_RATIO + 0.06 : HUB_OPEN_RATIO + 0.06))
    moveTo({ k, x: w / 2 - node.x * k, y: h / 2 - node.y * k })
  }

  const onNodeClick = (node: ConstellationNode) => {
    if (node.kind === 'root') {
      if (node.id) flyToNode(node, 'open')
      else fit()
      return
    }
    if (node.kind === 'branch' && node.directChildren > 0) {
      flyToNode(node, 'dive')
      return
    }
    flyToNode(node, 'open')
  }

  const waitingIn = (id: string, deep: boolean) =>
    attention.filter((task) => task.boardPath === id || (deep && task.boardPath.startsWith(`${id}/`))).length

  const hub = nodes[0]
  const hoveringHub = hovered !== '' && hovered === (hub?.id ?? '')
  const hoveringChild = hovered !== '' && !hoveringHub

  const renderNode = (node: ConstellationNode) => {
    const key = node.id || 'root'
    const isRoot = node.kind === 'root'
    const branchy = !isRoot && node.directChildren > 0
    // Never fade out children when hovering the centered hub; only softly dim non-hovered siblings.
    const isDim = hoveringChild && hovered !== node.id && !isRoot
    const needsYou = isRoot ? 0 : waitingIn(node.id, branchy)
    const isPinned = Boolean(node.id && pinnedPaths.includes(node.id))
    const isHovered = hovered === node.id && (!isRoot || Boolean(node.id))
    const tooltipText = isRoot
      ? node.id
        ? `Open ${node.title}`
        : 'Fit map'
      : branchy
        ? `Explore ${node.title} · ${node.childCount} inside`
        : `Open ${node.title}`
    return (
      <div
        key={`${hub?.id || 'atlas'}:${key}`}
        className={`group absolute flex items-center rounded-full transition-[background-color,border-color,box-shadow] duration-200 ${kindBase[node.kind]} ${
          isDim ? 'z-0 border-border shadow-none' : isHovered ? `z-20 border-accent ${kindShadow[node.kind]}` : `z-10 ${kindIdleChrome[node.kind]}`
        }`}
        data-depth={isRoot ? 0 : 1}
        data-mind-node={key}
        onDoubleClick={() => node.id && openFullNode(node.id)}
        onPointerEnter={() => setHovered(isRoot && !node.id ? '' : node.id)}
        onPointerLeave={() => setHovered((current) => (current === node.id ? '' : current))}
        style={{
          left: node.x - NODE_W / 2,
          top: node.y - NODE_H / 2,
          width: NODE_W,
          height: NODE_H,
          transform: `scale(${node.scale})`,
        }}
      >
        {needsYou > 0 && (
          <span
            className={`pointer-events-none absolute -inset-[5px] rounded-full border-[2.5px] border-accent transition-opacity duration-200 ${
              isDim ? 'opacity-35' : 'opacity-100'
            }`}
          />
        )}
        {needsYou > 0 && (
          <span
            aria-label={`${needsYou} waiting`}
            className={`pointer-events-none absolute -left-2 -top-2.5 grid h-6 min-w-6 place-items-center rounded-full border-2 border-hero-edge bg-accent-warm px-1.5 font-mono text-[11px] font-bold text-accent-foreground transition-opacity duration-200 ${
              isDim ? 'opacity-40' : 'opacity-100'
            }`}
          >
            {needsYou}
          </span>
        )}
        {node.id && (
          <button
            aria-label={isPinned ? `Unpin ${node.title}` : `Pin ${node.title} to quick access`}
            aria-pressed={isPinned}
            className={`absolute -right-2 -top-2.5 z-10 grid size-7 place-items-center rounded-full border-2 shadow-hard-sm transition ${
              isPinned
                ? `border-hero-edge bg-accent-warm text-accent-foreground hover:brightness-105 ${isDim ? 'opacity-40' : 'opacity-100'}`
                : 'border-edge bg-card text-text-heading opacity-0 hover:border-accent hover:text-accent focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
            }`}
            onClick={(event) => {
              event.stopPropagation()
              togglePin(node.id)
            }}
            onPointerDown={(event) => event.stopPropagation()}
            type="button"
          >
            <Pin size={13} className={isPinned ? 'fill-current' : ''} strokeWidth={2.5} />
          </button>
        )}
        <button
          aria-label={tooltipText}
          className={`flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-full text-left transition-opacity duration-200 ${
            isRoot ? 'justify-center px-5' : 'pl-4 pr-2.5'
          } ${isDim ? 'opacity-40' : 'opacity-100'}`}
          onClick={() => onNodeClick(node)}
          type="button"
        >
          {isRoot && !hubNode ? (
            <span className="text-[22px]" aria-hidden>
              🗺️
            </span>
          ) : (
            <PageIcon
              icon={node.icon}
              fallback={node.kind === 'board' ? 'board' : 'page'}
              className={`shrink-0 ${isRoot ? 'text-[23px]' : 'text-[20px]'}`}
            />
          )}
          <span className="truncate">{node.title}</span>
        </button>
        {node.kind === 'board' && (
          <span
            className={`mr-3 shrink-0 rounded-full border border-success/50 bg-card px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide text-success transition-opacity duration-200 ${
              isDim ? 'opacity-40' : 'opacity-100'
            }`}
          >
            Board
          </span>
        )}
        {branchy && (
          <span
            aria-label={`${node.childCount} pages inside`}
            className={`mr-3 flex h-7 shrink-0 items-center gap-0.5 rounded-full border-[1.5px] border-edge bg-surface px-2.5 font-mono text-[12px] font-bold tabular-nums text-text-heading transition-opacity duration-200 ${
              isDim ? 'opacity-40' : 'opacity-100'
            }`}
          >
            +{node.childCount}
          </span>
        )}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[calc(100%+10px)] z-40 max-w-[260px] -translate-x-1/2 translate-y-0.5 truncate rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3 py-1 font-sans text-[11px] font-semibold leading-none text-text-heading opacity-0 shadow-hard-sm backdrop-blur-md transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100"
        >
          {tooltipText}
        </span>
      </div>
    )
  }

  return (
    <div
      className="board-grid-bg relative min-h-0 flex-1 cursor-grab touch-none select-none overflow-clip active:cursor-grabbing"
      data-mind-map=""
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
      <div className="pointer-events-none absolute inset-0 overflow-clip">
        <div
          className="pointer-events-auto absolute left-0 top-0"
          ref={worldRef}
          style={{ transformOrigin: '0 0', willChange: 'transform' }}
        >
          <div ref={childrenLayerRef} style={{ transformOrigin: '0 0' }}>
            <svg className="absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
              {nodes.slice(1).map((node) => {
                const lit = hoveringHub || hovered === node.id
                const isDim = hoveringChild && hovered !== node.id
                // Gentle organic curve radiating straight from the centered hub to each orbiting child.
                const mx = node.x * 0.52
                const my = node.y * 0.52
                const perpX = -node.y * 0.08
                const perpY = node.x * 0.08
                return (
                  <path
                    key={`${hub?.id || 'atlas'}:${node.id}`}
                    d={`M 0 0 Q ${mx + perpX} ${my + perpY} ${node.x} ${node.y}`}
                    fill="none"
                    className="transition-[stroke,stroke-opacity] duration-200"
                    style={{ stroke: lit ? 'var(--color-accent)' : 'var(--color-edge)' }}
                    strokeLinecap="round"
                    strokeOpacity={isDim ? 0.2 : lit ? 0.95 : 0.72}
                    strokeWidth={lit ? 3.5 : 2.5}
                  />
                )
              })}
            </svg>

            {nodes.slice(1).map(renderNode)}
          </div>

          {hub && renderNode(hub)}
        </div>
      </div>

      {/* Lightweight DOM-driven zoom progress pill (0 React re-renders during zoom) */}
      <div
        ref={hudBarRef}
        className="pointer-events-none absolute bottom-16 left-1/2 z-30 w-72 overflow-hidden rounded-full border-2 border-accent bg-card px-4 py-2.5 text-center shadow-hard transition-[opacity,transform] duration-150"
        style={{ opacity: 0, transform: 'translate(-50%, 8px)' }}
      >
        <span ref={hudTitleRef} className="block truncate text-xs font-semibold text-text-heading" />
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface">
          <div
            ref={hudFillRef}
            className="h-full w-full origin-left rounded-full bg-accent"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </div>

      {focusNode && (
        <nav
          aria-label="Map path"
          className="absolute left-4 top-[60px] flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-0.5 rounded-full border-[1.5px] border-chrome-edge bg-chrome px-2 py-1 text-xs backdrop-blur-md"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            className="rounded-full px-2 py-0.5 font-semibold text-accent hover:bg-accent/10"
            onClick={() => {
              transitionRef.current = { kind: 'pop', childId: focusNode.path.split('/')[0] ?? focusNode.path }
              onFocus('')
            }}
            type="button"
          >
            🗺️ Atlas
          </button>
          {breadcrumbsFromPath(focusNode.path).map((crumb) => (
            <Fragment key={crumb.path}>
              <ChevronRight size={12} className="text-text-muted" />
              <button
                className={`max-w-[150px] truncate rounded-full px-2 py-0.5 hover:bg-accent/10 ${crumb.path === focusNode.path ? 'font-bold text-text-heading' : 'text-text-muted'}`}
                onClick={() => onFocus(crumb.path)}
                type="button"
              >
                {findTreeNode(tree, crumb.path)?.title ?? crumb.label}
              </button>
            </Fragment>
          ))}
        </nav>
      )}

      <div
        className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-full border-[1.5px] border-chrome-edge bg-chrome p-1 backdrop-blur-md max-[899px]:bottom-20"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="hidden px-2.5 text-[11px] text-text-muted md:inline">
          {canPopUp ? `Point & zoom in to dive · Zoom out to ${parentTitle}` : 'Point & zoom in to dive into any branch or page'}
        </span>
        <button className="grid size-8 place-items-center rounded-full text-text-muted hover:bg-accent/10 hover:text-text" onClick={() => zoomAt(1 / 1.3)} title="Zoom out" aria-label="Zoom out" type="button">
          <Minus size={15} />
        </button>
        <span className="w-11 text-center font-mono text-[11px] tabular-nums text-text-muted" ref={zoomLabelRef} />
        <button className="grid size-8 place-items-center rounded-full text-text-muted hover:bg-accent/10 hover:text-text" onClick={() => zoomAt(1.3)} title="Zoom in" aria-label="Zoom in" type="button">
          <Plus size={15} />
        </button>
        <button className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-text hover:bg-accent/10" onClick={() => fit()} title="Fit map" type="button">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
    </div>
  )
}
