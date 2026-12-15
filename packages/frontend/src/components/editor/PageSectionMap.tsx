import { Pencil } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { previewMarkdown, type PageSectionItem } from '../../lib/pageSections'
import { atlasUrl } from '../../lib/paths'
import { useRuntimeConfigStore } from '../../lib/store'
import { PageIcon } from '../ui/PageIcon'
import { ZoneHeader } from '../ui/ZoneHeader'
import { MarkdownPreview } from './MarkdownPreview'

const PILL_W = 240
const PILL_H = 56
const HUB_PILL_W = 256
const HUB_PILL_H = 60
const HUB_CARD_W = 420
const HUB_CARD_H = 228
const GAP = 34
const PAD = 68

type OrbitSection = {
  section: PageSectionItem
  angle: number
  x: number
  y: number
}

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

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

function layoutSections(sections: PageSectionItem[], hubW: number, hubH: number) {
  const count = sections.length
  const startAngle = count === 2 ? Math.PI : -Math.PI / 2
  const angles = sections.map((_, index) => startAngle + (index * Math.PI * 2) / Math.max(count, 1))
  const hubDiag = Math.hypot(hubW, hubH) / 2
  const pillDiag = Math.hypot(PILL_W, PILL_H) / 2
  const r0 = hubDiag + pillDiag + GAP
  const r = count > 0 ? ringRadius(angles, PILL_W, PILL_H, GAP, r0) : 0

  const orbit: OrbitSection[] = sections.map((section, index) => ({
    section,
    angle: angles[index],
    x: r * Math.cos(angles[index]),
    y: r * Math.sin(angles[index]),
  }))

  const xs = [-hubW / 2, hubW / 2, ...orbit.flatMap((o) => [o.x - PILL_W / 2, o.x + PILL_W / 2])]
  const ys = [-hubH / 2, hubH / 2, ...orbit.flatMap((o) => [o.y - PILL_H / 2, o.y + PILL_H / 2])]

  return {
    orbit,
    bounds: {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    },
  }
}

