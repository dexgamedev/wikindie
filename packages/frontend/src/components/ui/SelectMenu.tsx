import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const selectMenuOpenEvent = 'wikindie:select-menu-open'

export interface SelectMenuOption {
  value: string
  label: string
  dotClass?: string
  prefix?: ReactNode
}

type MenuPos = {
  left: number
  top: number
  minWidth: number
  maxHeight: number
}

function computePosition(button: HTMLElement, menu: HTMLElement, align: 'start' | 'end'): MenuPos {
  const rect = button.getBoundingClientRect()
  const gap = 6
  const pad = 8
  const minWidth = Math.max(rect.width, 152)
  const menuWidth = Math.min(Math.max(menu.offsetWidth, minWidth), window.innerWidth - pad * 2)
  const naturalHeight = Math.min(menu.scrollHeight, window.innerHeight - pad * 2, 280)
  const below = window.innerHeight - rect.bottom - gap - pad
  const above = rect.top - gap - pad
  const openBelow = below >= naturalHeight || below >= above
  const maxHeight = Math.max(88, Math.min(naturalHeight, openBelow ? below : above))
  const unclampedLeft = align === 'start' ? rect.left : rect.right - menuWidth
  const left = Math.min(Math.max(pad, unclampedLeft), window.innerWidth - menuWidth - pad)
  const unclampedTop = openBelow ? rect.bottom + gap : rect.top - gap - maxHeight
  const top = Math.min(Math.max(pad, unclampedTop), window.innerHeight - maxHeight - pad)
  return { left, top, minWidth, maxHeight }
}

export function SelectMenu({
  ariaLabel,
  value,
  options,
  onChange,
  placeholder = 'Select...',
  disabled = false,
  align = 'start',
  buttonClassName = '',
  leading,
}: {
  ariaLabel: string
  value: string
  options: SelectMenuOption[]
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  align?: 'start' | 'end'
  buttonClassName?: string
  leading?: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<MenuPos | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const selectedIndex = options.findIndex((option) => option.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined

  const close = () => setOpen(false)

  useEffect(() => {
    const handleOther = (event: Event) => {
      if (event instanceof CustomEvent && event.detail !== id) setOpen(false)
    }
    window.addEventListener(selectMenuOpenEvent, handleOther)
    return () => window.removeEventListener(selectMenuOpenEvent, handleOther)
  }, [id])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return
      if (menuRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        close()
        buttonRef.current?.focus()
      } else if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((idx) => (idx + 1) % Math.max(1, options.length))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((idx) => (idx - 1 + Math.max(1, options.length)) % Math.max(1, options.length))
      } else if (event.key === 'Enter' && options[activeIndex]) {
        event.preventDefault()
        onChange(options[activeIndex].value)
        close()
        buttonRef.current?.focus()
      }
    }
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      close()
    }

    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [activeIndex, onChange, open, options])

  useLayoutEffect(() => {
    if (!open || !buttonRef.current || !menuRef.current) return
    setPos(computePosition(buttonRef.current, menuRef.current, align))
  }, [align, open, options.length])

  const toggleOpen = () => {
    if (disabled) return
    if (open) {
      close()
    } else {
      window.dispatchEvent(new CustomEvent(selectMenuOpenEvent, { detail: id }))
      setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
      setPos(null)
      setOpen(true)
    }
  }

  return (
    <>
      <button
        ref={buttonRef}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        className={`inline-flex min-h-7 min-w-0 items-center justify-between gap-1.5 rounded-full border-2 border-edge bg-card px-3 py-1 font-sans text-xs font-semibold text-text shadow-hard outline-none transition hover:border-accent focus-visible:border-accent disabled:cursor-default disabled:opacity-70 ${open ? 'border-accent' : ''} ${buttonClassName}`}
        disabled={disabled}
        onClick={toggleOpen}
        type="button"
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {leading}
          {selected?.dotClass && <span aria-hidden className={`size-2 shrink-0 rounded-full ${selected.dotClass}`} />}
          {selected?.prefix}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        {!disabled && <ChevronDown size={12} className={`shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            aria-label={ariaLabel}
            className="action-menu-scroll fixed z-[70] overflow-y-auto rounded-2xl border-2 border-edge bg-card p-1.5 font-sans text-xs text-text shadow-hard"
            role="listbox"
            style={
              pos
                ? { left: pos.left, top: pos.top, minWidth: pos.minWidth, maxHeight: pos.maxHeight }
                : { left: 0, top: 0, minWidth: 152, maxHeight: 280, visibility: 'hidden' }
            }
          >
            {options.map((option, index) => {
              const isSelected = option.value === value
              const isActive = index === activeIndex
              return (
                <button
                  key={option.value}
                  aria-selected={isSelected}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border-[1.5px] px-2.5 py-1.5 text-left text-xs transition ${isActive ? 'border-edge' : 'border-transparent'} ${
                    isSelected
                      ? 'bg-accent-soft font-bold text-text-heading'
                      : isActive
                        ? 'bg-surface-hover font-medium text-text-heading'
                        : 'font-medium text-text'
                  }`}
                  onClick={() => {
                    onChange(option.value)
                    close()
                    buttonRef.current?.focus()
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  role="option"
                  type="button"
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    {option.dotClass && <span aria-hidden className={`size-2 shrink-0 rounded-full ${option.dotClass}`} />}
                    {option.prefix}
                    <span className="truncate">{option.label}</span>
                  </span>
                  {isSelected && <Check size={13} className="shrink-0 text-accent" />}
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </>
  )
}
