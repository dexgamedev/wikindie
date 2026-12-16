import { isRawEmoji, resolveWikiIcon } from '../../lib/icons'

const glyphFont = 'sans-serif'
const shifts = new Map<string, number>()
let context: CanvasRenderingContext2D | null | undefined

// Emoji sit at different heights inside their em box (🎮 low, 🏮 high). Returns the em shift that centers the painted shape.
function centerShift(glyph: string) {
  const known = shifts.get(glyph)
  if (known !== undefined) return known
  context ??= document.createElement('canvas').getContext('2d')
  if (!context) return 0
  context.font = `100px ${glyphFont}`
  const m = context.measureText(glyph)
  const inkCenter = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2
  const boxCenter = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2
  const shift = (inkCenter - boxCenter) / 100 || 0
  shifts.set(glyph, shift)
  return shift
}

export function PageIcon({ icon, fallback = 'page', className = '' }: { icon?: string; fallback?: string; className?: string }) {
  const value = icon?.trim()
  const resolved = resolveWikiIcon(value || fallback)
  const glyph = resolved?.glyph ?? (value && isRawEmoji(value) ? value : resolveWikiIcon(fallback)?.glyph ?? '📄')
  return (
    <span className={`inline-flex items-center justify-center leading-none ${className}`} aria-hidden="true">
      <span style={{ fontFamily: glyphFont, transform: `translateY(${centerShift(glyph)}em)` }}>{glyph}</span>
    </span>
  )
}
