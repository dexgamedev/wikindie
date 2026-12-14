const base = 'inline-flex items-center gap-1.5 rounded-full text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50'

const variants = {
  default: `${base} border border-control-border bg-control px-3 py-1.5 text-text hover:bg-control-hover`,
  primary: `${base} bg-text px-3.5 py-1.5 text-content shadow-hard-sm hover:opacity-90`,
  ghost: `${base} px-2.5 py-1.5 text-text-muted hover:bg-surface-hover hover:text-text`,
  danger: `${base} border border-danger/30 bg-danger/10 px-3 py-1.5 text-danger hover:bg-danger/15`,
} as const

export type ButtonVariant = keyof typeof variants

export function Button({
  variant = 'default',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button
      {...props}
      className={`${variants[variant]} ${className}`}
    />
  )
}