export function PageSectionMap({
  pagePath,
  title,
  icon,
  sections,
  mayWrite,
  sheetOpen,
  onOpenSection,
}: {
  pagePath: string
  title: string
  icon?: string
  sections: PageSectionItem[]
  mayWrite: boolean
  sheetOpen: boolean
  onOpenSection: (section: PageSectionItem, startEditing?: boolean) => void
}) {
  const navigate = useNavigate()
  const containerRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)

  const [hoveredKey, setHoveredKey] = useState('')
  const [exitProgress, setExitProgress] = useState(0)
  const [openCue, setOpenCue] = useState<{ label: string; progress: number } | null>(null)

  const hoveredKeyRef = useRef('')
  hoveredKeyRef.current = hoveredKey
  const exitingRef = useRef(false)
  const sheetOpenRef = useRef(sheetOpen)
  sheetOpenRef.current = sheetOpen
  const wheelAccumRef = useRef(0)
  const wheelInAccumRef = useRef(0)
  const wheelDecayRef = useRef<number | null>(null)
  const onOpenSectionRef = useRef(onOpenSection)
  onOpenSectionRef.current = onOpenSection

  const mainSection = useMemo(
    () => sections.find((item) => item.kind === 'intro' || item.kind === 'body') ?? null,
    [sections],
  )
  const orbitSections = useMemo(
    () => sections.filter((item) => item.kind === 'heading' || item.kind === 'file'),
    [sections],
  )
  const orbitSectionsRef = useRef(orbitSections)
  orbitSectionsRef.current = orbitSections
  const mainSectionRef = useRef(mainSection)
  mainSectionRef.current = mainSection
  const hasMainDump = Boolean(mainSection?.content.trim())
  const hubW = hasMainDump ? HUB_CARD_W : HUB_PILL_W
  const hubH = hasMainDump ? HUB_CARD_H : HUB_PILL_H

  const { orbit, bounds } = useMemo(
    () => layoutSections(orbitSections, hubW, hubH),
    [hubH, hubW, orbitSections],
  )

  // Static viewport-fitted centering (no pan/zoom-in wobble within a page).
  useLayoutEffect(() => {
    const el = containerRef.current
    const world = worldRef.current
    if (!el || !world) return
    const fitStatic = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      const spanW = bounds.maxX - bounds.minX + PAD * 2
      const spanH = bounds.maxY - bounds.minY + PAD * 2
      const k = Math.min(1.06, Math.max(0.35, Math.min(w / spanW, h / spanH)))
      const cx = (bounds.minX + bounds.maxX) / 2
      const cy = (bounds.minY + bounds.maxY) / 2
      world.style.transform = `translate3d(${w / 2 - cx * k}px, ${h / 2 - cy * k}px, 0) scale(${k})`
    }
    fitStatic()
    const observer = new ResizeObserver(fitStatic)
    observer.observe(el)
    return () => observer.disconnect()
  }, [bounds])

  useEffect(() => {
    exitingRef.current = false
    wheelAccumRef.current = 0
    wheelInAccumRef.current = 0
    setExitProgress(0)
    setOpenCue(null)
    setHoveredKey('')
    if (containerRef.current) {
      containerRef.current.style.transition = ''
      containerRef.current.style.opacity = '1'
    }
  }, [pagePath])

  // Clear open cue when sheet opens or closes.
  useEffect(() => {
    if (sheetOpen) {
      wheelInAccumRef.current = 0
      setOpenCue(null)
    }
  }, [sheetOpen])

  // Static page constellation:
  // - Wheel UP over a section pill (or main hub) opens it directly without zooming the canvas!
  // - Wheel DOWN anywhere smoothly zooms out back to Atlas!
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const outThreshold = 180
    const inThreshold = 130

    const scheduleReset = () => {
      if (wheelDecayRef.current !== null) window.clearTimeout(wheelDecayRef.current)
      wheelDecayRef.current = window.setTimeout(() => {
        wheelAccumRef.current = 0
        wheelInAccumRef.current = 0
        setExitProgress(0)
        setOpenCue(null)
      }, 320)
    }

    const onWheel = (event: WheelEvent) => {
      if (sheetOpenRef.current || exitingRef.current) return
      if (event.target instanceof HTMLElement && event.target.closest('[role="dialog"], [role="listbox"]')) return
      const deltaY = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1)
      if (deltaY === 0) return

      // Wheel UP: open hovered section (or center hub) without scaling the page canvas.
      if (deltaY < 0) {
        wheelAccumRef.current = 0
        setExitProgress(0)
        const key = hoveredKeyRef.current
        if (!key) {
          wheelInAccumRef.current = 0
          setOpenCue(null)
          return
        }
        const target =
          key === '__hub__'
            ? mainSectionRef.current
              ? { section: mainSectionRef.current, label: title, startEditing: !mainSectionRef.current.content.trim() && mayWrite }
              : null
            : (() => {
                const found = orbitSectionsRef.current.find((item) => item.key === key)
                return found ? { section: found, label: found.title, startEditing: false } : null
              })()
        if (!target) return

        event.preventDefault()
        wheelInAccumRef.current = Math.min(inThreshold, wheelInAccumRef.current + Math.min(90, -deltaY))
        const progress = wheelInAccumRef.current / inThreshold
        setOpenCue({ label: target.label, progress })

        if (wheelInAccumRef.current >= inThreshold) {
          wheelInAccumRef.current = 0
          setOpenCue(null)
          if (wheelDecayRef.current !== null) window.clearTimeout(wheelDecayRef.current)
          onOpenSectionRef.current(target.section, target.startEditing)
          return
        }
        scheduleReset()
        return
      }

      // Wheel DOWN: zoom out to Atlas!
      wheelInAccumRef.current = 0
      setOpenCue(null)
      event.preventDefault()
      wheelAccumRef.current = Math.min(outThreshold, wheelAccumRef.current + Math.min(120, deltaY))
      const progress = wheelAccumRef.current / outThreshold
      setExitProgress(progress)

      if (wheelAccumRef.current >= outThreshold) {
        exitingRef.current = true
        if (wheelDecayRef.current !== null) window.clearTimeout(wheelDecayRef.current)
        const target = atlasUrl(useRuntimeConfigStore.getState().config?.publicDefaultPage)
        if (prefersReducedMotion()) {
          navigate(target, { state: { returnFromPath: pagePath } })
        } else {
          el.style.transition = 'opacity 140ms ease-out'
          el.style.opacity = '0'
          window.setTimeout(() => {
            navigate(target, { state: { returnFromPath: pagePath } })
          }, 130)
        }
        return
      }
      scheduleReset()
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (wheelDecayRef.current !== null) window.clearTimeout(wheelDecayRef.current)
    }
  }, [mayWrite, navigate, pagePath, title])

  const hoveringHub = hoveredKey === '__hub__'
  const hoveringChild = hoveredKey !== '' && !hoveringHub

  // Plain note with zero named sections: render one centered Main Dump sheet on the dot canvas.
  if (orbitSections.length === 0) {
    const only = mainSection ?? sections[0]
    const preview = only ? (only.kind === 'file' ? previewMarkdown(only.content) : only.content) : ''
    return (
      <div
        className="board-grid-bg relative flex h-full min-h-0 flex-1 items-center justify-center overflow-hidden p-4 pt-16 max-[899px]:items-start max-[899px]:overflow-y-auto max-[899px]:pb-24"
      >
        <article
          aria-label={`Open ${title}`}
          className="group flex max-h-[min(74dvh,640px)] w-full max-w-2xl cursor-pointer flex-col overflow-hidden rounded-3xl border-[3px] border-hero-edge bg-card shadow-hard-lg transition hover:border-accent"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('a') || !only) return
            onOpenSection(only, !preview.trim() && mayWrite)
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if ((event.key === 'Enter' || event.key === ' ') && only) {
              event.preventDefault()
              onOpenSection(only, !preview.trim() && mayWrite)
            }
          }}
        >
          <ZoneHeader className="px-5 py-3" dot="bg-accent" title={title}>
            {mayWrite && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-text-muted transition group-hover:text-accent">
                <Pencil size={12} /> Edit
              </span>
            )}
          </ZoneHeader>
          <div className="workspace-scroll min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {preview.trim() ? (
              <MarkdownPreview content={preview} frameless />
            ) : (
              <p className="text-sm text-text-muted">Empty page.{mayWrite ? ' Click to start writing, or use + in the rail to add sections.' : ''}</p>
            )}
          </div>
        </article>
      </div>
    )
  }

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* Desktop: static centered brain-dump constellation (click any section; wheel-down returns to Atlas) */}
      <div
        className="board-grid-bg relative hidden min-h-0 flex-1 select-none overflow-clip transition-transform duration-150 min-[900px]:block"
        data-section-map=""
        ref={containerRef}
        style={exitProgress > 0 ? { transform: `scale(${1 - exitProgress * 0.05})` } : undefined}
      >
        <div className="pointer-events-none absolute inset-0 overflow-clip">
          <div
            className="pointer-events-auto absolute left-0 top-0"
            ref={worldRef}
            style={{ transformOrigin: '0 0' }}
          >
            <svg className="absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
              {orbit.map(({ section, x, y }) => {
                const lit = hoveringHub || hoveredKey === section.key
                const isDim = hoveringChild && hoveredKey !== section.key
                const mx = x * 0.52
                const my = y * 0.52
                const perpX = -y * 0.08
                const perpY = x * 0.08
                return (
                  <path
                    key={section.key}
                    d={`M 0 0 Q ${mx + perpX} ${my + perpY} ${x} ${y}`}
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

            {/* Orbiting section title pills — click opens section sheet directly with no zoom wobble */}
            {orbit.map(({ section, x, y }) => {
              const isDim = hoveringChild && hoveredKey !== section.key
              const isHovered = hoveredKey === section.key
              return (
                <button
                  key={section.key}
                  aria-label={`Open section ${section.title}`}
                  className={`group absolute flex items-center gap-2.5 rounded-full border-[2.5px] px-5 text-left font-display text-[16.5px] font-bold tracking-tight text-text-heading transition-[background-color,border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 ${
                    isDim
                      ? 'z-0 border-border bg-surface shadow-none'
                      : isHovered
                        ? 'z-20 border-accent bg-card shadow-hard'
                        : 'z-10 border-edge bg-card shadow-hard hover:border-accent'
                  }`}
                  data-section-key={section.key}
                  onClick={() => onOpenSection(section)}
                  onPointerEnter={() => setHoveredKey(section.key)}
                  onPointerLeave={() => setHoveredKey((current) => (current === section.key ? '' : current))}
                  style={{ left: x - PILL_W / 2, top: y - PILL_H / 2, width: PILL_W, height: PILL_H }}
                  type="button"
                >
                  <span className={`flex min-w-0 flex-1 items-center gap-2.5 transition-opacity duration-200 ${isDim ? 'opacity-40' : 'opacity-100'}`}>
                    <span className="size-2.5 shrink-0 rounded-full bg-accent" />
                    <span className="min-w-0 flex-1 truncate">{section.title}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-[calc(100%+10px)] z-40 max-w-[260px] -translate-x-1/2 translate-y-0.5 truncate rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3 py-1 font-sans text-[11px] font-semibold leading-none text-text-heading opacity-0 shadow-hard-sm backdrop-blur-md transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
                  >
                    Open {section.title}
                  </span>
                </button>
              )
            })}

            {/* Center hub: Main Page Dump card (if intro body exists) OR bold Page Title hub pill */}
            {hasMainDump && mainSection ? (
              <article
                aria-label={`Open ${title} main notes`}
                className={`group absolute z-10 flex cursor-pointer flex-col overflow-hidden rounded-3xl border-[3px] bg-card shadow-hard-lg transition ${
                  hoveringHub ? 'border-accent' : 'border-hero-edge'
                }`}
                onClick={() => onOpenSection(mainSection)}
                onPointerEnter={() => setHoveredKey('__hub__')}
                onPointerLeave={() => setHoveredKey((current) => (current === '__hub__' ? '' : current))}
                role="button"
                style={{ left: -hubW / 2, top: -hubH / 2, width: hubW, height: hubH }}
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onOpenSection(mainSection)
                  }
                }}
              >
                <ZoneHeader className="px-4 py-2.5" dot="bg-accent" title={title}>
                  {mayWrite && <Pencil size={12} className="shrink-0 text-text-muted transition group-hover:text-accent" />}
                </ZoneHeader>
                <div className="min-h-0 flex-1 overflow-hidden px-4 pt-2.5 text-sm [mask-image:linear-gradient(to_bottom,black_68%,transparent)]">
                  <MarkdownPreview content={mainSection.content} compact frameless />
                </div>
              </article>
            ) : (
              <button
                aria-label={mainSection && mayWrite ? `Edit ${title} main notes` : title}
                className={`group absolute z-10 flex items-center justify-center gap-2.5 rounded-full border-[3px] bg-accent-warm px-5 font-display text-[20px] font-extrabold tracking-tight text-accent-foreground shadow-hard-lg transition ${
                  hoveringHub ? 'border-accent' : 'border-hero-edge'
                }`}
                onClick={() => mainSection && onOpenSection(mainSection, mayWrite)}
                onPointerEnter={() => setHoveredKey('__hub__')}
                onPointerLeave={() => setHoveredKey((current) => (current === '__hub__' ? '' : current))}
                style={{ left: -hubW / 2, top: -hubH / 2, width: hubW, height: hubH }}
                type="button"
              >
                <PageIcon icon={icon} fallback="page" className="shrink-0 text-[22px]" />
                <span className="truncate">{title}</span>
                {mainSection && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-[calc(100%+10px)] z-40 max-w-[260px] -translate-x-1/2 translate-y-0.5 truncate rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3 py-1 font-sans text-[11px] font-semibold leading-none text-text-heading opacity-0 shadow-hard-sm backdrop-blur-md transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
                  >
                    {mayWrite ? `Edit ${title} notes` : `Open ${title}`}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {(exitProgress > 0 || openCue) && (
          <div className="pointer-events-none absolute bottom-10 left-1/2 z-30 w-64 -translate-x-1/2 overflow-hidden rounded-full border-2 border-accent bg-card px-4 py-2.5 text-center shadow-hard">
            <span className="block truncate text-xs font-semibold text-text-heading">
              {openCue ? `Opening ${openCue.label}...` : 'Zooming out to Atlas...'}
            </span>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface">
              <div
                className="h-full w-full origin-left rounded-full bg-accent"
                style={{ transform: `scaleX(${openCue ? openCue.progress : exitProgress})` }}
              />
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-3 right-3 rounded-full border-[1.5px] border-chrome-edge bg-chrome px-3 py-1.5 text-[11px] text-text-muted backdrop-blur-md">
          Point & scroll up (or click) to open · Scroll down to Atlas
        </div>
      </div>

      {/* Mobile (< 900px): Main dump card + compact tappable section title pills */}
      <div className="board-grid-bg workspace-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-24 pt-16 min-[900px]:hidden">
        {hasMainDump && mainSection && (
          <article
            className="overflow-hidden rounded-3xl border-[2.5px] border-hero-edge bg-card shadow-hard"
            onClick={() => onOpenSection(mainSection)}
          >
            <ZoneHeader className="px-4 py-2.5" dot="bg-accent" title={title} />
            <div className="max-h-56 overflow-hidden px-4 py-3 [mask-image:linear-gradient(to_bottom,black_75%,transparent)]">
              <MarkdownPreview content={mainSection.content} compact frameless />
            </div>
          </article>
        )}
        <div className="grid grid-cols-1 gap-2.5">
          {orbitSections.map((section) => (
            <button
              key={section.key}
              className="flex items-center gap-2.5 rounded-2xl border-2 border-edge bg-card px-4 py-3.5 text-left font-display text-base font-bold text-text-heading shadow-hard-sm transition hover:border-accent"
              onClick={() => onOpenSection(section)}
              type="button"
            >
              <span className="size-2.5 shrink-0 rounded-full bg-accent" />
              <span className="min-w-0 flex-1 truncate">{section.title}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
