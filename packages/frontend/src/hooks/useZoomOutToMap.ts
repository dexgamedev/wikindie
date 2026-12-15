import { useEffect, useRef, useState, type RefObject } from 'react'
import { useNavigate } from 'react-router-dom'
import { atlasUrl } from '../lib/paths'
import { useRuntimeConfigStore } from '../lib/store'

function canScrollDown(el: HTMLElement | null | undefined) {
  if (!el) return false
  if (el.scrollHeight <= el.clientHeight + 4) return false
  const overflowY = window.getComputedStyle(el).overflowY
  if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') return false
  return el.scrollTop + el.clientHeight < el.scrollHeight - 4
}

function hasScrollableDownward(target: EventTarget | null, boundary: HTMLElement, fallback?: HTMLElement | null) {
  let node = target instanceof HTMLElement ? target : null
  while (node) {
    if (canScrollDown(node)) return true
    if (node === boundary) break
    node = node.parentElement
  }
  return canScrollDown(fallback)
}

/**
 * Zooms back out to the Mind Map from an open Page or Board on mouse-wheel-down
 * (matching the Mind Map's own zoom-out wheel direction):
 * - On zero-scroll views, plain wheel-down exits immediately.
 * - On scrollable views (Document mode, tall Kanban columns, Table, long notes),
 *   Ctrl/Cmd+wheel-down OR continuing to wheel down once scrolled to the bottom
 *   exits smoothly so you can scroll every page to the end without getting trapped.
 */
export function useZoomOutToMap({
  containerRef,
  scrollContainerRef,
  pagePath,
  disabled = false,
}: {
  containerRef: RefObject<HTMLElement | null>
  scrollContainerRef?: RefObject<HTMLElement | null>
  pagePath: string
  disabled?: boolean
}) {
  const navigate = useNavigate()
  const [progress, setProgress] = useState(0)
  const accumRef = useRef(0)
  const decayTimer = useRef<number | null>(null)
  const triggeredRef = useRef(false)

  useEffect(() => {
    triggeredRef.current = false
    accumRef.current = 0
    setProgress(0)
  }, [pagePath])

  useEffect(() => {
    const el = containerRef.current
    if (!el || disabled) return

    const threshold = 180

    const resetSoon = () => {
      if (decayTimer.current !== null) window.clearTimeout(decayTimer.current)
      decayTimer.current = window.setTimeout(() => {
        accumRef.current = 0
        setProgress(0)
      }, 340)
    }

    const onWheel = (event: WheelEvent) => {
      if (triggeredRef.current) return
      if (event.target instanceof HTMLElement && event.target.closest('[role="dialog"], [role="listbox"]')) return

      const deltaY = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1)
      if (deltaY <= 0) {
        if (accumRef.current > 0) {
          accumRef.current = 0
          setProgress(0)
        }
        return
      }

      const pinchOrMod = event.ctrlKey || event.metaKey

      if (!pinchOrMod && hasScrollableDownward(event.target, el, scrollContainerRef?.current)) {
        if (accumRef.current > 0) {
          accumRef.current = 0
          setProgress(0)
        }
        return
      }

      event.preventDefault()
      accumRef.current = Math.min(threshold, accumRef.current + Math.min(120, deltaY))
      const next = accumRef.current / threshold
      setProgress(next)

      if (accumRef.current >= threshold) {
        triggeredRef.current = true
        if (decayTimer.current !== null) window.clearTimeout(decayTimer.current)
        const target = atlasUrl(useRuntimeConfigStore.getState().config?.publicDefaultPage)
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (reduced) {
          navigate(target, { state: { returnFromPath: pagePath } })
        } else {
          el.style.transition = 'opacity 140ms ease-out'
          el.style.opacity = '0'
          window.setTimeout(() => {
            navigate(target, { state: { returnFromPath: pagePath } })
          }, 130)
        }
      } else {
        resetSoon()
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      if (decayTimer.current !== null) window.clearTimeout(decayTimer.current)
    }
  }, [containerRef, disabled, navigate, pagePath, scrollContainerRef])

  return progress
}
