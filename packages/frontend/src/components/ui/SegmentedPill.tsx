import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export interface SegmentedOption<T extends string | number> {
  value: T
  label: ReactNode
}

/**
 * Animated lateral pill switcher: measures the selected option and smoothly glides
 * a background pill underneath it without jumping on initial mount.
 */
export function SegmentedPill<T extends string | number>({
  ariaLabel,
  options,
  value,
  onChange,
  className = '',
  buttonClassName = '',
}: {
  ariaLabel: string
  options: readonly SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
  buttonClassName?: string
}) {
  const groupRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef(new Map<T, HTMLButtonElement>())
  const mountedRef = useRef(false)
  const [thumb, setThumb] = useState<{ left: number; width: number; top: number; height: number } | null>(null)
  const [animate, setAnimate] = useState(false)

  const measure = useCallback(() => {
    const group = groupRef.current
    const active = itemRefs.current.get(value)
    if (!group || !active) return
    setThumb({
      left: active.offsetLeft,
      top: active.offsetTop,
      width: active.offsetWidth,
      height: active.offsetHeight,
    })
  }, [value])

  useLayoutEffect(() => {
    measure()
    if (!mountedRef.current) {
      mountedRef.current = true
      const id = requestAnimationFrame(() => setAnimate(true))
      return () => cancelAnimationFrame(id)
    }
  }, [measure, options.length])

  useLayoutEffect(() => {
    const el = groupRef.current
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  return (
    <div
      ref={groupRef}
      aria-label={ariaLabel}
      className={`relative inline-flex items-center gap-0.5 rounded-full border-[1.5px] border-edge bg-card p-0.5 text-xs ${className}`}
      role="group"
    >
      {thumb && (
        <span
          aria-hidden
          className={`pointer-events-none absolute left-0 top-0 rounded-full bg-text motion-reduce:transition-none ${
            animate ? 'transition-[transform,width,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]' : ''
          }`}
          style={{
            transform: `translate3d(${thumb.left}px, ${thumb.top}px, 0)`,
            width: thumb.width,
            height: thumb.height,
          }}
        />
      )}
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={String(option.value)}
            ref={(el) => {
              if (el) itemRefs.current.set(option.value, el)
              else itemRefs.current.delete(option.value)
            }}
            aria-pressed={active}
            className={`relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 font-semibold transition-colors duration-200 ${
              active ? 'text-content' : 'text-text-muted hover:text-text'
            } ${buttonClassName}`}
            onClick={() => onChange(option.value)}
            type="button"
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
