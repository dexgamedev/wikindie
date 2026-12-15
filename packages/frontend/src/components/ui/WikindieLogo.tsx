// A soft cream W with the amber Wikindie spark, die-cut as one sticker: drop, rim, ink, then colour.
// public/favicon.svg repeats these paths with fixed colours and a thinner W so 16px stays open.
const w = 'M7.5 16C8.5 25 10 31 12 35Q14.5 39 17 35L20.5 27.5Q22.5 24 24.5 27.5L28 35Q30.5 39 33 35C34.5 32 35.5 29 36.2 25.5'
const spark = 'M38 7.8Q39.1 11.9 43.2 13Q39.1 14.1 38 18.2Q36.9 14.1 32.8 13Q36.9 11.9 38 7.8Z'
const sparkRotate = 'rotate(45 38 13)'

function Silhouette({ color, grow, y = 0 }: { color: string; grow: number; y?: number }) {
  return (
    <g stroke={color} transform={`translate(0 ${y})`}>
      <path d={w} strokeWidth={8.5 + grow} />
      <path d={spark} fill={color} strokeWidth={1 + grow} transform={sparkRotate} />
    </g>
  )
}

/** Decorative: label the surrounding link or heading. Size it with `className`. */
export function WikindieLogo({ className = '' }: { className?: string }) {
  return (
    <svg aria-hidden className={className} fill="none" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 48 48">
      <Silhouette color="var(--color-drop)" grow={5.5} y={1.75} />
      <Silhouette color="var(--color-hero-edge)" grow={5.5} />
      <Silhouette color="#09090b" grow={3.5} />
      <path d={w} stroke="#fffaf0" strokeWidth="8.5" />
      <path d={spark} fill="var(--color-accent-warm)" stroke="var(--color-accent-warm)" transform={sparkRotate} />
    </svg>
  )
}
